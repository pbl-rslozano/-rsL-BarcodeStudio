/**
 * Round-trip verification: encode every symbology, rasterise the artwork,
 * decode the pixels with ZXing and compare against the original input —
 * the same pipeline the application's export verification uses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGeometry } from '../shared/geometry';
import type { RawFn } from '../shared/geometry';
import { defaultOptionsFor } from '../shared/symbologies';
import { validate } from '../shared/validators';
import { rasterizeBars } from '../shared/export/raster';
import { verifyRgba } from '../shared/verify';
import { rawFnNode } from '../main/bwip-raw';

const rawFn: RawFn = rawFnNode;

const SAMPLES: Array<[Parameters<typeof validate>[0], string]> = [
  ['ean13', '590123412345'],
  ['ean8', '9638507'],
  ['upca', '036000291452'],
  ['upce', '01234565'],
  ['isbn', '978-0-306-41315-5'],
  ['issn', '2049-3630'],
  ['code128', 'ABC-12345678'],
  ['gs1-128', '(01)09506000134352(10)ABC123'],
  ['code39', 'PART-4711'],
  ['itf14', '1234567890123'],
  ['ean14', '1234567890123'],
  ['sscc18', '12345678901234567'],
  ['databaromni', '1234567890123'],
  ['databarstacked', '1234567890123'],
  ['code93', 'ITEM-93-ABC'],
  ['codabar', 'A1234D'],
  ['codabarr', 'B567890C'],
  ['inter2of5', '12345670'],
  ['aztec', 'Aztec round-trip sample 2026'],
  ['qrcode', 'https://example.com/product/12345'],
  ['datamatrix', 'SN-88234-2026-A'],
  ['gs1datamatrix', '(01)09506000134352(17)261231(10)ABC123'],
  ['pdf417', 'PDF417 round-trip sample 2026'],
];

for (const [symbology, data] of SAMPLES) {
  test(`decode round-trip: ${symbology}`, () => {
    const options = defaultOptionsFor(symbology);
    const v = validate(symbology, data, options);
    assert.equal(v.ok, true, `validation failed: ${v.errors.map((e) => e.message).join('; ')}`);
    const g = computeGeometry({ symbology, encodedData: v.encodedData, options, gs1Elements: v.gs1Elements, rawFn });
    const raster = rasterizeBars(g, { format: 'png', fileName: 't', directory: '', dpi: 600, transparentBackground: false });
    const result = verifyRgba(symbology, g.encodedData, raster.rgba, raster.width, raster.height);
    assert.equal(result.ok, true, `decode/compare failed: ${result.message} (decoded=${result.decoded}, expected=${result.expected})`);
  });
}

test('decode round-trip: GS1-128 with multiple variable-length fields', () => {
  const symbology = 'gs1-128' as const;
  const options = defaultOptionsFor(symbology);
  const v = validate(symbology, '(01)09506000134352(10)ABC123(21)SER-42', options);
  assert.equal(v.ok, true);
  const g = computeGeometry({ symbology, encodedData: v.encodedData, options, gs1Elements: v.gs1Elements, rawFn });
  const raster = rasterizeBars(g, { format: 'png', fileName: 't', directory: '', dpi: 600, transparentBackground: false });
  const result = verifyRgba(symbology, g.encodedData, raster.rgba, raster.width, raster.height);
  assert.equal(result.ok, true, result.message);
  assert.ok((result.details ?? []).some((d) => d.includes('(21)')));
});

test('decode round-trip: QR at all EC levels', () => {
  for (const ec of ['L', 'M', 'Q', 'H'] as const) {
    const options = { ...defaultOptionsFor('qrcode'), ecLevel: ec };
    const v = validate('qrcode', 'EC test', options);
    assert.equal(v.ok, true);
    const g = computeGeometry({ symbology: 'qrcode', encodedData: v.encodedData, options, rawFn });
    const raster = rasterizeBars(g, { format: 'png', fileName: 't', directory: '', dpi: 600, transparentBackground: false });
    const result = verifyRgba('qrcode', g.encodedData, raster.rgba, raster.width, raster.height);
    assert.equal(result.ok, true, `EC ${ec}: ${result.message}`);
  }
});

/**
 * Structural round-trips: symbologies without a software decoder in the
 * verification engine. Assert encode + render produce sane geometry —
 * scanning correctness is certified by the BWIPP encoder + physical tests.
 */
const STRUCTURAL_SAMPLES: Array<[Parameters<typeof validate>[0], string]> = [
  ['code32', '12345678'],
  ['code11', '123-456'],
  ['code25', '1234567'],
  ['matrix2of5', '1234567'],
  ['msi', '1234567'],
  ['code16k', 'Code 16K structural sample'],
  ['identcode', '56310243041'],
  ['leitcode', '0123456789123'],
  ['pharmacode', '1234'],
  ['pharmacode2', '12345'],
  ['postnet', '12345678901'],
  ['planet', '12345678901'],
  ['royalmail', 'LE283SS'],
  ['databarlimited', '0123456789012'],
  ['databarexpanded', '(01)95012345678903(3103)000123'],
];

for (const [symbology, data] of STRUCTURAL_SAMPLES) {
  test(`structural round-trip: ${symbology}`, () => {
    const options = defaultOptionsFor(symbology);
    const v = validate(symbology, data, options);
    assert.equal(v.ok, true, `validation failed: ${v.errors.map((e) => e.message).join('; ')}`);
    const g = computeGeometry({ symbology, encodedData: v.encodedData, options, gs1Elements: v.gs1Elements, rawFn });
    assert.ok(g.dark.length > 0, 'no bars/modules produced');
    assert.ok(g.totalWidthModules > 0 && g.totalHeightModules > 0);
    const raster = rasterizeBars(g, { format: 'png', fileName: 't', directory: '', dpi: 600, transparentBackground: false });
    assert.ok(raster.width > 10 && raster.height > 10, 'raster render failed');
  });
}

test('structural round-trip: ISBN/ISSN include the prefix line', () => {
  for (const [symbology, data, prefix] of [
    ['isbn', '978-0-306-41315-5', 'ISBN 978-0-306-41315-5'],
    ['issn', '2049-3630', 'ISSN 2049-3630'],
  ] as const) {
    const options = defaultOptionsFor(symbology);
    const v = validate(symbology, data, options);
    assert.equal(v.ok, true);
    const g = computeGeometry({ symbology, encodedData: v.encodedData, options, rawFn, hrtPrefix: prefix });
    assert.ok(g.text.some((t) => t.text === prefix), 'prefix line missing above bars');
    assert.ok(g.text.some((t) => t.y < 0), 'prefix line not above the bars');
  }
});
