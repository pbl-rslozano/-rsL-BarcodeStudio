/**
 * v1.3 — file read-back for the Batch Export Manager's integrity engine
 * (main process / tests only).
 *
 * Every exported file is parsed back from its own bytes — not from the
 * in-memory geometry — and turned into a picture that the ZXing software
 * decoder reads:
 *   PNG / TIFF / BMP  → decoded with the readers below (spec-level parsers),
 *   JPEG              → decoded with jpeg-js,
 *   SVG / EPS / DXF / PDF / AI → the vector bar rectangles are extracted from
 *                       the file and re-rasterised at ≥ 3 px per module.
 * This proves the bytes on disk still carry the intended symbol (geometry,
 * dimensions, encoded data). It is digital validation only — it does not
 * grade physical print quality (ISO/IEC 15416 / 15415 need a verifier).
 */
import zlib from 'node:zlib';
import { PDFDocument, PDFArray, PDFRawStream, PDFName, PDFRef, PDFStream } from 'pdf-lib';

export interface Picture { width: number; height: number; rgba: Uint8Array; dpi?: number }
export interface RectMm { x: number; y: number; w: number; h: number }
export interface VectorScan { widthMm: number; heightMm: number; rects: RectMm[]; textOutlined?: boolean; textEditable?: boolean }

/* ------------------------------ raster ------------------------------ */

export function decodePng(buf: Buffer): Picture {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG file (bad signature).');
  let pos = 8;
  let width = 0, height = 0, depth = 0, ctype = 0, interlace = 0, dpi: number | undefined;
  const idat: Buffer[] = [];
  let sawEnd = false;
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'pHYs' && data[8] === 1) dpi = Math.round(data.readUInt32BE(0) * 0.0254);
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') { sawEnd = true; break; }
    pos += 12 + len;
  }
  if (!sawEnd) throw new Error('PNG is truncated (no IEND chunk).');
  if (depth !== 8 || interlace !== 0) throw new Error(`Unsupported PNG layout (depth ${depth}, interlace ${interlace}).`);
  const ch = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[ctype];
  if (!ch) throw new Error(`Unsupported PNG colour type ${ctype}.`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  if (raw.length < (stride + 1) * height) throw new Error('PNG pixel data is truncated.');
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, s = x * ch;
      if (ch === 1 || ch === 2) { out[o] = out[o + 1] = out[o + 2] = cur[s]; out[o + 3] = ch === 2 ? cur[s + 1] : 255; }
      else { out[o] = cur[s]; out[o + 1] = cur[s + 1]; out[o + 2] = cur[s + 2]; out[o + 3] = ch === 4 ? cur[s + 3] : 255; }
    }
    prev.set(cur);
  }
  return { width, height, rgba: out, dpi };
}

export function decodeBmp(buf: Buffer): Picture {
  if (buf.toString('ascii', 0, 2) !== 'BM') throw new Error('Not a BMP file (bad signature).');
  if (buf.readUInt32LE(2) !== buf.length) throw new Error('BMP size field does not match the file length (truncated?).');
  const off = buf.readUInt32LE(10);
  const width = buf.readInt32LE(18);
  const hRaw = buf.readInt32LE(22);
  const bpp = buf.readUInt16LE(28);
  if (bpp !== 24 || buf.readUInt32LE(30) !== 0) throw new Error('Unsupported BMP layout.');
  const height = Math.abs(hRaw);
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  if (off + rowBytes * height > buf.length) throw new Error('BMP pixel data is truncated.');
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcRow = hRaw > 0 ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const s = off + srcRow * rowBytes + x * 3, o = (y * width + x) * 4;
      out[o] = buf[s + 2]; out[o + 1] = buf[s + 1]; out[o + 2] = buf[s]; out[o + 3] = 255;
    }
  }
  return { width, height, rgba: out, dpi: Math.round(buf.readInt32LE(38) * 0.0254) };
}

export function decodeTiff(buf: Buffer): Picture {
  const le = buf.toString('ascii', 0, 2) === 'II';
  if (!le && buf.toString('ascii', 0, 2) !== 'MM') throw new Error('Not a TIFF file (bad byte-order mark).');
  const u16 = (o: number) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o: number) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  if (u16(2) !== 42) throw new Error('Not a TIFF file (bad magic).');
  const ifd = u32(4);
  const n = u16(ifd);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
    const size = type === 3 ? 2 : type === 4 ? 4 : type === 5 ? 8 : 1;
    const at = count * size <= 4 ? e + 8 : u32(e + 8);
    const vals: number[] = [];
    for (let k = 0; k < count; k++) {
      if (type === 3) vals.push(u16(at + k * 2));
      else if (type === 4) vals.push(u32(at + k * 4));
      else if (type === 5) vals.push(u32(at + k * 8) / Math.max(1, u32(at + k * 8 + 4)));
      else vals.push(buf[at + k]);
    }
    tags.set(tag, vals);
  }
  const width = tags.get(256)![0], height = tags.get(257)![0];
  const comp = tags.get(259)?.[0] ?? 1;
  const photo = tags.get(262)?.[0] ?? 2;
  const spp = tags.get(277)?.[0] ?? 1;
  const rps = tags.get(278)?.[0] ?? height;
  const offs = tags.get(273)!, counts = tags.get(279)!;
  if (comp !== 1 && comp !== 32773) throw new Error(`Unsupported TIFF compression ${comp}.`);
  const parts: Buffer[] = [];
  for (let i = 0; i < offs.length; i++) {
    if (offs[i] + counts[i] > buf.length) throw new Error('TIFF strip data is truncated.');
    const s = buf.subarray(offs[i], offs[i] + counts[i]);
    if (comp === 1) { parts.push(s); continue; }
    const o: number[] = [];
    for (let p = 0; p < s.length;) {
      const c = (s[p] << 24) >> 24; p++;
      if (c >= 0) { for (let k = 0; k <= c; k++) o.push(s[p + k]); p += c + 1; }
      else if (c !== -128) { for (let k = 0; k < 1 - c; k++) o.push(s[p]); p++; }
    }
    parts.push(Buffer.from(o));
  }
  void rps;
  const data = Buffer.concat(parts);
  if (data.length < width * height * spp) throw new Error('TIFF pixel data is incomplete.');
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * spp, o = i * 4;
    if (photo === 1) { out[o] = out[o + 1] = out[o + 2] = data[s]; out[o + 3] = spp > 1 ? data[s + 1] : 255; }
    else { out[o] = data[s]; out[o + 1] = data[s + 1]; out[o + 2] = data[s + 2]; out[o + 3] = spp > 3 ? data[s + 3] : 255; }
  }
  return { width, height, rgba: out, dpi: tags.get(282)?.[0] };
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const jpeg = require('jpeg-js');
export function decodeJpeg(buf: Buffer): Picture {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('Not a JPEG file (no SOI marker).');
  if (buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9) throw new Error('JPEG is truncated (no EOI marker).');
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  let dpi: number | undefined;
  if (buf.toString('ascii', 6, 10) === 'JFIF' && buf[13] === 1) dpi = buf.readUInt16BE(14);
  return { width: img.width, height: img.height, rgba: img.data, dpi };
}

/* ------------------------------ vector ------------------------------ */

const MM_PER_PT = 25.4 / 72;

export function scanSvg(text: string): VectorScan {
  if (!/^<\?xml[^>]*\?>\s*<svg[\s>]/.test(text) || !text.trimEnd().endsWith('</svg>')) throw new Error('SVG is not a complete XML document.');
  const w = /<svg[^>]*\swidth="([\d.]+)mm"/.exec(text), h = /<svg[^>]*\sheight="([\d.]+)mm"/.exec(text);
  if (!w || !h) throw new Error('SVG has no millimetre width/height.');
  const bars = /<path d="([^"]*)" id="bars"/.exec(text);
  const rects: RectMm[] = [];
  if (bars) {
    const re = /M([-\d.e]+) ([-\d.e]+)H([-\d.e]+)V([-\d.e]+)H[-\d.e]+Z/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(bars[1]))) {
      const x0 = +m[1], y0 = +m[2], x1 = +m[3], y1 = +m[4];
      rects.push({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
    }
  }
  return { widthMm: +w[1], heightMm: +h[1], rects, textOutlined: text.includes('id="hri-outlined"'), textEditable: text.includes('<text ') };
}

export function scanEps(text: string): VectorScan {
  if (!text.startsWith('%!PS-Adobe-3.0 EPSF-3.0')) throw new Error('Missing EPSF-3.0 header.');
  if (!text.trimEnd().endsWith('%%EOF')) throw new Error('EPS is truncated (no %%EOF).');
  const bb = /%%HiResBoundingBox: 0 0 ([\d.]+) ([\d.]+)/.exec(text);
  if (!bb) throw new Error('EPS has no HiResBoundingBox.');
  const W = +bb[1], H = +bb[2];
  const rects: RectMm[] = [];
  for (const line of text.split('\n')) {
    const m = /^([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+) rectfill$/.exec(line.trim());
    if (!m) continue;
    const x = +m[1], y = +m[2], w = +m[3], h = +m[4];
    if (x === 0 && y === 0 && Math.abs(w - W) < 1e-3 && Math.abs(h - H) < 1e-3) continue; // background
    rects.push({ x: x * MM_PER_PT, y: (H - y - h) * MM_PER_PT, w: w * MM_PER_PT, h: h * MM_PER_PT });
  }
  return { widthMm: W * MM_PER_PT, heightMm: H * MM_PER_PT, rects, textOutlined: text.includes('% HRI outlined'), textEditable: text.includes(' show') };
}

export function scanDxf(text: string): VectorScan {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[lines.length - 1] !== 'EOF') throw new Error('DXF is truncated (no EOF).');
  let W = 0, H = 0;
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === 9 && pairs[i][1] === '$EXTMAX') { W = +pairs[i + 1][1]; H = +pairs[i + 2][1]; }
  }
  const rects: RectMm[] = [];
  let textEntities = 0, textOutlines = 0;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === 0 && pairs[i][1] === 'TEXT') textEntities++;
    if (!(pairs[i][0] === 0 && pairs[i][1] === 'POLYLINE')) continue;
    const layer = pairs[i + 1][1];
    const pts: Array<[number, number]> = [];
    let j = i + 1;
    for (; j < pairs.length && !(pairs[j][0] === 0 && pairs[j][1] === 'SEQEND'); j++) {
      if (pairs[j][0] === 10) pts.push([+pairs[j][1], +pairs[j + 1][1]]);
    }
    i = j;
    if (layer !== 'BARCODE') { textOutlines++; continue; }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    rects.push({ x: x0, y: H - y1, w: x1 - x0, h: y1 - y0 });
  }
  return { widthMm: W, heightMm: H, rects, textOutlined: textOutlines > 0, textEditable: textEntities > 0 };
}

function inflateStream(s: PDFRawStream | PDFStream): Buffer {
  const raw = Buffer.from((s as PDFRawStream).contents ?? new Uint8Array());
  const filter = s.dict.get(PDFName.of('Filter'));
  return filter && filter.toString() === '/FlateDecode' ? zlib.inflateSync(raw) : raw;
}

/** Parses pdf-lib content: q … cm … m l l l h f … Q blocks → axis-aligned rectangles. */
export async function scanPdf(bytes: Uint8Array): Promise<VectorScan & { pages: number }> {
  const head = Buffer.from(bytes.subarray(0, 8)).toString('latin1');
  if (!head.startsWith('%PDF-')) throw new Error('Missing %PDF header.');
  const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 32))).toString('latin1');
  if (!tail.includes('%%EOF')) throw new Error('PDF is truncated (no %%EOF).');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPage(0);
  const { width, height } = page.getSize();
  const contents = page.node.get(PDFName.of('Contents'));
  const streams: Array<PDFRawStream | PDFStream> = [];
  const resolve = (o: unknown) => (o instanceof PDFRef ? doc.context.lookup(o) : o);
  const c = resolve(contents);
  if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) streams.push(resolve(c.get(i)) as PDFRawStream);
  else if (c) streams.push(c as PDFRawStream);
  const ops = streams.map(inflateStream).map((b) => b.toString('latin1')).join('\n');

  const rects: RectMm[] = [];
  let textEditable = false, textOutlined = false;
  for (const block of ops.split(/\nQ\n|\nQ$/)) {
    if (/\bBT\b/.test(block)) { textEditable = true; continue; }
    const tokens = block.split(/\s+/).filter(Boolean);
    let m = [1, 0, 0, 1, 0, 0];
    const pts: Array<[number, number]> = [];
    let subpaths = 0, curves = false;
    const st: number[] = [];
    for (const t of tokens) {
      if (/^-?[\d.]+(e-?\d+)?$/.test(t)) { st.push(+t); continue; }
      if (t === 'cm') {
        const [a, b, cc, d, e, f] = st.splice(-6);
        m = [a * m[0] + b * m[2], a * m[1] + b * m[3], cc * m[0] + d * m[2], cc * m[1] + d * m[3], e * m[0] + f * m[2] + m[4], e * m[1] + f * m[3] + m[5]];
      } else if (t === 'm' || t === 'l') {
        const [x, y] = st.splice(-2);
        if (t === 'm') subpaths++;
        pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      } else if (t === 'c' || t === 'v' || t === 'y') { curves = true; st.length = 0; }
      else st.length = 0;
    }
    if (curves || subpaths > 1) { if (curves || subpaths > 1) textOutlined = textOutlined || subpaths > 1; continue; }
    if (subpaths !== 1 || pts.length !== 4) continue;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (x0 <= 1e-6 && y0 <= 1e-6 && Math.abs(x1 - width) < 1e-3 && Math.abs(y1 - height) < 1e-3) continue; // background
    rects.push({ x: x0 * MM_PER_PT, y: (height - y1) * MM_PER_PT, w: (x1 - x0) * MM_PER_PT, h: (y1 - y0) * MM_PER_PT });
  }
  return { widthMm: width * MM_PER_PT, heightMm: height * MM_PER_PT, rects, pages: doc.getPageCount(), textEditable, textOutlined };
}

/* --------------------------- re-rasterise --------------------------- */

/** Paints extracted rectangles black on white at `pxPerMm`. */
export function paintRects(scan: VectorScan, pxPerMm: number): Picture {
  const width = Math.max(1, Math.round(scan.widthMm * pxPerMm));
  const height = Math.max(1, Math.round(scan.heightMm * pxPerMm));
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (const r of scan.rects) {
    const x0 = Math.max(0, Math.round(r.x * pxPerMm)), x1 = Math.min(width, Math.round((r.x + r.w) * pxPerMm));
    const y0 = Math.max(0, Math.round(r.y * pxPerMm)), y1 = Math.min(height, Math.round((r.y + r.h) * pxPerMm));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * width + x) * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = 0; }
  }
  return { width, height, rgba };
}

/** Composites transparency onto white and undoes a clockwise rotation (for the decoder). */
export function normaliseForDecode(p: Picture, rotation: number): Picture {
  const src = p.rgba;
  const flat = new Uint8Array(src.length);
  for (let i = 0; i < p.width * p.height; i++) {
    const o = i * 4, a = src[o + 3] / 255;
    for (let k = 0; k < 3; k++) flat[o + k] = Math.round(src[o + k] * a + 255 * (1 - a));
    flat[o + 3] = 255;
  }
  const r = ((360 - (rotation % 360)) % 360);
  if (!r) return { width: p.width, height: p.height, rgba: flat };
  const w = p.width, h = p.height;
  const W = r === 180 ? w : h, H = r === 180 ? h : w;
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let X: number, Y: number;
    if (r === 90) { X = h - 1 - y; Y = x; } else if (r === 180) { X = w - 1 - x; Y = h - 1 - y; } else { X = y; Y = w - 1 - x; }
    const s = (y * w + x) * 4, d = (Y * W + X) * 4;
    out[d] = flat[s]; out[d + 1] = flat[s + 1]; out[d + 2] = flat[s + 2]; out[d + 3] = 255;
  }
  return { width: W, height: H, rgba: out };
}
