/**
 * Approved-number check: comparison, batch import / export and report section.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareApproved, type DecodeState } from '../shared/approval';
import { planJob, runJob, summaryCsv, summaryJson, approvalLabel } from '../shared/batch/engine';
import { BEM_FORMATS, defaultFormatConfigMap } from '../shared/batch/defaults';
import { parseCsv, rowsToRecords, type SheetRows } from '../shared/batch/records';
import { rawFnNode } from '../main/bwip-raw';
import { approvalSectionHtml, signOffHtml } from '../shared/approval-report';
import type { BatchJob, BemFormat } from '../shared/batch/types';
import type { SymbologyId } from '../shared/types';

const s = (sym: SymbologyId, enc: string, appr?: string, d: DecodeState = 'decoded-ok') =>
  compareApproved(sym, enc, d, appr).status;

test('a valid UPC for another variant is a mismatch', () => {
  assert.equal(s('upca', '012345678912', '012345678905'), 'mismatch');
});
test('GTIN forms of the same number match', () => {
  assert.equal(s('upca', '012345678905', '012345678905'), 'match');
  assert.equal(s('upca', '012345678905', '0012345678905'), 'match');
  assert.equal(s('upca', '012345678905', '00012345678905'), 'match');
  assert.equal(s('ean13', '9520002000019', '952-0002 000019'), 'match');
  assert.equal(s('ean8', '96385074', '96385074'), 'match');
  assert.equal(s('upce', '01234565', '01234565'), 'match');
  assert.equal(s('upce', '01234565', '012345000065'), 'match');
  assert.equal(s('gs1-128', '010952000200001910LOT42', '9520002000019'), 'match');
  assert.equal(s('issn', '9770317847001', '9770317847001'), 'match');
  assert.equal(s('databaromni', '(01)09520002000019', '9520002000019'), 'match');
});
test('unusable approved numbers cannot be compared', () => {
  assert.equal(s('upca', '012345678905', '12345678905'), 'cannot-compare');
  assert.equal(s('upca', '012345678905', '012345678906'), 'cannot-compare');
  assert.equal(s('upca', '012345678905', '01234565'), 'cannot-compare');
  assert.equal(s('upca', '012345678905', '1.2345678905E+10'), 'cannot-compare');
  assert.equal(s('gs1-128', '10LOT42', '9520002000019'), 'cannot-compare');
});
test('no approved number, or an unsupported type, is not checked', () => {
  assert.equal(s('upca', '012345678905', '   '), 'not-checked');
  assert.equal(s('upca', '012345678905', undefined), 'not-checked');
  assert.equal(s('code39', 'ABC', 'ABC'), 'not-checked');
});
test('a failed decode is never a match; no decode is labelled', () => {
  assert.equal(s('upca', '012345678905', '012345678905', 'decode-failed'), 'cannot-compare');
  assert.equal(compareApproved('databarlimited', '(01)09520002000019', 'no-decode', '9520002000019').basis, 'encoded');
});
test('text codes compare exactly', () => {
  assert.equal(s('qrcode', 'https://x.example/a', 'https://x.example/a'), 'match');
  assert.equal(s('qrcode', 'https://x.example/a', 'https://x.example/A'), 'mismatch');
});

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `appr-${name}-`));
function job(dest: string, over: Partial<BatchJob> = {}): BatchJob {
  return {
    records: [], formats: [...BEM_FORMATS], formatConfig: defaultFormatConfigMap(), template: '{GTIN}',
    destination: dest, organize: [], conflictPolicy: 'revision', validate: true, verifyFiles: true, zip: false,
    summary: { csv: false, json: false }, overrides: {}, ...over,
  };
}
const run = (j: BatchJob, hooks: Partial<Parameters<typeof runJob>[1]> = {}) => runJob(j, { rawFn: rawFnNode, ...hooks });

const CSV = 'GTIN,Product,Variant,Approved number,Record source\n'
  + '012345678905,Item,Plain,012345678905,Master v3\n'
  + '012345678912,Item,Vanilla,012345678905,Master v3\n'
  + '012345678929,Item,Cocoa,,\n';

test('import reads the approved columns and counts blanks', () => {
  const r = rowsToRecords(parseCsv(CSV), 'upca');
  assert.equal(r.records[1].approved, '012345678905');
  assert.equal(r.records[1].variant, 'Vanilla');
  assert.equal(r.records[0].approvalSource, 'Master v3');
  assert.ok(r.warnings.some((w) => /^1 row\(s\) have no approved number/.test(w)));
});
for (const validateOn of [true, false]) {
  test(`a mismatched row is never written (validate=${validateOn})`, async () => {
    const d = tmp('appr');
    const j = job(d, { records: rowsToRecords(parseCsv(CSV), 'upca').records, formats: ['svg'],
      template: '{GTIN}', validate: validateOn, summary: { csv: true, json: true } });
    const r = await run(j);
    assert.deepEqual(r.files.map((f) => f.status).sort(), ['invalid', 'written', 'written']);
    assert.equal(fs.existsSync(path.join(d, '012345678912.svg')), false);
    assert.match(r.files.find((f) => f.recordIndex === 1)!.error!, /approved number/i);
    const [head, ...rows] = summaryCsv(j, r).trim().split('\r\n');
    assert.ok(head.endsWith(',gs1_elements,variant,approved_number,approval_source,approval_check'));
    const byRecord = (n: number) => rows.find((x) => x.startsWith(`${n},`))!;
    assert.ok(byRecord(1).endsWith(',Plain,012345678905,Master v3,match (decoded)'));
    assert.ok(byRecord(2).endsWith(',Vanilla,012345678905,Master v3,mismatch'));
    assert.ok(byRecord(3).endsWith(',Cocoa,,,not checked'));
  });
}

const imp = (csv: string, sym: SymbologyId = 'upca') => rowsToRecords(parseCsv(csv), sym);
test('an unread approved column is reported; common spellings are read', () => {
  const r = imp('GTIN,Approved number (master)\n012345678912,012345678905\n');
  assert.equal(r.records[0].approved, undefined);
  assert.ok(r.warnings.some((w) => /was not recognised.*NOT checked/.test(w)));
  assert.equal(imp('GTIN,Approved GTIN-13\n012345678905,0012345678905\n').records[0].approved, '0012345678905');
  assert.ok(imp('GTIN,Approved UPC,Approved EAN\n012345678905,,0012345678905\n').warnings.some((w) => /"Approved EAN" was not recognised/.test(w)), 'a second approved column');
});
test('an approved number shortened by Excel is blocked, not repaired', async () => {
  const rows: SheetRows = [['GTIN', 'Approved number'], ['012345678905', '12345678905']];
  rows.numeric = new Set(['1:1']);
  const r = await run(job(tmp('xl'), { records: rowsToRecords(rows, 'upca').records, formats: ['svg'] }));
  assert.equal(r.files[0].status, 'invalid');
  assert.match(r.files[0].error!, /Excel.*leading zero/);
  const txt: SheetRows = [['Data', 'Approved number'], ['00123', '123']];
  txt.numeric = new Set(['1:1']);
  assert.ok(rowsToRecords(txt, 'code128').warnings.some((w) => /Format the column as Text in Excel/.test(w)));
});
test('invalid barcode data reports only its own error', () => {
  const p = planJob(job(tmp('bad'), { records: imp('GTIN,Approved number\n012345678901,012345678905\n').records }));
  assert.equal(p.recordIssues[0].errors.length, 1);
  assert.match(p.recordIssues[0].errors[0], /check digit/i);
});
test('an unsupported type exports with a warning', async () => {
  const r = imp('Data,Approved number\nABC,XYZ\n', 'code39');
  assert.ok(r.warnings.some((w) => /was not compared/.test(w)));
  const j = job(tmp('c39'), { records: r.records, formats: ['svg'] });
  const out = await run(j);
  assert.equal(out.files[0].status, 'written');
});
test('a failed or skipped file never says match', async () => {
  const d = tmp('files');
  const recs = imp('GTIN,Approved number\n012345678905,012345678905\n').records;
  const j = job(d, { records: recs, formats: ['svg', 'png'], conflictPolicy: 'skip' });
  const r = await run(j, { afterTempWrite: (p, f) => { if (f.format === 'png') fs.writeFileSync(p, 'broken'); } });
  const js = summaryJson(j, r) as { files: Array<{ format: string; approvalCheck: string }> };
  assert.deepEqual(Object.fromEntries(js.files.map((f) => [f.format, f.approvalCheck])), { svg: 'match (decoded)', png: 'cannot compare' });
  const again = await run({ ...j, formats: ['svg'] });
  assert.equal(again.files[0].status, 'skipped');
  assert.equal(approvalLabel(j, again.files[0]), 'cannot compare');
  const off = { ...j, formats: ['svg'] as BemFormat[], destination: tmp('off'), verifyFiles: false };
  assert.equal(approvalLabel(off, (await run(off)).files[0]), 'match (not decoded)');
});
test('one approved number for two variants is a warning, not a block', async () => {
  const r = imp('GTIN,Product,Variant,Approved number\n012345678905,Item,Plain,012345678905\n012345678905,Item,Cocoa,0012345678905\n');
  assert.ok(r.warnings.some((w) => /^Approved number 012345678905 is used for 2 different/.test(w)));
  assert.equal(planJob(job(tmp('reuse'), { records: r.records })).recordIssues.filter((x) => x.errors.length).length, 0);
});

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/renderer/i18n/en.json'), 'utf8'));
const ar = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/renderer/i18n/ar.json'), 'utf8'));
const tr = (k: string) => { assert.ok(en[k], `missing ${k}`); return en[k] as string; };

test('the section shows the result and escapes user text', () => {
  const r = compareApproved('upca', '012345678912', 'decoded-ok', '012345678905');
  const html = approvalSectionHtml({ product: '<b>Item</b>', approved: '012345678905', source: 'Master v3' }, r, tr);
  assert.ok(html.includes('Does not match'));
  assert.ok(html.includes('&lt;b&gt;Item') && !html.includes('<b>Item'));
  assert.ok(html.includes('00012345678905') && html.includes('00012345678912'));
});
test('an empty approved number is shown as not checked', () => {
  const html = approvalSectionHtml({ product: '', approved: '', source: '' },
    compareApproved('upca', '012345678905', 'decoded-ok', ''), tr);
  assert.ok(html.includes('Not checked') && !html.includes('class="ok"'));
});
test('the sign-off is blank and every key exists in Arabic', () => {
  const html = signOffHtml(tr);
  for (const k of ['report.appr.finalScan', 'report.appr.decision', 'report.appr.reviewer', 'report.appr.date', 'report.appr.signature']) assert.ok(html.includes(en[k]));
  for (const k of Object.keys(en).filter((x) => x.startsWith('report.appr.'))) assert.ok(ar[k], `Arabic missing ${k}`);
});

test('review 2: barcode headings such as UPC-A and GTIN-12 are read, so a mismatch is caught', () => {
  for (const h of ['UPC-A', 'GTIN-12', 'GTIN-14']) {
    const r = imp(`${h}\tApproved ${h}\n012345678912\t012345678905\n`);
    assert.equal(r.headerDetected, true, h);
    assert.equal(r.records[0].approved, '012345678905', h);
  }
  assert.equal(imp('GTIN-14,UPC\n10012345678902,012345678905\n').records[0].data, '012345678905', 'known names still win');
  const noHead = imp('012345678905,Item,S1,UPC-A\n');
  assert.equal(noHead.headerDetected, false);
  assert.equal(noHead.records.length, 1, 'a data row is not taken for a header');
  assert.ok(imp('My code\tApproved number\n012345678912\t012345678905\n').warnings.some((w) => /NOT checked/.test(w)));
});
test('review 3 and 4: unused approved or master headings warn; carton numbers never block', () => {
  for (const h of ['Approved', 'Approved #', 'Master code', 'Master GTIN', 'Reference GTIN', 'Correct UPC', 'الباركود المعتمد']) {
    const r = imp(`GTIN,${h}\n9520002000019,19520002000016\n`, 'ean13');
    assert.ok(r.warnings.some((w) => /was not recognised.*NOT checked/.test(w)), h);
    assert.equal(r.records[0].approved, undefined, h);
  }
  for (const h of ['Approved by', 'Approval date', 'Master carton GTIN']) assert.deepEqual(imp(`GTIN,${h}\n9520002000019,x\n`, 'ean13').warnings, [], h);
  assert.equal(imp('GTIN,الرقم المعتمد\n9520002000019,9520002000019\n', 'ean13').records[0].approved, '9520002000019');
  assert.ok(imp('GTIN,Master record\n012345678912,012345678905\n').warnings.some((w) => /NOT checked/.test(w)), 'numbers in the source column');
});
test('review 5: the reuse warning names the approved number, not a row', () => {
  const w = imp('GTIN,Product,Approved number\n012345678905,A,012345678905\n012345678905,B,012345678905\n').warnings.join(' ');
  assert.match(w, /Approved number 012345678905 is used for 2 different products or variants/);
});
test('review 11 and 12: unsupported types and rows without data are named', async () => {
  const j = job(tmp('c39b'), { records: imp('Data,Approved number\nABC,XYZ\n', 'code39').records, formats: ['svg'] });
  assert.equal(approvalLabel(j, (await run(j)).files[0]), 'not compared (type not supported)');
  assert.ok(imp('GTIN,Approved number\n,012345678905\n012345678905,012345678905\n').warnings.some((w) => /1 row\(s\) with an approved number have no barcode number/.test(w)));
});
