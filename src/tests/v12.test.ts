/**
 * v1.2 regression tests — GS1 EAN-13 geometry, add-ons, prefix rules,
 * scannability rules, CMYK output, batch limit, raster offset fix.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGeometry, physicalSizeMm } from '../shared/geometry';
import { validate, classifyGs1Prefix } from '../shared/validators';
import { defaultOptionsFor } from '../shared/symbologies';
import { scanWarnings } from '../shared/warnings';
import { runExport, runBatchExport, BATCH_LIMIT } from '../shared/export/exporter';
import { rawFnNode } from '../main/bwip-raw';
import type { SymbologyId, BarcodeOptions } from '../shared/types';

function geo(sym: SymbologyId, data: string, extra: Partial<BarcodeOptions> = {}) {
  const o = { ...defaultOptionsFor(sym), ...extra };
  const v = validate(sym, data, o);
  assert.ok(v.ok, JSON.stringify(v.errors));
  return { v, g: computeGeometry({ symbology: sym, encodedData: v.encodedData, options: { ...o, addon: v.addon }, rawFn: rawFnNode }) };
}

test('EAN-13 at 100% is 113X = 37.29 mm wide (11X left / 7X right, digit inside the quiet zone)', () => {
  const { g } = geo('ean13', '590123412345');
  assert.equal(Math.round(g.totalWidthModules), 113);
  assert.equal(physicalSizeMm(g).widthMm.toFixed(2), '37.29');
  assert.equal(g.quietLeft, 11);
  assert.equal(g.quietRight, 7);
});

test('UPC-A 9X/9X = 113X, EAN-8 7X/7X = 81X', () => {
  assert.equal(Math.round(geo('upca', '03600029145').g.totalWidthModules), 113);
  assert.equal(Math.round(geo('ean8', '9638507').g.totalWidthModules), 81);
});

test('guard bars extend exactly 5X below the data bars', () => {
  const { g } = geo('ean13', '590123412345');
  const H = g.options.heightMm / g.options.moduleWidthMm;
  const guards = g.dark.filter((r) => r.h > H + 0.01);
  assert.equal(guards.length, 6);
  for (const r of guards) assert.ok(Math.abs(r.y + r.h - (H + 5)) < 1e-6);
});

test('EAN-5 add-on via "data:addon" syntax: 11 + 95 + 9 + 47 + 5 = 167X, digits above', () => {
  const { v, g } = geo('ean13', '5901234123457:52495');
  assert.equal(v.addon, '52495');
  assert.equal(Math.round(g.totalWidthModules), 167);
  const addonText = g.text.filter((t) => t.x > 95);
  assert.equal(addonText.map((t) => t.text).join(''), '52495');
  assert.ok(addonText.every((t) => t.y < 20));
});

test('EAN-2 add-on via options.addon: 11 + 95 + 9 + 20 + 5 = 140X', () => {
  const { v, g } = geo('ean13', '5901234123457', { addon: '12' });
  assert.equal(v.addon, '12');
  assert.equal(Math.round(g.totalWidthModules), 140);
});

test('invalid add-on length is rejected', () => {
  const v = validate('ean13', '5901234123457', { ...defaultOptionsFor('ean13'), addon: '123' });
  assert.equal(v.ok, false);
});

test('light margin indicator ">" sits in the right quiet zone', () => {
  const { g } = geo('ean13', '590123412345', { lightMarginIndicator: true });
  const gt = g.text.find((t) => t.text === '>');
  assert.ok(gt && gt.x > 95 && gt.x + 3.5 <= 95 + g.quietRight + 1e-6);
});

test('bar width reduction narrows every bar but keeps the pitch', () => {
  const a = geo('ean13', '590123412345').g;
  const b = geo('ean13', '590123412345', { barWidthReductionMm: 0.033 }).g;
  assert.equal(a.dark.length, b.dark.length);
  for (let i = 0; i < a.dark.length; i++) {
    assert.ok(Math.abs(a.dark[i].w - b.dark[i].w - 0.1) < 1e-6);
    assert.ok(Math.abs(a.dark[i].x + a.dark[i].w / 2 - (b.dark[i].x + b.dark[i].w / 2)) < 1e-6);
  }
});

test('GS1 prefix classification (gs1.org/prefixes)', () => {
  assert.equal(classifyGs1Prefix('6281234567890')?.kind, 'info');
  assert.match(classifyGs1Prefix('6281234567890')!.label, /Saudi Arabia/);
  for (const p of ['2001234567893', '0201234567890', '0401234567890', '9521234567890', '9801234567890', '9811234567890', '9901234567890', '1401234567890', '9841234567890']) {
    assert.equal(classifyGs1Prefix(p)?.kind, 'warning', p);
  }
  assert.match(classifyGs1Prefix('9780306413155')!.label, /ISBN/);
  assert.match(classifyGs1Prefix('9770317847001')!.label, /ISSN/);
});

test('GS1 retail rules: X min/max, truncation, HRI hidden, raster snap', () => {
  const codes = (extra: Partial<BarcodeOptions>, dpi?: number) => scanWarnings(geo('ean13', '590123412345', extra).g, dpi).map((w) => w.code);
  assert.ok(codes({ moduleWidthMm: 0.25 }).includes('GS1_X_MIN'));
  assert.ok(codes({ moduleWidthMm: 0.7 }).includes('GS1_X_MAX'));
  assert.ok(codes({ heightMm: 15 }).includes('GS1_TRUNCATED'));
  assert.ok(!codes({}).includes('GS1_TRUNCATED'));
  assert.ok(codes({ showText: false }).includes('GS1_HRI'));
  assert.ok(codes({ moduleWidthMm: 0.264 }, 300).includes('GS1_RASTER_SNAP'));
  assert.ok(!codes({}, 300).includes('JPEG_ADVICE'));
});

test('CMYK PDF and EPS write DeviceCMYK operators', async () => {
  const { v } = geo('ean13', '590123412345');
  const base = { symbology: 'ean13' as SymbologyId, encodedData: v.encodedData, options: defaultOptionsFor('ean13'), rawFn: rawFnNode, verify: false };
  const pdf = await runExport({ ...base, settings: { format: 'pdf', fileName: 't', directory: '', cmyk: true, cmykFg: [0, 0, 0, 100], cmykBg: [0, 0, 0, 0] } });
  // Content streams are Flate-compressed: inflate them before searching for the CMYK operator.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const zlib = require('node:zlib') as typeof import('node:zlib');
  const raw = Buffer.from(pdf.bytes);
  const txt = raw.toString('latin1');
  let ops = '';
  for (const m of txt.matchAll(/stream\r?\n/g)) {
    const start = (m.index ?? 0) + m[0].length;
    const end = txt.indexOf('endstream', start);
    try { ops += zlib.inflateSync(raw.subarray(start, end)).toString('latin1'); } catch { ops += txt.slice(start, end); }
  }
  assert.match(ops, /0 0 0 1 k/);
  assert.doesNotMatch(ops, / rg\b/);
  const eps = await runExport({ ...base, settings: { format: 'eps', fileName: 't', directory: '', cmyk: true } });
  assert.match(Buffer.from(eps.bytes).toString('latin1'), /setcmykcolor/);
});

test('ISBN with the "ISBN …" title line rasterises and decodes (v1.1 dropped every bar)', async () => {
  const o = defaultOptionsFor('isbn');
  const v = validate('isbn', '978-0-306-41315-5:51999', o);
  const out = await runExport({ symbology: 'isbn', encodedData: v.encodedData, options: { ...o, addon: v.addon }, hrtPrefix: 'ISBN 978-0-306-41315-5', rawFn: rawFnNode, settings: { format: 'png', fileName: 't', directory: '', dpi: 300 }, verify: true });
  assert.equal(out.verification?.ok, true);
  assert.equal(out.verification?.decoded, '9780306413155');
});

test('batch limit is 50 and is enforced in the main process', async () => {
  assert.equal(BATCH_LIMIT, 50);
  const item = { symbology: 'ean13' as SymbologyId, encodedData: '5901234123457', options: defaultOptionsFor('ean13') };
  await assert.rejects(runBatchExport(Array(51).fill(item), { mode: 'individual', format: 'svg', directory: '/tmp/x', baseName: 'b', verify: false }, rawFnNode));
});
