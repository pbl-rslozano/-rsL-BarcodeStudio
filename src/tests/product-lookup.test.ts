import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchProduct, readProduct, type FetchLike } from '../shared/product-lookup';
import { compareLink, linkBarcode, linkCheckHtml, parseGs1Link } from '../shared/gs1-link';
import { defaultOptionsFor } from '../shared/symbologies';
import { validate } from '../shared/validators';
import type { SymbologyId } from '../shared/types';

// Dummy data only: GS1 demo prefix 952.
const GTIN = '09520002000019';
const RECORD = { barcode: '9520002000019', productnameenglish: ' Demo  Item 100g ', productnamearabic: 'صنف تجريبي', BrandName: 'Demo', companyName: 'Demo Company', size: '100', unit: 'g' };
const answer = (status: number, body: unknown): FetchLike => async () => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const made = (path: string, current: SymbologyId = 'qrcode') => { const p = parseGs1Link(`https://example.com/${path}`); assert.ok(p.ok, path); return linkBarcode(p, current); };

test('a link becomes a valid barcode of the type its number needs', () => {
  const cases: Array<[string, SymbologyId, string]> = [
    ['01/09520002000019', 'ean13', '9520002000019'], ['01/00012345678905', 'upca', '012345678905'],
    ['01/00000096385074', 'ean8', '96385074'], ['01/19520002000016', 'itf14', '19520002000016'],
  ];
  for (const [path, symbology, data] of cases) {
    assert.deepEqual(made(path), { symbology, data });
    const v = validate(symbology, data, defaultOptionsFor(symbology));
    assert.equal(v.ok, true, `${path}: ${v.errors.map((e) => e.message).join()}`);
    assert.equal(v.encodedData, data);
  }
});
test('a chosen GS1 type is kept, with batch and date', () => {
  for (const s of ['gs1-128', 'gs1datamatrix'] as const) {
    const b = made('01/09520002000019/10/LOT42?17=271231', s);
    assert.deepEqual(b, { symbology: s, data: '(01)09520002000019(10)LOT42(17)271231' });
    assert.equal(validate(s, b.data, defaultOptionsFor(s)).ok, true);
  }
});
test('asks GS1 Saudi for the number without filler zeros, and sends nothing else', async () => {
  const calls: Array<[string, RequestInit]> = [];
  const r = await fetchProduct(GTIN, async (url, init) => { calls.push([url, init]); return answer(200, { status: true, product: RECORD })(url, init); });
  assert.deepEqual(r, { ok: true, product: { gtin: GTIN, name: 'Demo Item 100g', nameAr: 'صنف تجريبي', brand: 'Demo', company: 'Demo Company', size: '100 g' } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://traceapi.gs1.org.sa/product_by_gtin?gtin=9520002000019');
  assert.deepEqual([calls[0][1].credentials, calls[0][1].redirect, calls[0][1].body], ['omit', 'error', undefined]);
});
test('a number that is not a GTIN is never sent', async () => {
  for (const bad of ['', '9520002000019', '09520002000018', '0952000200001&', 'undefined']) {
    assert.deepEqual(await fetchProduct(bad, async () => { throw new Error('sent'); }), { ok: false, reason: 'notfound' }, bad);
  }
});
test('every other answer gives a reason, never details', async () => {
  const reason = async (f: FetchLike) => { const r = await fetchProduct(GTIN, f); return r.ok ? 'ok' : r.reason; };
  assert.equal(await reason(answer(404, { status: false, error: 'Product not found' })), 'notfound');
  assert.equal(await reason(answer(404, '<html>gone</html>')), 'changed');
  assert.equal(await reason(answer(200, '<html></html>')), 'changed');
  assert.equal(await reason(answer(200, 'null')), 'changed');
  assert.equal(await reason(answer(200, { status: true, product: { ...RECORD, barcode: '9520002000026' } })), 'changed');
  assert.equal(await reason(answer(200, { status: true, product: { barcode: RECORD.barcode } })), 'changed');
  assert.equal(await reason(answer(200, ' '.repeat(1024 * 1024 + 1))), 'changed');
  assert.equal(await reason(answer(500, '')), 'offline');
  assert.equal(await reason(async () => { throw new Error('no network'); }), 'offline');
});
test('a unit number is left out, not guessed', () => {
  const r = readProduct({ status: true, product: { ...RECORD, unit: '78' } }, GTIN);
  assert.equal(r.ok && r.product.size, '100');
});
test('the report says when the app fetched the details, and still needs the reviewer', () => {
  const link = `https://example.com/01/${GTIN}`;
  const cmp = compareLink('ean13', '9520002000019', 'decoded-ok', link);
  const html = (fetched: boolean) => linkCheckHtml({ link, source: 'gs1sa', result: '', shown: 'Demo Item', fetched }, cmp, (k) => k);
  assert.match(html(true), /report\.link\.fetched/);
  assert.match(html(true), /report\.link\.incomplete/);
  assert.match(html(false), /report\.link\.entered/);
});
