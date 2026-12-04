/**
 * Raster pipeline (main-process side, fully testable):
 *  - rasterizeBars: renders the complete artwork (bars, bearer frame and
 *    human-readable text) to an RGBA buffer. Bars land on whole-pixel module
 *    boundaries with no anti-aliasing; text is rasterised from Liberation Sans
 *    glyph outlines (bundled, SIL OFL 1.1) with a nonzero-winding scanline
 *    filler and 2x supersampling for smooth glyph edges.
 *  - encodePng / encodeTiff / encodeJpeg: file encoders with proper DPI
 *    metadata (pHYs chunk / resolution tags).
 *
 * All raster exports therefore match the vector exports dimension-for-dimension.
 */
import type { BarcodeGeometry, ExportSettings, TextSegment } from '../types';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

export interface RasterResult {
  width: number;
  height: number;
  rgba: Uint8Array; // width*height*4
  pxPerModule: number;
  /** Realised physical size in mm (from whole-pixel modules). */
  widthMm: number;
  heightMm: number;
  notes: string[];
}

/** Parse #RRGGBB into 0-255 components. */
function parseColor(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/* ------------------------------------------------------------------ */
/* Font loading (Liberation Sans, SIL OFL 1.1 — bundled with the app)  */
/* ------------------------------------------------------------------ */

// Minimal structural type for the opentype.js surface we use, so the file
// compiles whether or not the package resolves its own type declarations.
export interface OtPath { commands: Array<{ type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }> }
export interface OtFont {
  getPath(text: string, x: number, y: number, size: number): OtPath;
  getAdvanceWidth(text: string, size: number): number;
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const opentype = require('opentype.js') as {
  loadSync(p: string): OtFont;
};

let cachedFont: OtFont | null | undefined;

export function loadFont(): OtFont | null {
  if (cachedFont !== undefined) return cachedFont;
  const name = 'LiberationSans-Regular.ttf';
  const proc = process as unknown as { resourcesPath?: string; env: Record<string, string | undefined> };
  const candidates: string[] = [];
  if (proc.env.BARCODE_STUDIO_FONT) candidates.push(proc.env.BARCODE_STUDIO_FONT);
  if (proc.resourcesPath) candidates.push(path.join(proc.resourcesPath, 'fonts', name));
  // dist/main or dist/tests are both two levels below the project root.
  candidates.push(path.join(__dirname, '..', '..', 'assets', 'fonts', name));
  candidates.push(path.join(__dirname, '..', '..', '..', 'assets', 'fonts', name));
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedFont = opentype.loadSync(p);
        return cachedFont;
      }
    } catch {
      // try next candidate
    }
  }
  cachedFont = null;
  return null;
}

/* ------------------------------------------------------------------ */
/* Glyph outline extraction and scanline fill                          */
/* ------------------------------------------------------------------ */

type Pt = [number, number];

function cubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}
function quad(p0: Pt, p1: Pt, p2: Pt, t: number): Pt {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
}

/** Flatten an opentype path into polygon contours (pixel coordinates). */
function pathToContours(p: OtPath): Pt[][] {
  const contours: Pt[][] = [];
  let cur: Pt[] = [];
  let cx = 0, cy = 0;
  for (const cmd of p.commands) {
    if (cmd.type === 'M') {
      if (cur.length > 1) contours.push(cur);
      cur = [[cmd.x as number, cmd.y as number]];
    } else if (cmd.type === 'L') {
      cur.push([cmd.x as number, cmd.y as number]);
    } else if (cmd.type === 'C') {
      const p0: Pt = [cx, cy];
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        cur.push(cubic(p0, [cmd.x1 as number, cmd.y1 as number], [cmd.x2 as number, cmd.y2 as number], [cmd.x as number, cmd.y as number], i / steps));
      }
    } else if (cmd.type === 'Q') {
      const p0: Pt = [cx, cy];
      const steps = 8;
      for (let i = 1; i <= steps; i++) {
        cur.push(quad(p0, [cmd.x1 as number, cmd.y1 as number], [cmd.x as number, cmd.y as number], i / steps));
      }
    } else if (cmd.type === 'Z') {
      if (cur.length > 1) contours.push(cur);
      cur = [];
    }
    if (cmd.x !== undefined && cmd.y !== undefined) {
      cx = cmd.x;
      cy = cmd.y;
    }
  }
  if (cur.length > 1) contours.push(cur);
  return contours;
}

/** Nonzero-winding scanline fill of contours into an RGBA buffer (solid colour). */
function fillContoursNonZero(
  rgba: Uint8Array,
  width: number,
  height: number,
  contours: Pt[][],
  color: [number, number, number],
): void {
  const edges: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const c of contours) {
    for (let i = 0; i < c.length; i++) {
      const [x1, y1] = c[i];
      const [x2, y2] = c[(i + 1) % c.length];
      if (y1 !== y2) edges.push({ x1, y1, x2, y2 });
    }
  }
  if (edges.length === 0) return;

  let minY = Infinity, maxY = -Infinity;
  for (const e of edges) {
    minY = Math.min(minY, e.y1, e.y2);
    maxY = Math.max(maxY, e.y1, e.y2);
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));

  const xsBuf: number[] = [];
  const dirsBuf: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    const yc = y + 0.5;
    xsBuf.length = 0;
    dirsBuf.length = 0;
    for (const e of edges) {
      if ((e.y1 <= yc && e.y2 > yc) || (e.y2 <= yc && e.y1 > yc)) {
        const t = (yc - e.y1) / (e.y2 - e.y1);
        xsBuf.push(e.x1 + t * (e.x2 - e.x1));
        dirsBuf.push(e.y2 > e.y1 ? 1 : -1);
      }
    }
    if (xsBuf.length < 2) continue;
    const order = xsBuf.map((_, i) => i).sort((a, b) => xsBuf[a] - xsBuf[b]);
    let winding = 0;
    for (let k = 0; k < order.length - 1; k++) {
      winding += dirsBuf[order[k]];
      if (winding !== 0) {
        const xa = Math.max(0, Math.round(xsBuf[order[k]]));
        const xb = Math.min(width, Math.round(xsBuf[order[k + 1]]));
        let idx = (y * width + xa) * 4;
        for (let x = xa; x < xb; x++) {
          rgba[idx] = color[0];
          rgba[idx + 1] = color[1];
          rgba[idx + 2] = color[2];
          rgba[idx + 3] = 255;
          idx += 4;
        }
      }
    }
  }
}

/** Draw one text segment (handle alignment via advance widths). */
function drawTextSegment(
  rgba: Uint8Array,
  width: number,
  height: number,
  t: TextSegment,
  xPx: number,
  yPx: number,
  sizePx: number,
  color: [number, number, number],
): void {
  const font = loadFont();
  if (!font) return;
  let x = xPx;
  if (t.align === 'center') x -= font.getAdvanceWidth(t.text, sizePx) / 2;
  else if (t.align === 'right') x -= font.getAdvanceWidth(t.text, sizePx);
  const contours = pathToContours(font.getPath(t.text, x, yPx, sizePx));
  fillContoursNonZero(rgba, width, height, contours, color);
}

/** Box-downsample a 2x supersampled RGBA buffer. */
function downsample2x(src: Uint8Array, w2: number, h2: number): { rgba: Uint8Array; width: number; height: number } {
  const w = Math.floor(w2 / 2);
  const h = Math.floor(h2 / 2);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i0 = ((y * 2) * w2 + x * 2) * 4;
      const i1 = i0 + 4;
      const i2 = ((y * 2 + 1) * w2 + x * 2) * 4;
      const i3 = i2 + 4;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        out[o + c] = Math.round((src[i0 + c] + src[i1 + c] + src[i2 + c] + src[i3 + c]) / 4);
      }
    }
  }
  return { rgba: out, width: w, height: h };
}

/* ------------------------------------------------------------------ */
/* Main rasteriser                                                     */
/* ------------------------------------------------------------------ */

export function rasterizeBars(geom: BarcodeGeometry, settings: ExportSettings): RasterResult {
  const dpi = settings.dpi && settings.dpi > 0 ? settings.dpi : 300;
  const notes: string[] = [];

  // Whole pixels per module — bars stay pixel-exact with no anti-aliasing.
  const exactPx = (geom.options.moduleWidthMm / 25.4) * dpi;
  const pxPerModule = Math.max(1, Math.round(exactPx));
  if (Math.abs(exactPx - pxPerModule) > 1e-6) {
    notes.push(
      `Module size snapped to ${pxPerModule} px (${((pxPerModule / dpi) * 25.4).toFixed(4)} mm) at ${dpi} DPI so bars stay pixel-exact.`,
    );
  }

  // Full artwork bounds (bars + bearer frame + human-readable text + quiet zones),
  // identical to the vector exports.
  const hasText = geom.text.length > 0;
  const ss = hasText ? 2 : 1; // supersample factor (smooth glyph edges)
  const ppm = pxPerModule * ss;
  const width = Math.round(geom.totalWidthModules * pxPerModule) * ss;
  const height = Math.round(geom.totalHeightModules * pxPerModule) * ss;

  const transparent = !!settings.transparentBackground;
  const [br, bgc, bb] = parseColor(geom.options.bgColor);
  const [fr, fgc, fb] = parseColor(geom.options.fgColor);

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (transparent) {
      rgba[i * 4 + 3] = 0;
    } else {
      rgba[i * 4] = br; rgba[i * 4 + 1] = bgc; rgba[i * 4 + 2] = bb; rgba[i * 4 + 3] = 255;
    }
  }

  // Integer pixel offsets: a fractional origin (e.g. the ISBN/ISSN title line
  // above the bars) would otherwise index the RGBA buffer at non-integer
  // positions and silently drop every bar (fixed in v1.2).
  const ox = Math.round((geom.quietLeft - geom.originXModules) * ppm);
  const oy = Math.round((geom.quietTop - geom.originYModules) * ppm);

  // Dark shapes. Vertical/horizontal edges are rounded per edge so bars never smear.
  for (const r of geom.dark) {
    const x0 = Math.round(r.x * ppm) + ox;
    const x1 = Math.round((r.x + r.w) * ppm) + ox;
    const y0 = Math.round(r.y * ppm) + oy;
    const y1 = Math.round((r.y + r.h) * ppm) + oy;
    const cx0 = Math.max(0, x0), cx1 = Math.min(width, x1);
    const cy0 = Math.max(0, y0), cy1 = Math.min(height, y1);
    for (let y = cy0; y < cy1; y++) {
      let idx = (y * width + cx0) * 4;
      for (let x = cx0; x < cx1; x++) {
        rgba[idx] = fr; rgba[idx + 1] = fgc; rgba[idx + 2] = fb; rgba[idx + 3] = 255;
        idx += 4;
      }
    }
  }

  // Human-readable text (Liberation Sans outlines).
  if (hasText) {
    const font = loadFont();
    if (!font) {
      notes.push('Human-readable text could not be rasterised (bundled font missing) — bars were exported without text.');
    } else {
      for (const t of geom.text) {
        const xPx = t.x * ppm + ox;
        const yPx = t.y * ppm + oy;
        const sizePx = t.fontSizeModules * ppm;
        drawTextSegment(rgba, width, height, t, xPx, yPx, sizePx, [fr, fgc, fb]);
      }
    }
  }

  let outW = width, outH = height;
  let out = rgba as Uint8Array;
  if (ss > 1) {
    const ds = downsample2x(rgba, width, height);
    out = ds.rgba; outW = ds.width; outH = ds.height;
  }

  return {
    width: outW,
    height: outH,
    rgba: out,
    pxPerModule,
    widthMm: (outW / dpi) * 25.4,
    heightMm: (outH / dpi) * 25.4,
    notes,
  };
}

/** Minimal PNG writer: 8-bit RGBA (or RGB), filter 0, pHYs with DPI metadata. */
export function encodePng(
  rgba: Uint8Array, width: number, height: number, dpi: number, transparent: boolean,
  opts: { gray?: boolean; level?: number } = {},
): Buffer {
  const useAlpha = transparent;
  const gray = !!opts.gray;
  const bpp = (gray ? 1 : 3) + (useAlpha ? 1 : 0);
  const raw = Buffer.alloc((bpp * width + 1) * height);
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0; // filter none
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x++) {
      const s = rowStart + x * 4;
      if (gray) {
        raw[o++] = rgba[s]; // grey images carry R=G=B
      } else {
        raw[o++] = rgba[s];
        raw[o++] = rgba[s + 1];
        raw[o++] = rgba[s + 2];
      }
      if (useAlpha) raw[o++] = rgba[s + 3];
    }
  }
  const level = Number.isFinite(opts.level) ? Math.max(0, Math.min(9, Math.round(opts.level!))) : 9;
  const idat = zlib.deflateSync(raw, { level });

  const chunks: Buffer[] = [];
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  chunks.push(sig);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;               // bit depth
  ihdr[9] = gray ? (useAlpha ? 4 : 0) : (useAlpha ? 6 : 2); // grey(+A) / RGB(A)
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunks.push(chunk('IHDR', ihdr));

  // pHYs: pixels per metre
  const ppm = Math.round(dpi / 0.0254);
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(ppm, 0);
  phys.writeUInt32BE(ppm, 4);
  phys[8] = 1; // unit = metre
  chunks.push(chunk('pHYs', phys));

  chunks.push(chunk('IDAT', idat));
  chunks.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crcBuf]);
}

let crcTable: Uint32Array | null = null;
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Baseline TIFF writer (RGB or RGBA, PackBits-compressed, DPI tags set). */
export function encodeTiff(
  rgba: Uint8Array, width: number, height: number, dpi: number, transparent: boolean,
  opts: { gray?: boolean; compression?: 'packbits' | 'none' } = {},
): Buffer {
  const gray = !!opts.gray;
  const color = gray ? 1 : 3;
  const samples = color + (transparent ? 1 : 0);
  const compress = opts.compression !== 'none';
  const packBits = (src: Buffer): Buffer => {
    const out: number[] = [];
    let i = 0;
    while (i < src.length) {
      let runLen = 1;
      while (i + runLen < src.length && runLen < 128 && src[i + runLen] === src[i]) runLen++;
      if (runLen >= 3) {
        out.push(257 - runLen, src[i]);
        i += runLen;
      } else {
        const litStart = i;
        let litEnd = i;
        while (litEnd < src.length && litEnd - litStart < 128) {
          if (litEnd + 2 < src.length && src[litEnd + 1] === src[litEnd] && src[litEnd + 2] === src[litEnd]) break;
          litEnd++;
        }
        out.push(litEnd - litStart - 1);
        for (let k = litStart; k < litEnd; k++) out.push(src[k]);
        i = litEnd;
      }
    }
    return Buffer.from(out);
  };

  // One strip per row.
  const bytesPerRow = width * samples;
  const strips: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const src = rgba.subarray(y * width * 4, (y + 1) * width * 4);
    const row = Buffer.alloc(bytesPerRow);
    for (let x = 0; x < width; x++) {
      row[x * samples] = src[x * 4];
      if (!gray) {
        row[x * samples + 1] = src[x * 4 + 1];
        row[x * samples + 2] = src[x * 4 + 2];
      }
      if (transparent) row[x * samples + color] = src[x * 4 + 3];
    }
    strips.push(compress ? packBits(row) : row);
  }
  const stripData = Buffer.concat(strips);

  // File layout:
  //  [0..8)   header
  //  [8..)    strip data
  //  offsArr  (4*height)
  //  countsArr(4*height)
  //  IFD      (2 + n*12 + 4)
  //  bitsArr  (2*samples)
  //  xRes/yRes (8 + 8)
  const offsAt = 8 + stripData.length;
  const countsAt = offsAt + 4 * height;
  const ifdAt = countsAt + 4 * height;
  const numEntries = transparent ? 14 : 13;
  const bitsAt = ifdAt + 2 + 12 * numEntries + 4;
  const xResAt = bitsAt + 2 * samples;
  const yResAt = xResAt + 8;
  const total = yResAt + 8;

  const buf = Buffer.alloc(total);
  buf.write('II', 0, 'ascii');     // little-endian
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdAt, 4);
  stripData.copy(buf, 8);
  let stripOff = 8;
  for (let y = 0; y < height; y++) {
    buf.writeUInt32LE(stripOff, offsAt + y * 4);
    stripOff += strips[y].length;
  }
  // StripByteCounts = the byte length of each strip (v1.3 fix: v1.2 wrote the
  // running offset here, so readers saw strip lengths that ran past the file).
  for (let y = 0; y < height; y++) {
    buf.writeUInt32LE(strips[y].length, countsAt + y * 4);
  }

  const entries: Array<[number, number, number, number] | number[]> = [
    [256, 3, 1, width],                      // ImageWidth
    [257, 3, 1, height],                     // ImageLength
    samples === 1 ? [258, 3, 1, 8] : samples === 2 ? [258, 3, 2, 0x00080008] : [258, 3, samples, bitsAt], // BitsPerSample (inline when it fits in 4 bytes)
    [259, 3, 1, compress ? 32773 : 1],       // Compression: PackBits / none
    [262, 3, 1, gray ? 1 : 2],               // Photometric: BlackIsZero / RGB
    [273, 4, height, offsAt],                // StripOffsets
    [277, 3, 1, samples],                    // SamplesPerPixel
    [274, 3, 1, 1],                          // Orientation: top-left
    [278, 3, 1, 1],                          // RowsPerStrip
    [279, 4, height, countsAt],              // StripByteCounts
    [282, 5, 1, xResAt],                     // XResolution
    [283, 5, 1, yResAt],                     // YResolution
    [296, 3, 1, 2],                          // ResolutionUnit: inch
    ...(transparent ? ([[338, 3, 1, 2]] as Array<[number, number, number, number]>) : []), // ExtraSamples: unassociated alpha
  ];
  entries.sort((a, b) => a[0] - b[0]);
  if (entries.length !== numEntries) throw new Error('TIFF IFD size mismatch');

  buf.writeUInt16LE(entries.length, ifdAt);
  let p = ifdAt + 2;
  for (const [tag, type, count, value] of entries as Array<[number, number, number, number]>) {
    buf.writeUInt16LE(tag, p);
    buf.writeUInt16LE(type, p + 2);
    buf.writeUInt32LE(count, p + 4);
    if (type === 3 && count === 1) {
      buf.writeUInt16LE(value, p + 8);
      buf.writeUInt16LE(0, p + 10);
    } else {
      buf.writeUInt32LE(value, p + 8);
    }
    p += 12;
  }
  buf.writeUInt32LE(0, p); // next IFD

  for (let k = 0; k < samples; k++) buf.writeUInt16LE(8, bitsAt + k * 2);
  buf.writeUInt32LE(Math.round(dpi), xResAt);
  buf.writeUInt32LE(1, xResAt + 4);
  buf.writeUInt32LE(Math.round(dpi), yResAt);
  buf.writeUInt32LE(1, yResAt + 4);

  return buf;
}

/** JPEG encoder wrapper (jpeg-js, quality 10-100). */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const jpeg = require('jpeg-js');

export function encodeJpeg(rgba: Uint8Array, width: number, height: number, quality: number): Buffer {
  const q = Math.max(10, Math.min(100, Math.round(quality)));
  const out = jpeg.encode({ data: Buffer.from(rgba), width, height }, q);
  return Buffer.from(out.data);
}

/** Quick structural check used by tests and diagnostics. */
export function pngInfo(buf: Buffer): { width: number; height: number; ppm: number } {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  // find pHYs
  let pos = 8;
  let ppm = 0;
  while (pos < buf.length - 8) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    if (type === 'pHYs') {
      ppm = buf.readUInt32BE(pos + 8);
      break;
    }
    pos += 12 + len;
  }
  return { width, height, ppm };
}

/* ------------------------------------------------------------------ */
/* v1.3: BMP writer, JPEG density, raster post-processing               */
/* ------------------------------------------------------------------ */

/**
 * Windows BMP writer: BITMAPINFOHEADER, 24-bit BI_RGB, bottom-up rows padded
 * to 4 bytes, pixels-per-metre set from the DPI. BMP has no reliable alpha
 * support in legacy readers, so the background is always solid.
 */
export function encodeBmp(rgba: Uint8Array, width: number, height: number, dpi: number): Buffer {
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const imageSize = rowBytes * height;
  const fileSize = 14 + 40 + imageSize;
  const buf = Buffer.alloc(fileSize);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10);           // pixel data offset
  buf.writeUInt32LE(40, 14);           // BITMAPINFOHEADER
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);        // positive = bottom-up
  buf.writeUInt16LE(1, 26);            // planes
  buf.writeUInt16LE(24, 28);           // bits per pixel
  buf.writeUInt32LE(0, 30);            // BI_RGB
  buf.writeUInt32LE(imageSize, 34);
  const ppm = Math.round(dpi / 0.0254);
  buf.writeInt32LE(ppm, 38);
  buf.writeInt32LE(ppm, 42);
  buf.writeUInt32LE(0, 46);
  buf.writeUInt32LE(0, 50);
  for (let y = 0; y < height; y++) {
    const dst = 54 + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const a = rgba[s + 3] / 255;
      // Composite any transparency onto white (BMP is written opaque).
      buf[dst + x * 3] = Math.round(rgba[s + 2] * a + 255 * (1 - a));
      buf[dst + x * 3 + 1] = Math.round(rgba[s + 1] * a + 255 * (1 - a));
      buf[dst + x * 3 + 2] = Math.round(rgba[s] * a + 255 * (1 - a));
    }
  }
  return buf;
}

/** Writes the DPI into the JFIF APP0 density fields (jpeg-js leaves 1:1 aspect units). */
export function setJpegDpi(buf: Buffer, dpi: number): Buffer {
  // SOI (FFD8) then APP0 (FFE0) "JFIF\0" ver(2) units(1) Xd(2) Yd(2)
  if (buf.length > 20 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff && buf[3] === 0xe0 &&
      buf.toString('ascii', 6, 10) === 'JFIF') {
    const d = Math.max(1, Math.min(65535, Math.round(dpi)));
    buf[13] = 1; // dots per inch
    buf.writeUInt16BE(d, 14);
    buf.writeUInt16BE(d, 16);
  }
  return buf;
}

export interface RasterPost {
  marginPx: number;
  rotation: 0 | 90 | 180 | 270;
  colorMode: 'rgb' | 'cmyk' | 'grayscale' | 'monochrome';
  /** Background RGBA for the added canvas margin. */
  bg: [number, number, number, number];
}

/**
 * Canvas margin → colour conversion → lossless 90° rotation. Applied after
 * rasterisation so module pixels are never resampled.
 */
export function postProcessRaster(rgba: Uint8Array, width: number, height: number, post: RasterPost): { rgba: Uint8Array; width: number; height: number } {
  let w = width, h = height, px = rgba;
  const m = Math.max(0, Math.round(post.marginPx));
  if (m > 0) {
    const W = w + 2 * m, H = h + 2 * m;
    const out = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) out.set(post.bg, i * 4);
    for (let y = 0; y < h; y++) out.set(px.subarray(y * w * 4, (y + 1) * w * 4), ((y + m) * W + m) * 4);
    px = out; w = W; h = H;
  }
  if (post.colorMode === 'grayscale' || post.colorMode === 'monochrome') {
    const out = new Uint8Array(px.length);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      let v = Math.round(0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2]);
      let a = px[o + 3];
      if (post.colorMode === 'monochrome') { v = v < 128 ? 0 : 255; a = a < 128 ? 0 : 255; }
      out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = a;
    }
    px = out;
  }
  const r = post.rotation;
  if (r === 90 || r === 180 || r === 270) {
    const W = r === 180 ? w : h, H = r === 180 ? h : w;
    const out = new Uint8Array(W * H * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let X: number, Y: number;
        if (r === 90) { X = h - 1 - y; Y = x; }
        else if (r === 180) { X = w - 1 - x; Y = h - 1 - y; }
        else { X = y; Y = w - 1 - x; }
        const s = (y * w + x) * 4, d = (Y * W + X) * 4;
        out[d] = px[s]; out[d + 1] = px[s + 1]; out[d + 2] = px[s + 2]; out[d + 3] = px[s + 3];
      }
    }
    px = out; w = W; h = H;
  }
  return { rgba: px, width: w, height: h };
}
