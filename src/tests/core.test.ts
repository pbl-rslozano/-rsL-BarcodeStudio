/**
 * Unit tests: check digits, validation (plain-language errors), GS1 parsing,
 * project files, scan warnings.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gs1Mod10CheckDigit, itf14CheckDigit, code39Mod43CheckChar, upceToUpca, upcaToUpce, upceSixToUpcaBody, isbn10CheckChar, issnCheckChar, code11CheckC, msiMod10CheckDigit, dpdCheckDigit } from '../shared/check-digits';
import { validate } from '../shared/validators';
import { parseGs1Ais, lookupAi, GS, gs1FullYear, cleanEncoderError } from '../shared/gs1-ais';
import { rawFnNode } from '../main/bwip-raw';
import { defaultOptionsFor } from '../shared/symbologies';
import { newProject, parseProject, serializeProject } from '../shared/project';

const opts = defaultOptionsFor('ean13');
const optsStrict = { ...opts, validateCheckDigit: true };

/* ---------------- check digits ---------------- */

test('EAN-13 check digit (known values)', () => {
  assert.equal(gs1Mod10CheckDigit('590123412345'), 7);
  assert.equal(gs1Mod10CheckDigit('952000200001'), 9); // GS1 demo prefix 952
  assert.equal(gs1Mod10CheckDigit('01234567890'), 5);  // UPC-A dummy number 012345678905
});

test('ITF-14 check digit', () => {
  assert.equal(itf14CheckDigit('1234567890123'), 1);
});

test('Code 39 MOD 43 check character', () => {
  assert.equal(code39Mod43CheckChar('ACME-123'), 'E'); // sum=100, 100%43=14 → 'E'
  assert.equal(code39Mod43CheckChar('A'), 'A');
});

test('UPC-E expansion cases', () => {
  // Canonical GS1 example: UPC-E 01234565 ↔ UPC-A 012345000065
  const expanded = upceToUpca('0', '123456');
  assert.equal(expanded, '012345000065');
  // Round-trip compression
  assert.equal(upcaToUpce('012345000065'), '01234565');
  // Case L in {0,1,2}: six 654321 (a=6 b=5 c=4 d=3 e=2 L=1) → body 651 0000 432
  assert.equal(upceSixToUpcaBody('654321'), '6510000432');
  // Non-6-digit input rejected
  assert.equal(upceSixToUpcaBody('1234'), null);
  assert.equal(upceToUpca('0', '12345'), null);
});

/* ---------------- validators ---------------- */

test('EAN-13: auto check digit, wrong check digit, length errors', () => {
  const r12 = validate('ean13', '590123412345', opts);
  assert.equal(r12.ok, true);
  assert.equal(r12.encodedData, '5901234123457');
  assert.equal(r12.addedCheckDigit, '7');

  const bad = validate('ean13', '5901234123458', opts);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /check digit should be 7/);

  const strict = validate('ean13', '590123412345', optsStrict);
  assert.equal(strict.ok, false);
  assert.match(strict.errors[0].message, /13 digits/);

  const letters = validate('ean13', '590123AB1234', opts);
  assert.equal(letters.ok, false);
  assert.match(letters.errors[0].message, /digits only/);

  const short = validate('ean13', '590', opts);
  assert.equal(short.ok, false);
  assert.match(short.errors[0].message, /You entered 3/);
});

test('EAN-13: correct 13-digit input verifies', () => {
  const r = validate('ean13', '5901234123457', opts);
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '5901234123457');
});

test('EAN-8 / UPC-A validation', () => {
  const ean8 = validate('ean8', '9638507', opts);
  assert.equal(ean8.encodedData, '96385074');
  const upca = validate('upca', '012345678905', opts);
  assert.equal(upca.ok, true);
  assert.equal(upca.encodedData, '012345678905');
  const upcaBad = validate('upca', '012345678906', opts);
  assert.equal(upcaBad.ok, false);
});

test('UPC-E validation with expansion warning', () => {
  const r = validate('upce', '01234565', opts);
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '01234565');
  assert.ok(r.warnings.some((w) => w.code === 'UPCE_EXPANSION'));
  assert.ok(r.warnings[0].message.includes('012345000065'));
});

test('Code 39: charset and check character', () => {
  const r = validate('code39', 'PART-4711', { ...opts, code39Check: true });
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, 'PART-4711' + code39Mod43CheckChar('PART-4711'));
  const lower = validate('code39', 'part', opts);
  assert.equal(lower.ok, false);
  assert.match(lower.errors[0].message, /uppercase/);
  const bad = validate('code39', 'ABC#', opts);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /#/);
});

test('ITF-14 validation', () => {
  const r = validate('itf14', '12345678901231', opts);
  assert.equal(r.ok, true);
  const bad = validate('itf14', '12345678901232', opts);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /should be 1/);
});

test('Code 128 vs GS1-128 distinction', () => {
  // Plain Code 128 rejects AI-formatted GS1 punctuation? No — it accepts any ASCII.
  const c128 = validate('code128', 'ABC-12345678', opts);
  assert.equal(c128.ok, true);
  // GS1-128 requires valid AIs
  const bad = validate('gs1-128', 'HELLO WORLD', opts);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /Application Identifier/);
});

test('2D validators: control characters rejected, long text rejected', () => {
  const qr = validate('qrcode', 'https://example.com', opts);
  assert.equal(qr.ok, true);
  const qrCtrl = validate('qrcode', 'a\u0001b', opts);
  assert.equal(qrCtrl.ok, false);
  const long = validate('qrcode', 'x'.repeat(5000), opts);
  assert.equal(long.ok, false);
  const dm = validate('datamatrix', 'SN-88234', opts);
  assert.equal(dm.ok, true);
  const pdf = validate('pdf417', 'Some longer text for pdf417', opts);
  assert.equal(pdf.ok, true);
});

/* ---------------- GS1 ---------------- */

test('GS1: parenthesised input parses and validates', () => {
  const r = parseGs1Ais('(01)09506000134352(10)ABC123');
  assert.equal(r.ok, true);
  assert.equal(r.elements.length, 2);
  assert.equal(r.elements[0].ai, '01');
  assert.equal(r.elements[0].value, '09506000134352');
  assert.equal(r.elements[1].ai, '10');
  // (01) is fixed-length (self-delimiting, no FNC1); (10) is last → no FNC1 either.
  assert.equal(r.raw, '010950600013435210ABC123');
});

test('GS1: GS separator only after variable-length non-last fields', () => {
  const r = parseGs1Ais('(01)09506000134352(10)ABC123(21)X1');
  assert.equal(r.ok, true);
  assert.equal(r.raw, '010950600013435210ABC123' + GS + '21X1');
});

test('GS1: unknown AI is an error, never silently passed', () => {
  const r = parseGs1Ais('(99x)abc');
  assert.equal(r.ok, false);
  // 99 is known; use truly unknown
  const r2 = parseGs1Ais('(77)123');
  assert.equal(r2.ok, false);
  assert.match(r2.errors[0], /not in the supported GS1 table/);
});

test('GS1: date validation', () => {
  const good = parseGs1Ais('(01)09506000134352(17)261231');
  assert.equal(good.ok, true);
  const badMonth = parseGs1Ais('(01)09506000134352(17)261301');
  assert.equal(badMonth.ok, false);
  assert.match(badMonth.errors[0], /month must be 01/);
  // DD = 00 means "end of month" (GS1 General Specifications 7.12) and is valid.
  assert.equal(parseGs1Ais('(01)09506000134352(17)261200').ok, true);
  const badDay = parseGs1Ais('(01)09506000134352(17)261232');
  assert.equal(badDay.ok, false);
});

test('GS1: decimal measure AIs (330x) validate', () => {
  const r = parseGs1Ais('(01)09506000134352(3302)000150');
  assert.equal(r.ok, true);
  assert.equal(lookupAi('3302')?.format, 'decimal');
  const short = parseGs1Ais('(3302)15');
  assert.equal(short.ok, false);
  assert.match(short.errors[0], /exactly 6 digits/);
});

test('GS1: GTIN (01) must be exactly 14 digits', () => {
  const r = parseGs1Ais('(01)1234');
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /exactly 14 digits/);
});

test('GS1: raw mode parses fixed-length self-delimiting AIs', () => {
  const r = parseGs1Ais('0109506000134352' + GS + '10ABC123');
  assert.equal(r.ok, true);
  assert.equal(r.elements.length, 2);
  assert.equal(r.elements[1].value, 'ABC123');
});

test('GS1 v1.3.1: real calendar dates, leap years and day 00', () => {
  assert.equal(parseGs1Ais('(17)270231').ok, false, '31 Feb');
  assert.match(parseGs1Ais('(17)270231').errors[0], /not a real date/);
  assert.equal(parseGs1Ais('(17)270229').ok, false, '29 Feb 2027');
  assert.equal(parseGs1Ais('(17)280229').ok, true, '29 Feb 2028');
  assert.equal(parseGs1Ais('(15)270430').ok, true);
  assert.equal(parseGs1Ais('(15)270431').ok, false, '31 Apr');
  for (const ai of ['11', '12', '13', '15', '16', '17']) assert.equal(parseGs1Ais(`(${ai})271200`).ok, true, `(${ai}) day 00`);
  const now = new Date(2026, 11, 13);
  assert.equal(gs1FullYear(27, now), 2027);
  assert.equal(gs1FullYear(75, now), 2075);
  assert.equal(gs1FullYear(77, now), 1977);
});

test('GS1 v1.3.1: check digits inside AIs 00/01/02/41x/8003/8017/8018', () => {
  assert.equal(parseGs1Ais('(01)09520002000019').ok, true);
  const bad = parseGs1Ais('(01)09520002000011');
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /check digit should be 9, not 1/);
  assert.equal(parseGs1Ais('(00)106141411234567897').ok, true);
  assert.equal(parseGs1Ais('(00)106141411234567898').ok, false);
  assert.equal(parseGs1Ais('(02)09520002000019(37)12').ok, true);
  assert.equal(parseGs1Ais('(414)9520002000001').ok, false);
  assert.equal(parseGs1Ais('(414)9520002000002').ok, true);
  assert.equal(parseGs1Ais('(8003)0123456789012921').ok, false);
  assert.equal(parseGs1Ais('(8003)0123456789012821').ok, true);
});

test('GS1 v1.3.1: CSET 82 and brackets in values', () => {
  assert.equal(parseGs1Ais('(10)A-B/C.D_e!%').ok, true);
  for (const v of ['LOT 42', 'LOT#42', 'LOT@1', 'A$B', 'A~B']) assert.equal(parseGs1Ais(`(10)${v}`).ok, false, v);
  assert.match(parseGs1Ais('(10)LOT 42').errors[0], /contains space/);
  assert.match(parseGs1Ais('(10)AB)').errors[0], /bracket/);
  assert.match(parseGs1Ais('0109520002000019' + GS + '10A(B').errors[0], /bracket/);
});

test('GS1 v1.3.1: AI titles and 4-digit measure AIs', () => {
  assert.equal(lookupAi('00')?.title, 'Serial Shipping Container Code (SSCC)');
  assert.equal(lookupAi('400')?.title, "Customer's purchase order number");
  assert.equal(lookupAi('3300')?.title, 'Logistic weight, kilograms');
  assert.equal(lookupAi('3402')?.title, 'Logistic weight, pounds');
  assert.equal(lookupAi('3312')?.title, 'Logistic length or first dimension, metres');
  assert.equal(lookupAi('331'), undefined, 'a 3-digit prefix is not an AI');
  assert.equal(lookupAi('3106'), undefined, 'decimal places 0-5 only');
  assert.equal(parseGs1Ais('(3312)000150').ok, true);
  assert.equal(parseGs1Ais('331200015010ABC').elements[0].ai, '3312');
});

test('GS1 v1.3.1: parser agrees with the bwip-js GS1 linter', () => {
  const cases = ['(01)09520002000019', '(01)09520002000011', '(00)106141411234567897', '(00)123456789012345678', '(17)271200', '(17)270231',
    '(10)LOT 42', '(10)LOT#42', '(10)A-B/C.D_e', '(414)9520002000001', '(8003)012345678905121', '(3312)000150', '(01)09520002000019(10)LOT42(17)271231'];
  for (const c of cases) {
    const ours = parseGs1Ais(c).ok;
    let theirs = true;
    try { rawFnNode('gs1-128', c, {}); } catch { theirs = false; }
    assert.equal(ours, theirs, c);
  }
  assert.equal(cleanEncoderError('bwipp.GS1badChecksum#3251: AI 01: Bad checksum'), 'AI 01: Bad checksum');
});

/* ---------------- project files ---------------- */

test('Project files: save, parse, reject foreign/wrong-version', () => {
  const p = newProject('ean13', '590123412345', opts, { format: 'png', dpi: 600 });
  const json = serializeProject(p);
  const back = parseProject(json);
  assert.ok(back.ok);
  if (back.ok) {
    assert.equal(back.project.symbology, 'ean13');
    assert.equal(back.project.exportPreferences.dpi, 600);
  }
  assert.ok(!parseProject('{"schema":"other","version":1}').ok);
  assert.ok(!parseProject('not json').ok);
  const newer = JSON.stringify({ ...p, version: 99 });
  const r99 = parseProject(newer);
  assert.ok(!r99.ok);
});

/* ---------------- v1.1.0: new check digits ---------------- */

test('ISBN-10 check character', () => {
  // Canonical example: 0-306-40615-2
  assert.equal(isbn10CheckChar('030640615'), '2');
  // X check: 043942089X
  assert.equal(isbn10CheckChar('043942089'), 'X');
});

test('ISSN check character', () => {
  assert.equal(issnCheckChar('2049363'), '0');   // 2049-3630
  assert.equal(issnCheckChar('1144875'), 'X');   // 1144-875X
});

test('Code 11 C/K check characters', () => {
  assert.equal(code11CheckC('123-456'), '1');
});

test('MSI mod-10 (Luhn) check digit', () => {
  assert.equal(msiMod10CheckDigit('1234567'), 4);
});

test('Deutsche Post (4/9 weights) check digit', () => {
  // Matches the BWIPP-rendered Identcode 56.310 243.041 4
  assert.equal(dpdCheckDigit('56310243041'), 4);
});

/* ---------------- v1.1.0: new validators ---------------- */

const optsCodabar = defaultOptionsFor('codabar');
const optsEan14 = defaultOptionsFor('ean14');

test('EAN-14: auto check digit + parenthesised encoded data', () => {
  const r = validate('ean14', '1234567890123', optsEan14);
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '(01)12345678901231');
  const bad = validate('ean14', '12345678901239', optsEan14);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /check digit should be 1/);
});

test('SSCC-18: auto check digit', () => {
  const r = validate('sscc18', '12345678901234567', defaultOptionsFor('sscc18'));
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '(00)123456789012345675');
});

test('ISBN: ISBN-13 validation + ISBN-10 conversion', () => {
  const r13 = validate('isbn', '978-0-306-41315-5', defaultOptionsFor('isbn'));
  assert.equal(r13.ok, true);
  assert.equal(r13.encodedData, '9780306413155');
  const r10 = validate('isbn', '0-306-40615-2', defaultOptionsFor('isbn'));
  assert.equal(r10.ok, true);
  assert.equal(r10.encodedData, '9780306406157');
  const badPrefix = validate('isbn', '1234567890128', defaultOptionsFor('isbn'));
  assert.equal(badPrefix.ok, false);
});

test('ISSN: validation and EAN-13 encoding', () => {
  const r = validate('issn', '2049-3630', defaultOptionsFor('issn'));
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '9772049363002');
});

test('GS1 DataBar Limited rejects GTINs with indicator > 1', () => {
  const r = validate('databarlimited', '95012345678903'.slice(0, 13), defaultOptionsFor('databarlimited'));
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /indicator digit/);
});

test('Codabar requires start/stop', () => {
  const missing = validate('codabar', '1234', optsCodabar);
  assert.equal(missing.ok, false);
  assert.match(missing.errors[0].message, /start and stop/);
  const good = validate('codabar', 'A1234D', optsCodabar);
  assert.equal(good.ok, true);
  assert.equal(good.encodedData, 'A1234D');
});

test('Interleaved 2 of 5: even length rule and optional check digit', () => {
  const noCheck = defaultOptionsFor('inter2of5');
  const odd = validate('inter2of5', '1234567', noCheck);
  assert.equal(odd.ok, false);
  assert.match(odd.errors[0].message, /even number of digits/);
  const withCheck = { ...noCheck, optionalCheckDigit: true };
  const fixed = validate('inter2of5', '1234567', withCheck);
  assert.equal(fixed.ok, true);
  assert.equal(fixed.encodedData, '12345670');
});

test('Code 11: optional check digit', () => {
  const withCheck = { ...defaultOptionsFor('code11'), optionalCheckDigit: true };
  const r = validate('code11', '123-456', withCheck);
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '123-4561');
});

test('Identcode check digit (4/9 weights)', () => {
  const r = validate('identcode', '56310243041', defaultOptionsFor('identcode'));
  assert.equal(r.ok, true);
  assert.equal(r.encodedData, '563102430414');
});

test('POSTNET accepts 5/9/11 digits only', () => {
  const ok = validate('postnet', '12345', defaultOptionsFor('postnet'));
  assert.equal(ok.ok, true);
  const bad = validate('postnet', '1234', defaultOptionsFor('postnet'));
  assert.equal(bad.ok, false);
});

test('Pharmacode range enforcement', () => {
  const ok = validate('pharmacode', '1234', defaultOptionsFor('pharmacode'));
  assert.equal(ok.ok, true);
  const bad = validate('pharmacode', '131071', defaultOptionsFor('pharmacode'));
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /outside that range/);
});
