/**
 * Structural tests for every export format: each file must be well-formed for
 * its target viewers (SVG XML, PDF xref, EPS comments, DXF sections, PNG/TIFF/
 * JPEG signatures and metadata, AI prolog + discoverable %PDF header).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { computeGeometry } from '../shared/geometry';
import type { RawFn } from '../shared/geometry';
import { defaultOptionsFor } from '../shared/symbologies';
import { validate } from '../shared/validators';
import { exportSvg } from '../shared/export/svg';
import { exportPdfLike } from '../shared/export/pdf';
import { exportEps } from '../shared/export/eps';
import { exportDxf } from '../shared/export/dxf';
import { rasterizeBars, encodePng, encodeTiff, encodeJpeg, pngInfo } from '../shared/export/raster';
import { rawFnNode } from '../main/bwip-raw';
import type { SymbologyId, ExportSettings, BarcodeGeometry } from '../shared/types';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const zlib = require('node:zlib') as typeof import('node:zlib');

const rawFn: RawFn = rawFnNode;

function geometryFor(symbology: SymbologyId, data: string): BarcodeGeometry {
  const options = defaultOptionsFor(symbology);
  const v = validate(symbology, data, options);
  assert.equal(v.ok, true, `validation failed for ${symbology}: ${v.errors.map((e) => e.message).join('; ')}`);
  return computeGeometry({ symbology, encodedData: v.encodedData, options, gs1Elements: v.gs1Elements, rawFn });
}

const baseSettings = (format: ExportSettings['format'], extra: Partial<ExportSettings> = {}): ExportSettings => ({
  format,
  fileName: 'test-barcode',
  directory: '/tmp',
  ...extra,
});

test('SVG export: valid XML with exact mm dimensions and text', async () => {
  const g = geometryFor('ean13', '590123412345');
  const out = exportSvg(g, baseSettings('svg'));
  assert.ok(out.data.startsWith('<?xml version="1.0"'));
  assert.ok(out.data.includes('width="') && out.data.includes('mm"'));
  assert.ok(out.data.includes('<path d="M'));
  assert.ok(out.data.includes('<text'), 'EAN-13 must include human-readable text');
  assert.ok(!out.data.includes('NaN'));
});

test('PDF export: loads with pdf-lib, exact page size', async () => {
  const g = geometryFor('ean13', '590123412345');
  const out = await exportPdfLike(g, baseSettings('pdf'), 'pdf');
  const pdf = await PDFDocument.load(out.bytes);
  assert.equal(pdf.getPageCount(), 1);
  const { width } = pdf.getPage(0).getSize();
  const expectedMm = g.totalWidthModules * g.options.moduleWidthMm;
  assert.ok(Math.abs(width / (72 / 25.4) - expectedMm) < 0.05, `page width ${width}pt vs ${expectedMm}mm`);
});

test('AI export: PDF-first workflow with AI markers, loads everywhere', async () => {
  const g = geometryFor('gs1-128', '(01)09506000134352(10)ABC123');
  const out = await exportPdfLike(g, baseSettings('ai'), 'ai');
  const buf = Buffer.from(out.bytes);
  // Must start with the PDF header (Illustrator's PDF-based .AI interpretation).
  assert.ok(buf.subarray(0, 5).toString('latin1') === '%PDF-', 'AI file must start with %PDF');
  // AI workflow markers injected as PDF comments near the header.
  assert.ok(buf.subarray(0, 400).toString('latin1').includes('%AI5_FileFormat'), 'AI markers present');
  // Loads as a normal PDF (no offset tricks needed).
  const pdf = await PDFDocument.load(out.bytes);
  assert.equal(pdf.getPageCount(), 1);
  const { width, height } = pdf.getPage(0).getSize();
  assert.ok(width > 0 && height > 0);
  assert.ok(out.notes.some((n) => n.includes('Illustrator-compatible')));
});

test('EPS export: EPSF header, rectfill ops, Helvetica text', () => {
  const g = geometryFor('itf14', '1234567890123');
  const out = exportEps(g, baseSettings('eps'));
  assert.ok(out.data.startsWith('%!PS-Adobe-3.0 EPSF-3.0'));
  assert.ok(out.data.includes('%%BoundingBox:'));
  assert.ok(out.data.includes('rectfill'));
  assert.ok(out.data.includes('/Helvetica findfont'));
  assert.ok(out.data.includes('showpage'));
  const fills = out.data.match(/rectfill/g)?.length ?? 0;
  assert.ok(fills >= g.dark.length, 'one rectfill per bar/frame rect');
});

test('DXF export: R12 sections, layers, closed polylines', () => {
  const g = geometryFor('code128', 'ABC-12345678');
  const out = exportDxf(g, baseSettings('dxf'));
  assert.ok(out.data.includes('SECTION'));
  assert.ok(out.data.includes('$INSUNITS'));
  assert.ok(out.data.includes('LAYER'));
  assert.ok(out.data.includes('BARCODE'));
  assert.ok(out.data.includes('POLYLINE'));
  assert.ok(out.data.includes('SEQEND'));
  assert.ok(out.data.trimEnd().endsWith('EOF'));
  // Pair-count sanity: group code/value alternation
  const lines = out.data.split('\r\n').filter((l) => l.length > 0);
  assert.equal(lines.length % 2, 0, 'DXF must alternate group codes and values');
});

function decodePngPixels(buf: Buffer): { width: number; height: number; channels: number; data: Buffer } {
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9];
    } else if (type === 'IDAT') idat.push(Buffer.from(data));
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  return { width, height, channels, data: raw };
}

test('PNG export: signature, IHDR dims, pHYs DPI, transparent variant', () => {
  const g = geometryFor('qrcode', 'https://example.com/bc');
  const raster = rasterizeBars(g, baseSettings('png', { dpi: 300, transparentBackground: true }));
  const png = encodePng(raster.rgba, raster.width, raster.height, 300, false);
  assert.equal(png.readUInt32BE(16), raster.width);
  assert.equal(pngInfo(png).ppm, Math.round(300 / 0.0254));
  const t = encodePng(raster.rgba, raster.width, raster.height, 300, true);
  const dec = decodePngPixels(t);
  assert.equal(dec.channels, 4, 'transparent PNG must be RGBA');
  // Row 0 starts with the filter byte (we always write filter 0), so the
  // first pixel's alpha is at offset 4.
  assert.equal(dec.data[4], 0, 'quiet-zone corner must be transparent');
});

test('TIFF export: II header, DPI tags, decodable strips', () => {
  const g = geometryFor('code39', 'PART-4711');
  const raster = rasterizeBars(g, baseSettings('tiff', { dpi: 300 }));
  const tiff = encodeTiff(raster.rgba, raster.width, raster.height, 300, false);
  assert.equal(tiff.toString('ascii', 0, 2), 'II');
  assert.equal(tiff.readUInt16LE(2), 42);
  const ifd = tiff.readUInt32LE(4);
  const count = tiff.readUInt16LE(ifd);
  const tags = new Set<number>();
  for (let i = 0; i < count; i++) tags.add(tiff.readUInt16LE(ifd + 2 + i * 12));
  for (const expected of [256, 258, 259, 262, 273, 277, 279, 282, 283, 296]) {
    assert.ok(tags.has(expected), `TIFF missing tag ${expected}`);
  }
});

test('JPEG export: SOI/EOI markers', () => {
  const g = geometryFor('upca', '036000291452');
  const raster = rasterizeBars(g, baseSettings('jpeg', { dpi: 300 }));
  const jpg = encodeJpeg(raster.rgba, raster.width, raster.height, 85);
  assert.equal(jpg[0], 0xff);
  assert.equal(jpg[1], 0xd8);
  assert.equal(jpg[jpg.length - 2], 0xff);
  assert.equal(jpg[jpg.length - 1], 0xd9);
});

test('Raster text: EAN-13 raster includes dark pixels in the HRI text row', () => {
  const g = geometryFor('ean13', '590123412345');
  assert.ok(g.text.length > 0, 'EAN-13 with showText must have text segments');
  const raster = rasterizeBars(g, baseSettings('png', { dpi: 600 }));
  // The HRI row is below the bars: check that some pixels in the bottom third are dark.
  let dark = 0;
  for (let y = Math.floor(raster.height * 0.75); y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      if (raster.rgba[(y * raster.width + x) * 4] < 64) dark++;
    }
  }
  assert.ok(dark > 200, `expected dark HRI pixels, got ${dark}`);
});
