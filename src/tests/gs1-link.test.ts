import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { compareLink, levelTwo, linkCheckHtml, lookupNumber, lookupUrl, parseGs1Link, type LinkCheckInput } from '../shared/gs1-link';
import type { DecodeState } from '../shared/approval';
import type { SymbologyId } from '../shared/types';

// Dummy data only: GS1 demo prefix 952.
const LINK = 'https://npc.gs1.org.sa/catalog/01/09520002000019';
const st = (sym: SymbologyId, enc: string, link?: string, d: DecodeState = 'decoded-ok') => compareLink(sym, enc, d, link).status;
const reason = (text: string) => { const p = parseGs1Link(text); assert.equal(p.ok, false, text); return p.ok ? '' : p.reason; };

test('reads the GTIN from a GS1 link, with or without a custom path', () => {
  for (const u of [LINK, `  ${LINK}/ `, 'https://id.gs1.org/01/09520002000019', 'https://brand.example.com/some-extra/pathinfo/01/9520002000019?linkType=gs1:pip', 'http://example.com/01/%30%39520002000019']) {
    const p = parseGs1Link(u);
    assert.ok(p.ok, u);
    assert.equal(p.ok && p.gtin, '09520002000019', u);
  }
});
test('reads batch, serial and dates from the link', () => {
  const p = parseGs1Link('https://example.com/01/09520002000019/10/LOT%2F42/21/S1?17=271231&utm=x');
  assert.deepEqual(p.ok && p.others, [{ ai: '10', value: 'LOT/42' }, { ai: '21', value: 'S1' }, { ai: '17', value: '271231' }]);
});
test('knows GS1 sites from other sites, and is not fooled by look-alikes', () => {
  const known = (u: string) => { const p = parseGs1Link(u); return p.ok && p.gs1Site; };
  assert.equal(known(LINK), true);
  assert.equal(known('https://id.gs1.org/01/09520002000019'), true);
  for (const h of ['brand.example.com', 'gs1.org.example.com', 'evil-gs1.org', 'mygs1.org.sa']) assert.equal(known(`https://${h}/01/09520002000019`), false, h);
});
test('unusable links give a clear reason', () => {
  assert.match(reason('9520002000019'), /not a web link/i);
  assert.match(reason('javascript:alert(1)//01/09520002000019'), /not a web link/i);
  assert.match(reason('file:///01/09520002000019'), /not a web link/i);
  assert.match(reason('https://user:pw@example.com/01/09520002000019'), /user name/i);
  assert.match(reason('https://example.com/product/123'), /no GTIN/i);
  assert.match(reason('https://example.com/01/09520002000018'), /check digit/i);
  assert.match(reason('https://example.com/01/123'), /no GTIN/i);
  assert.match(reason('https://example.com/01/09520002000019/01/19520002000016'), /more than one GTIN/i);
  assert.match(reason('https://example.com/01/%E0%A4%A'), /not a web link/i);
});
test('compares the link with the barcode', () => {
  assert.equal(st('ean13', '9520002000019', LINK), 'match');
  assert.equal(st('ean13', '9520002000026', LINK), 'mismatch');
  assert.equal(st('upca', '012345678905', 'https://example.com/01/00012345678905'), 'match');
  assert.equal(st('upce', '01234565', 'https://example.com/01/00012345000065'), 'match');
  assert.equal(st('gs1-128', '010952000200001910LOT42', LINK), 'match');
  assert.equal(st('itf14', '19520002000016', LINK), 'mismatch');
  assert.equal(st('qrcode', 'https://id.gs1.org/01/09520002000019', LINK), 'match');
  assert.equal(st('qrcode', 'https://example.com/a', LINK), 'cannot-compare');
  assert.equal(st('code39', 'ABC', LINK), 'cannot-compare');
  assert.equal(st('ean13', '9520002000019', ' '), 'not-checked');
  assert.equal(st('ean13', '9520002000019', 'nonsense'), 'cannot-compare');
  assert.equal(st('ean13', '9520002000019', LINK, 'decode-failed'), 'cannot-compare');
});

const inp = (o: Partial<LinkCheckInput> = {}): LinkCheckInput => ({ link: '', source: '', result: '', shown: '', ...o });
const lvl = (o: Partial<LinkCheckInput>, sym: SymbologyId = 'ean13', enc = '9520002000019', d: DecodeState = 'decoded-ok') => {
  const i = inp(o);
  return levelTwo(i, compareLink(sym, enc, d, i.link));
};
test('level 2 is confirmed only with a GS1 source, the same product and no failed comparison', () => {
  assert.equal(lvl({}), 'not-checked');
  assert.equal(lvl({ link: LINK }), 'incomplete', 'a matching link alone proves nothing about the product');
  assert.equal(lvl({ link: LINK, source: 'link', result: 'same' }), 'confirmed');
  assert.equal(lvl({ source: 'vbg', result: 'same' }), 'confirmed', 'UPC without a link');
  assert.equal(lvl({ link: 'https://brand.example.com/01/09520002000019', source: 'link', result: 'same' }), 'incomplete');
  assert.equal(lvl({ source: 'upcitemdb', result: 'same' }), 'incomplete');
  assert.equal(lvl({ source: '', result: 'same' }), 'incomplete');
  assert.equal(lvl({ link: '', source: 'link', result: 'same' }), 'incomplete');
  assert.equal(lvl({ source: 'vbg', result: 'notfound' }), 'incomplete');
  assert.equal(lvl({ source: 'vbg', result: 'different' }), 'failed');
  assert.equal(lvl({ link: 'https://id.gs1.org/01/19520002000016', source: 'link', result: 'same' }), 'failed');
  assert.equal(lvl({ link: 'nonsense', source: 'vbg', result: 'same' }), 'incomplete');
  assert.equal(lvl({ source: 'vbg', result: 'same' }, 'ean13', '9520002000019', 'decode-failed'), 'incomplete');
  assert.equal(lvl({ source: 'vbg', result: 'same' }, 'code39', 'ABC'), 'incomplete');
});
test('the lookup opens only a valid pasted link or a fixed address', () => {
  assert.equal(lookupUrl('link', LINK), LINK);
  assert.equal(lookupUrl('link', 'file:///etc/passwd'), null);
  assert.equal(lookupUrl('link', ''), null);
  assert.equal(lookupUrl('other', LINK), null);
  assert.equal(lookupUrl('toString', LINK), null);
  assert.match(lookupUrl('vbg', '')!, /^https:\/\/www\.gs1\.org\//);
  assert.equal(lookupNumber('00012345678905'), '012345678905');
  assert.equal(lookupNumber('09520002000019'), '9520002000019');
  assert.equal(lookupNumber('19520002000016'), '19520002000016');
  assert.equal(lookupNumber('00000096385074'), '96385074');
});

const read = (l: string) => JSON.parse(fs.readFileSync(path.join(__dirname, `../../src/renderer/i18n/${l}.json`), 'utf8'));
const en = read('en');
const ar = read('ar');
const tr = (k: string) => { assert.ok(en[k], `missing ${k}`); return en[k] as string; };
const html = (o: Partial<LinkCheckInput>, enc = '9520002000019') => { const i = inp(o); return linkCheckHtml(i, compareLink('ean13', enc, 'decoded-ok', i.link), tr); };
test('the report section shows the result, escapes text and says who entered it', () => {
  const h = html({ link: LINK, source: 'link', result: 'same', shown: '<b>Demo Item 100g</b>' });
  assert.ok(h.includes('&lt;b&gt;Demo Item') && !h.includes('<b>Demo'));
  assert.ok(h.includes('npc.gs1.org.sa') && h.includes('class="ok"') && h.includes(en['report.link.entered']));
  assert.ok(html({ link: 'https://x.example/01/09520002000019"><script>' }).includes('<script>') === false);
  assert.ok(html({ link: LINK }, '9520002000026').includes('class="bad"'));
  assert.ok(!html({}).includes('class="ok"'));
  assert.ok(html({ source: 'vbg', result: 'same' }).includes('<code>9520002000019</code>'), 'without a link the number is still shown');
  assert.ok(html({ link: 'https://brand.example.com/01/09520002000019', source: 'link', result: 'same' }).includes(en['report.link.notGs1']));
});
test('every link-check text exists in Arabic', () => {
  for (const k of Object.keys(en).filter((x) => x.startsWith('report.link.') || x.startsWith('export.link'))) assert.ok(ar[k], `Arabic missing ${k}`);
});
