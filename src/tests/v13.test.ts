/**
 * v1.3 — Batch Export Manager acceptance tests (spec §8) and unit tests.
 * Every exported file is read back from disk and decoded (integrity engine).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { rawFnNode } from '../main/bwip-raw';
import { runJob, planJob, sweepTemps, TEMP_SUFFIX, effectiveTemplate, integrityLabel, summaryCsv, PATH_HEADROOM } from '../shared/batch/engine';
import { renderName, sanitizeSegment, nextRevision, validateBaseName, symbolLabel } from '../shared/batch/naming';
import { BEM_FORMATS, BUILTIN_PRESETS, defaultFormatConfigMap, folderSegments, normaliseFormatConfig } from '../shared/batch/defaults';
import { SettingsStore, checkFolder, normalisePreset, createSubfolder } from '../shared/batch/settings-store';
import { parseCsv, rowsToRecords, excelCellToText, resolveSymbology, numericCellProblem } from '../shared/batch/records';
import { readXlsx } from '../shared/batch/xlsx';
import { readZip, writeZip } from '../shared/batch/zip';
import { checkExportedFile } from '../shared/batch/integrity';
import { decodePng, decodeBmp, decodeTiff } from '../shared/batch/readback';
import { computeGeometry } from '../shared/geometry';
import { validate } from '../shared/validators';
import { defaultOptionsFor } from '../shared/symbologies';
import { runExportWithGeometry, runExport } from '../shared/export/exporter';
import type { BatchJob, BatchRecord, BemFormat } from '../shared/batch/types';
import type { SymbologyId } from '../shared/types';

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `bem-${name}-`));
const BASE = '9520002000019_Demo_Item_100g';
const SEVEN: BemFormat[] = ['ai', 'svg', 'pdf', 'eps', 'png', 'jpeg', 'tiff'];

function job(dest: string, over: Partial<BatchJob> = {}): BatchJob {
  return {
    records: [{ data: '9520002000019', symbology: 'ean13', product: 'Demo Item 100g', sku: 'DI-100', selected: true }],
    formats: [...BEM_FORMATS],
    formatConfig: defaultFormatConfigMap(),
    template: BASE,
    destination: dest,
    organize: [],
    conflictPolicy: 'revision',
    validate: true,
    verifyFiles: true,
    zip: false,
    summary: { csv: false, json: false },
    overrides: {},
    ...over,
  };
}
const run = (j: BatchJob, hooks: Partial<Parameters<typeof runJob>[1]> = {}) => runJob(j, { rawFn: rawFnNode, ...hooks });
const listFiles = (d: string): string[] => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(d, path.join(e.parentPath ?? (e as unknown as { path: string }).path, e.name))).sort();

function ean13(prefix12: string): string {
  const s = prefix12.split('').reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
  return prefix12 + ((10 - (s % 10)) % 10);
}

/* ------------------------------------------------------------------ */
/* §8 acceptance tests                                                 */
/* ------------------------------------------------------------------ */

test('§8 single barcode, multiple formats: all 9 formats generated and verified', async () => {
  const d = tmp('single');
  const r = await run(job(d));
  assert.equal(r.ok, true, JSON.stringify(r.files.filter((f) => f.status !== 'written')));
  assert.equal(r.files.length, 9);
  for (const f of r.files) {
    assert.equal(f.status, 'written');
    assert.ok(f.integrity?.ok, `${f.format}: ${JSON.stringify(f.integrity?.checks)}`);
    assert.equal(f.integrity?.decoded, '9520002000019', `${f.format} decoded from the file`);
  }
});

test('§8 unified filename: every format shares the same base filename', async () => {
  const d = tmp('unified');
  await run(job(d));
  assert.deepEqual(listFiles(d), ['ai', 'bmp', 'dxf', 'eps', 'jpg', 'pdf', 'png', 'svg', 'tiff'].map((e) => `${BASE}.${e}`).sort());
});

test('§8 default folder persistence: destination survives an application restart', () => {
  const ud = tmp('userdata');
  const docs = tmp('docs');
  const s1 = new SettingsStore(ud, docs);
  const chosen = path.join(docs, 'Barcode Library');
  s1.update({ defaultDestination: chosen, formats: ['svg', 'pdf'], template: '{GTIN}_{PRODUCT}_{SYMBOL}_{REV}', organize: ['symbology', 'record'], conflictPolicy: 'skip' });
  s1.noteUsed(path.join(docs, 'Other'), false);
  // "Restart": a brand-new store instance reading the same userData folder.
  const s2 = new SettingsStore(ud, docs).load();
  assert.equal(s2.defaultDestination, chosen);
  assert.deepEqual(s2.formats, ['svg', 'pdf']);
  assert.equal(s2.template, '{GTIN}_{PRODUCT}_{SYMBOL}_{REV}');
  assert.deepEqual(s2.organize, ['symbology', 'record']);
  assert.equal(s2.conflictPolicy, 'skip');
  assert.equal(s2.lastUsed, path.join(docs, 'Other'));
  assert.equal(s2.recentFolders[0], path.join(docs, 'Other'));
  // Restore the original default.
  const s3 = new SettingsStore(ud, docs).restoreDefault();
  assert.equal(s3.defaultDestination, path.join(docs, 'Barcode Library'));
});

test('§8 destination override: files go to the newly selected location only', async () => {
  const a = tmp('destA'), b = tmp('destB');
  await run(job(a, { formats: ['svg'] }));
  await run(job(b, { formats: ['png'] }));
  assert.deepEqual(listFiles(a), [`${BASE}.svg`]);
  assert.deepEqual(listFiles(b), [`${BASE}.png`]);
});

test('§8 duplicate filename: revision / rename / skip / overwrite / ask rules, never silent overwrite', async () => {
  const d = tmp('dups');
  const one = (policy: BatchJob['conflictPolicy'], extra: Partial<BatchJob> = {}) => run(job(d, { formats: ['svg'], conflictPolicy: policy, ...extra }));
  await one('revision');
  const original = fs.readFileSync(path.join(d, `${BASE}.svg`));
  let r = await one('revision');
  assert.equal(r.files[0].action, 'revision');
  assert.equal(path.basename(r.files[0].path!), `${BASE}_Rev01.svg`);
  r = await one('revision');
  assert.equal(path.basename(r.files[0].path!), `${BASE}_Rev02.svg`);
  r = await one('rename');
  assert.equal(path.basename(r.files[0].path!), `${BASE} (2).svg`);
  r = await one('skip');
  assert.equal(r.files[0].status, 'skipped');
  r = await one('ask'); // no decision given → kept, never overwritten
  assert.equal(r.files[0].status, 'skipped');
  assert.deepEqual(fs.readFileSync(path.join(d, `${BASE}.svg`)), original, 'existing file untouched');
  // Explicit decision for this file (the UI's "apply to all" fills every key).
  const key = path.join(d, `${BASE}.svg`).toLowerCase();
  r = await one('ask', { decisions: { [key]: 'revision' } });
  assert.equal(path.basename(r.files[0].path!), `${BASE}_Rev03.svg`);
  // Overwrite only when explicitly chosen.
  r = await one('overwrite', { formatConfig: { ...defaultFormatConfigMap(), svg: { ...normaliseFormatConfig('svg', {}), rotation: 90 } } });
  assert.equal(r.files[0].action, 'overwrite');
  assert.notDeepEqual(fs.readFileSync(path.join(d, `${BASE}.svg`)), original);
  assert.deepEqual(listFiles(d), [`${BASE} (2).svg`, `${BASE}.svg`, `${BASE}_Rev01.svg`, `${BASE}_Rev02.svg`, `${BASE}_Rev03.svg`]);
});

test('§8 invalid folder: clear message, nothing written, recovery possible', async () => {
  const blocker = path.join(tmp('blocker'), 'a-file.txt');
  fs.writeFileSync(blocker, 'x'); // a folder cannot be created underneath a file
  const bad = process.platform === 'win32' ? 'Q:\\no-such-drive\\x' : path.join(blocker, 'sub');
  const c = checkFolder(bad);
  assert.equal(c.ok, false);
  assert.match(c.message, /not available|cannot be created|no write permission|is a file/i);
  assert.equal(checkFolder('relative\\path').ok, false);
  const r = await run(job(bad));
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /not writable|absolute/i);
  assert.equal(r.files.length, 0);
  // Recovery: the same job to a valid folder succeeds.
  const good = tmp('recover');
  assert.equal((await run(job(good, { formats: ['pdf'] }))).ok, true);
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const ro = tmp('ro'); fs.chmodSync(ro, 0o555);
    assert.equal(checkFolder(ro).writable, false);
  }
});

test('§8 batch barcode export: 100 records × 7 formats = 700 verified files', async () => {
  const d = tmp('batch700');
  const records: BatchRecord[] = Array.from({ length: 100 }, (_, i) => ({
    data: ean13(`952000200${String(i).padStart(3, '0')}`), symbology: 'ean13' as SymbologyId, product: `Demo Item ${i + 1}`, sku: `DI-${i + 1}`, selected: true,
  }));
  const t0 = Date.now();
  let progressEvents = 0;
  const r = await run(job(d, { records, formats: SEVEN, template: '{GTIN}_{PRODUCT}', organize: ['symbology', 'record'], summary: { csv: true, json: true }, zip: true }), { onProgress: () => { progressEvents++; } });
  const secs = (Date.now() - t0) / 1000;
  const written = r.files.filter((f) => f.status === 'written');
  assert.equal(written.length, 700, JSON.stringify(r.files.filter((f) => f.status !== 'written').slice(0, 3)));
  assert.ok(written.every((f) => f.integrity?.ok && f.integrity.decoded === r.records[f.recordIndex].data));
  assert.ok(progressEvents >= 700);
  // Folder organisation: EAN-13\<record>\<record>.<ext>
  const first = `${records[0].data}_Demo_Item_1`;
  assert.ok(fs.existsSync(path.join(d, 'EAN-13', first, `${first}.ai`)));
  assert.equal(listFiles(path.join(d, 'EAN-13')).length, 700);
  // Summary + ZIP.
  assert.equal(r.summaryPaths.length, 2);
  const csv = fs.readFileSync(r.summaryPaths.find((p) => p.endsWith('.csv'))!, 'utf8');
  assert.equal(csv.trim().split(/\r?\n/).length, 701);
  const json = JSON.parse(fs.readFileSync(r.summaryPaths.find((p) => p.endsWith('.json'))!, 'utf8'));
  assert.equal(json.totals.written, 700);
  const zip = readZip(fs.readFileSync(r.zipPath!));
  assert.equal(zip.size, 702); // 700 barcodes + 2 summaries, CRC-checked
  try { assert.match(execFileSync('unzip', ['-t', r.zipPath!], { encoding: 'utf8', maxBuffer: 1 << 24 }), /No errors detected/); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
  console.log(`# 700 files exported + read back + decoded in ${secs.toFixed(1)} s`);
});

test('§8 export interruption: no partial or corrupted file is left under the final name', async () => {
  const d = tmp('interrupt');
  // 1) Crash between temp write and rename.
  const r1 = await run(job(d, { formats: ['png', 'pdf'] }), { afterTempWrite: (_t, f) => { if (f.format === 'pdf') throw new Error('simulated power loss'); } });
  assert.equal(r1.files.find((f) => f.format === 'pdf')!.status, 'failed');
  assert.ok(!fs.existsSync(path.join(d, `${BASE}.pdf`)), 'no final PDF');
  assert.ok(fs.existsSync(path.join(d, `${BASE}.png`)), 'other formats unaffected');
  assert.equal(listFiles(d).filter((f) => f.endsWith(TEMP_SUFFIX)).length, 0, 'temporary removed');
  // 2) Corruption detected by read-back: file is not saved.
  const r2 = await run(job(d, { formats: ['svg'], conflictPolicy: 'overwrite' }), { afterTempWrite: (t) => { fs.truncateSync(t, 100); } });
  assert.equal(r2.files[0].status, 'failed');
  assert.match(r2.files[0].error ?? '', /Read-back size|Integrity/);
  assert.ok(!fs.existsSync(path.join(d, `${BASE}.svg`)));
  // 3) Cancellation: stops after the current file, the rest are marked cancelled.
  let n = 0;
  const r3 = await run(job(tmp('cancel'), { formats: SEVEN }), { isCancelled: () => n >= 2, onProgress: (p) => { if (p.file) n++; } });
  assert.equal(r3.cancelled, true);
  assert.equal(r3.files.filter((f) => f.status === 'written').length, 2);
  assert.equal(r3.files.filter((f) => f.status === 'cancelled').length, 5);
  // 4) Stale temporaries from a killed process are swept.
  const stale = path.join(d, `.bsdeadbeef${TEMP_SUFFIX}`);
  const live = path.join(d, `.bscafef00d${TEMP_SUFFIX}`);
  fs.writeFileSync(stale, 'partial'); fs.writeFileSync(live, 'another PC is writing this');
  const old = new Date(Date.now() - 2 * 3600 * 1000); fs.utimesSync(stale, old, old);
  assert.equal(sweepTemps([d]), 1, 'only the stale temporary is removed');
  assert.ok(fs.existsSync(live), 'a recent temporary (possibly another PC on a shared folder) is left alone');
});

test('§8 barcode integrity: encoded data identical across all formats, orientations and colour modes', async () => {
  const cases: Array<[SymbologyId, string]> = [['ean13', '9520002000019'], ['gs1-128', '(01)09520002000019(10)LOT42'], ['itf14', '19520002000016'], ['qrcode', 'https://example.com/9520002000019'], ['gs1datamatrix', '(01)09520002000019(17)271231'], ['code128', 'DI-100']];
  for (const [sym, data] of cases) {
    for (const rot of [0, 90, 180, 270] as const) {
      const fc = defaultFormatConfigMap();
      for (const f of BEM_FORMATS) fc[f] = normaliseFormatConfig(f, { rotation: rot, colorMode: rot === 90 ? 'grayscale' : rot === 180 ? 'monochrome' : 'rgb', outlineText: rot === 270, boundary: rot === 270 ? 'canvas' : 'barcode', canvasMarginMm: 3, dpi: 300 });
      const r = await run(job(tmp('integ'), { records: [{ data, symbology: sym, selected: true }], formatConfig: fc, template: `${sym}_${rot}` }));
      for (const f of r.files) {
        assert.equal(f.status, 'written', `${sym} ${rot} ${f.format}: ${f.error}`);
        assert.ok(f.integrity?.ok, `${sym} ${rot} ${f.format}: ${JSON.stringify(f.integrity?.checks.filter((c) => !c.ok))}`);
      }
    }
  }
});

test('§8 Adobe Illustrator: .ai is a genuine PDF-based Illustrator file (not a renamed extension)', async () => {
  const d = tmp('ai');
  const r = await run(job(d, { formats: ['ai', 'pdf'] }));
  const ai = fs.readFileSync(r.files.find((f) => f.format === 'ai')!.path!);
  const pdf = fs.readFileSync(r.files.find((f) => f.format === 'pdf')!.path!);
  assert.equal(ai.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(ai.subarray(0, 600).toString('latin1').includes('%AI5_FileFormat'));
  assert.notDeepEqual(ai, pdf, 'the .ai is not a copy of the .pdf');
  const doc = await PDFDocument.load(ai);
  assert.equal(doc.getPageCount(), 1);
  assert.match(doc.getCreator() ?? '', /Illustrator-compatible/);
  try { // Independent parser when available (poppler).
    const info = execFileSync('pdfinfo', [r.files.find((f) => f.format === 'ai')!.path!], { encoding: 'utf8' });
    assert.match(info, /Pages:\s+1/);
  } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
});

/* ------------------------------------------------------------------ */
/* Naming, folders, records, presets                                   */
/* ------------------------------------------------------------------ */

const at = new Date(2026, 10, 29, 9, 5, 7);
const rec: BatchRecord = { data: '9520002000019', symbology: 'ean13', product: 'Demo Item 100g', sku: 'DI-100', rev: '1' };

test('naming: placeholders, collapse of empty values, Windows-safe sanitising', () => {
  assert.equal(renderName('{GTIN}_{PRODUCT}_{SYMBOL}_{REV}', { record: rec, seq: 1, total: 1, at }).name, '9520002000019_Demo_Item_100g_EAN-13_Rev01');
  assert.equal(renderName('{SKU}-{DATE}-{TIME}-{SEQ}', { record: rec, seq: 7, total: 100, at }).name, 'DI-100-20261129-090507-007');
  assert.equal(renderName('{GTIN}_{SKU}_{PRODUCT}', { record: { ...rec, sku: '' }, seq: 1, total: 1, at }).name, '9520002000019_Demo_Item_100g');
  assert.ok(renderName('{GTIN}_{FOO}', { record: rec, seq: 1, total: 1, at }).errors[0].includes('{FOO}'));
  assert.equal(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j. ').name, 'a_b_c_d_e_f_g_h_i_j');
  assert.equal(sanitizeSegment('CON').name, '_CON');
  assert.equal(sanitizeSegment('x'.repeat(300)).name.length, 150);
  assert.equal(validateBaseName('bad|name').ok, true);
  assert.ok(validateBaseName('bad|name').messages[0].includes('|'));
  assert.equal(nextRevision('A', (b) => ['A_Rev01'].includes(b)), 'A_Rev02');
  assert.equal(symbolLabel('qrcode'), 'QR-Code');
  assert.equal(effectiveTemplate('Batch', 3).template, 'Batch_{SEQ}');
});

test('naming: duplicate names inside one batch are detected and made unique', () => {
  const d = tmp('dupname');
  const p = planJob(job(d, { records: [rec, { ...rec }], template: '{GTIN}', formats: ['svg'] }));
  assert.equal(p.files.length, 2);
  assert.equal(new Set(p.files.map((f) => f.path.toLowerCase())).size, 2);
  assert.ok(p.files[1].dupInBatch);
  assert.ok(p.nameIssues.some((m) => m.includes('same file name')));
});

test('folders: symbology / product / GTIN / SKU / date / format / project rules', () => {
  const segs = folderSegments(['project', 'symbology', 'product', 'gtin', 'sku', 'date', 'format', 'record'], { record: rec, format: 'svg', baseName: 'B', at, projectName: 'Item Range' });
  assert.deepEqual(segs, ['Item Range', 'EAN-13', 'Demo Item 100g', '9520002000019', 'DI-100', '2026-11-29', 'SVG', 'B']);
  assert.deepEqual(folderSegments(['sku'], { record: { ...rec, sku: '' }, format: 'png', baseName: 'B', at }), ['No-SKU']);
});

test('records: CSV (quotes, semicolons, header mapping) and Excel .xlsx import', () => {
  const csv = parseCsv('\uFEFFGTIN;Product Name;SKU;Type\n9520002000019;"Demo ""Item"" 100g";DI-100;EAN-13\n\n(01)09520002000019(10)L1;Case;DI-C;GS1-128\n');
  const r = rowsToRecords(csv, 'code128');
  assert.equal(r.headerDetected, true);
  assert.equal(r.records.length, 2);
  assert.equal(r.records[0].product, 'Demo "Item" 100g');
  assert.equal(r.records[1].symbology, 'gs1-128');
  const x = rowsToRecords(readXlsx(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'tests', 'fixtures', 'records.xlsx'))), 'ean13');
  assert.equal(x.records.length, 5);
  assert.equal(x.records[0].data, '9520002000019', 'numeric Excel GTIN restored to digits');
  assert.equal(x.records[0].rev, '01');
  assert.equal(x.records[2].symbology, 'gs1-128');
  assert.equal(x.records[3].symbology, 'qrcode');
  assert.equal(excelCellToText('9.520002000019E+12'), '9520002000019');
  assert.equal(resolveSymbology('ITF-14', 'ean13'), 'itf14');
  assert.throws(() => readXlsx(Buffer.from('d0cf11e0a1b11ae1', 'hex')), /legacy \.xls/);
});

test('records: invalid records are reported and never exported; valid ones are', async () => {
  const d = tmp('invalid');
  const x = rowsToRecords(readXlsx(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'tests', 'fixtures', 'records.xlsx'))), 'ean13');
  const r = await run(job(d, { records: x.records, formats: ['svg', 'png'], template: '{SKU}' }));
  assert.equal(r.files.filter((f) => f.status === 'written').length, 8);
  assert.equal(r.files.filter((f) => f.status === 'invalid').length, 2);
  const bad = r.records.find((q) => !q.ok)!;
  assert.equal(bad.data, '12345');
  assert.ok(!fs.existsSync(path.join(d, 'BAD-1.svg')));
});

test('retry: only the failed files are exported again', async () => {
  const d = tmp('retry');
  const j = job(d, { formats: ['svg', 'pdf', 'png'], at: new Date().toISOString() });
  const r1 = await run(j, { afterTempWrite: (_t, f) => { if (f.format !== 'svg') throw new Error('disk full'); } });
  const failed = r1.files.filter((f) => f.status === 'failed').map((f) => f.key);
  assert.equal(failed.length, 2);
  const r2 = await run({ ...j, only: failed });
  assert.equal(r2.files.length, 2);
  assert.ok(r2.files.every((f) => f.status === 'written'));
  assert.deepEqual(listFiles(d), [`${BASE}.pdf`, `${BASE}.png`, `${BASE}.svg`]);
});

test('presets: six built-in profiles; custom presets survive normalisation and import', () => {
  assert.deepEqual(BUILTIN_PRESETS.map((p) => p.name), ['Packaging Artwork and Prepress', 'Commercial Printing', 'GS1 Barcode Library', 'Digital and Web Graphics', 'High-Resolution Raster', 'Custom User Preset']);
  const p = normalisePreset({ name: 'Mine', formats: ['svg', 'bogus', 'png'], formatConfig: { png: { dpi: 99999, background: 'transparent' }, jpeg: { background: 'transparent' } }, conflictPolicy: 'nope' })!;
  assert.deepEqual(p.formats, ['svg', 'png']);
  assert.equal(p.formatConfig.png.dpi, 4800);
  assert.equal(p.formatConfig.jpeg.background, 'white', 'JPEG cannot be transparent');
  assert.equal(p.conflictPolicy, 'revision');
  assert.equal(normalisePreset({ formats: [] }), null);
});

test('settings: corrupt settings file is set aside and defaults are used', () => {
  const ud = tmp('corrupt');
  fs.writeFileSync(path.join(ud, 'batch-export-settings.json'), '{ not json');
  const s = new SettingsStore(ud, '/docs').load();
  assert.equal(s.template, '{GTIN}_{PRODUCT}');
  assert.ok(fs.readdirSync(ud).some((f) => f.includes('.corrupt-')));
  const sub = createSubfolder(ud, 'New: Folder?');
  assert.equal(path.basename(sub), 'New_ Folder_');
});

/* ------------------------------------------------------------------ */
/* Exporter extensions + integrity engine                              */
/* ------------------------------------------------------------------ */

function geom(sym: SymbologyId, data: string) {
  const o = defaultOptionsFor(sym);
  const v = validate(sym, data, o);
  return computeGeometry({ symbology: sym, encodedData: v.encodedData, options: { ...o, addon: v.addon ?? '' }, gs1Elements: v.gs1Elements, rawFn: rawFnNode });
}

test('BMP writer: 24-bit BI_RGB, bottom-up, DPI tag, decodes', async () => {
  const g = geom('ean13', '9520002000019');
  const s = { format: 'bmp' as const, fileName: 'x', directory: '', dpi: 600 };
  const out = await runExportWithGeometry(g, s);
  const b = Buffer.from(out.bytes);
  assert.equal(b.toString('ascii', 0, 2), 'BM');
  assert.equal(b.readUInt16LE(28), 24);
  const pic = decodeBmp(b);
  assert.equal(pic.dpi, 600);
  assert.equal(pic.width, out.result.pixelWidth);
  assert.ok((await checkExportedFile(out.bytes, g, s, out.result)).ok);
});

test('TIFF: StripByteCounts hold strip lengths (v1.2 header bug fixed); grey + uncompressed variants', async () => {
  const g = geom('ean13', '9520002000019');
  for (const [colorMode, tiffCompression] of [['rgb', 'packbits'], ['grayscale', 'none'], ['monochrome', 'packbits']] as const) {
    const s = { format: 'tiff' as const, fileName: 'x', directory: '', dpi: 300, colorMode, tiffCompression };
    const out = await runExportWithGeometry(g, s);
    const pic = decodeTiff(Buffer.from(out.bytes));
    assert.equal(pic.width, out.result.pixelWidth);
    assert.ok((await checkExportedFile(out.bytes, g, s, out.result)).ok, `${colorMode}/${tiffCompression}`);
  }
  try { // ImageMagick as an independent reader when available.
    const d = tmp('tiff');
    const p = path.join(d, 'x.tiff');
    fs.writeFileSync(p, (await runExportWithGeometry(g, { format: 'tiff', fileName: 'x', directory: d, dpi: 300 })).bytes);
    const id = execFileSync('identify', ['-format', '%w %h %x', p], { encoding: 'utf8' });
    assert.match(id, /^\d+ \d+ 300/);
  } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
});

test('PNG grey output is real greyscale (colour type 0) and keeps DPI', async () => {
  const g = geom('qrcode', 'HELLO');
  const out = await runExportWithGeometry(g, { format: 'png', fileName: 'x', directory: '', dpi: 300, colorMode: 'grayscale' });
  const b = Buffer.from(out.bytes);
  assert.equal(b[25], 0);
  assert.equal(decodePng(b).dpi, 300);
});

test('integrity engine detects tampered files (bar removed / truncated / resized)', async () => {
  const g = geom('ean13', '9520002000019');
  const s = { format: 'svg' as const, fileName: 'x', directory: '' };
  const out = await runExportWithGeometry(g, s);
  const svg = Buffer.from(out.bytes).toString('utf8');
  const tampered = svg.replace(/(id="bars"[^>]*>)|(<path d=")M[^Z]+Z/, (m, a, b) => (b ? b : m));
  assert.equal((await checkExportedFile(Buffer.from(tampered), g, s, out.result)).ok, false, 'missing bar detected');
  const resized = svg.replace(/width="([\d.]+)mm"/, (_m, w) => `width="${(Number(w) * 1.1).toFixed(3)}mm"`);
  assert.equal((await checkExportedFile(Buffer.from(resized), g, s, out.result)).ok, false, 'non-uniform scaling detected');
  const png = await runExportWithGeometry(g, { format: 'png', fileName: 'x', directory: '', dpi: 300 });
  const bad = await checkExportedFile(png.bytes.subarray(0, png.bytes.length - 40), g, { format: 'png', fileName: 'x', directory: '', dpi: 300 }, png.result);
  assert.equal(bad.ok, false);
});

test('outlined text: vector files contain glyph paths and no font-dependent text', async () => {
  const g = geom('ean13', '9520002000019');
  const svg = Buffer.from((await runExportWithGeometry(g, { format: 'svg', fileName: 'x', directory: '', outlineText: true })).bytes).toString();
  assert.ok(svg.includes('id="hri-outlined"') && !svg.includes('<text'));
  const eps = Buffer.from((await runExportWithGeometry(g, { format: 'eps', fileName: 'x', directory: '', outlineText: true })).bytes).toString();
  assert.ok(eps.includes('curveto') && !eps.includes(' show'));
  const pdf = await runExportWithGeometry(g, { format: 'pdf', fileName: 'x', directory: '', outlineText: true });
  assert.ok(!Buffer.from(pdf.bytes).toString('latin1').includes('/Helvetica'));
});

test('ZIP writer round-trips and passes an external unzip test', () => {
  const z = writeZip([{ name: 'EAN-13/a.svg', data: Buffer.from('<svg/>') }, { name: 'b.bin', data: Buffer.alloc(5000, 7) }]);
  const m = readZip(z);
  assert.equal(m.get('EAN-13/a.svg')!.toString(), '<svg/>');
  assert.equal(m.get('b.bin')!.length, 5000);
  try {
    const d = tmp('zip'); const p = path.join(d, 'a.zip'); fs.writeFileSync(p, z);
    assert.match(execFileSync('unzip', ['-t', p], { encoding: 'utf8' }), /No errors detected/);
  } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
});

test('regression: single-file export API unchanged (v1.2 callers)', async () => {
  const o = defaultOptionsFor('ean13');
  const v = validate('ean13', '590123412345', o);
  const out = await runExport({ symbology: 'ean13', encodedData: v.encodedData, options: o, rawFn: rawFnNode, settings: { format: 'pdf', fileName: 'x', directory: '' }, verify: true });
  assert.equal(out.verification?.ok, true);
});

/* ------------------------------------------------------------------ */
/* Audit v1 corrections (K-Dense H1, H2, M1, M2, M5, L11, L12)          */
/* ------------------------------------------------------------------ */

test('H1: a file created during the export is never replaced (skip / ask) and gets a new name (revision / rename)', async () => {
  for (const policy of ['skip', 'ask', 'overwrite'] as const) {
    const d = tmp(`race-${policy}`);
    const final = path.join(d, `${BASE}.svg`);
    const r = await run(job(d, { formats: ['svg'], conflictPolicy: policy }), { afterTempWrite: () => { fs.writeFileSync(final, 'USER FILE'); } });
    assert.equal(r.files[0].status, 'skipped', policy);
    assert.equal(fs.readFileSync(final, 'utf8'), 'USER FILE', `${policy}: user's file byte-identical`);
    assert.equal(listFiles(d).length, 1);
  }
  for (const [policy, name] of [['revision', `${BASE}_Rev01.svg`], ['rename', `${BASE} (2).svg`]] as const) {
    const d = tmp(`race-${policy}`);
    const final = path.join(d, `${BASE}.svg`);
    const r = await run(job(d, { formats: ['svg'], conflictPolicy: policy }), { afterTempWrite: () => { fs.writeFileSync(final, 'USER FILE'); } });
    assert.equal(r.files[0].status, 'written');
    assert.equal(path.basename(r.files[0].path!), name);
    assert.equal(fs.readFileSync(final, 'utf8'), 'USER FILE');
  }
});

test('H1: two exports into the same folder at the same time keep both files', async () => {
  const d = tmp('concurrent');
  const [a, b] = await Promise.all([run(job(d, { formats: ['svg', 'png'] })), run(job(d, { formats: ['svg', 'png'] }))]);
  const paths = [...a.files, ...b.files].filter((f) => f.status === 'written').map((f) => f.path);
  assert.equal(paths.length, 4);
  assert.equal(new Set(paths).size, 4, 'four distinct files');
  assert.equal(listFiles(d).length, 4);
  const s = await Promise.all([run(job(tmp('c2'), { formats: ['svg'], conflictPolicy: 'skip' }))]);
  assert.equal(s[0].files[0].status, 'written');
});

test('H2: GTINs stored as Excel numbers that lost leading zeros or precision are flagged and never exported', async () => {
  const rows = readXlsx(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'tests', 'fixtures', 'numeric-gtins.xlsx')));
  const x = rowsToRecords(rows, 'ean13');
  assert.equal(x.records.length, 4);
  assert.match(x.records[0].importError ?? '', /12 digits|needs 12|leading zeros/);   // UPC-A 012345678905 → 12345678905
  assert.ok(x.records[1].importError, 'ITF-14 with lost leading zero');
  assert.ok(x.records[2].importError, 'SSCC beyond 15 digits');
  assert.equal(x.records[3].importError, undefined, 'a complete 13-digit EAN-13 number is accepted');
  assert.ok(x.warnings.some((w) => /Format the GTIN column as Text/.test(w)));
  const d = tmp('numeric');
  const r = await run(job(d, { records: x.records, formats: ['svg'], template: '{SKU}' }));
  assert.deepEqual(listFiles(d), ['E-1.svg'], 'only the faithful row is exported');
  assert.equal(r.files.filter((f) => f.status === 'invalid').length, 3);
  assert.equal(excelCellToText('6.2858430522E+12'), '6.2858430522E+12', 'never padded with zeros');
  assert.ok(numericCellProblem('6.2858430522E+12', 'ean13'));
});

test('M1: the summary says when a file was not checked or only structurally checked', async () => {
  const d = tmp('labels');
  const r = await run(job(d, { formats: ['svg'], verifyFiles: false }));
  assert.equal(integrityLabel(r.files[0]), 'not checked (verification off)');
  const r2 = await run(job(tmp('labels2'), { records: [{ data: '12345', symbology: 'postnet' as SymbologyId, selected: true }], formats: ['svg'] }));
  const f = r2.files[0];
  if (f.status === 'written') assert.equal(integrityLabel(f), 'pass (structural only, no decoder)');
  assert.match(summaryCsv(job(d), r), /not checked/);
});

test('M2: paths keep room for a revision suffix; names are cut at whole characters', () => {
  const d = tmp('long');
  const deep = path.join(d, 'x'.repeat(Math.max(1, 259 - d.length - 30)));
  const p = planJob(job(deep, { formats: ['svg'], template: 'y'.repeat(20) }));
  const longest = Math.max(...p.files.map((f) => f.path.length));
  assert.equal(p.nameIssues.some((m) => m.includes('Path too long')), longest + PATH_HEADROOM > 259);
  const emoji = '😀'.repeat(200);
  const cut = sanitizeSegment(emoji).name;
  assert.equal(Array.from(cut).length, 150);
  assert.ok(!/[\uD800-\uDBFF]$/.test(cut), 'no half surrogate pair');
});

test('M5 / L11 / L12: CSV formula injection, reserved names, empty template, open quote', () => {
  const r = { ok: true, cancelled: false, files: [{ key: '0:svg', recordIndex: 0, format: 'svg' as BemFormat, status: 'written' as const, path: 'x' }], records: [], summaryPaths: [], destination: '/d', startedAt: '', finishedAt: '' };
  const csv = summaryCsv(job('/d', { records: [{ data: '9520002000019', symbology: 'ean13', product: '=HYPERLINK("http://x")', selected: true }] }), r);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`), 'formula neutralised');
  assert.equal(sanitizeSegment('CONIN$').name, '_CONIN$');
  assert.equal(sanitizeSegment('con.txt').name, '_con.txt');
  assert.ok(planJob(job(tmp('empty'), { template: '   ' })).nameIssues.some((m) => /Enter a base filename/.test(m)));
  const rows = parseCsv('GTIN,Product\n9520002000019,"Demo\n9520002000026,Other\n');
  assert.ok(rowsToRecords(rows, 'ean13').warnings.some((w) => /quoted field/.test(w)));
});

test('v1.3.1: batch summary lists GS1 element strings; bad GS1 records are invalid before encoding', async () => {
  const r = { ok: true, cancelled: false, files: [{ key: '0:svg', recordIndex: 0, format: 'svg' as BemFormat, status: 'written' as const, path: 'x' }], records: [], summaryPaths: [], destination: '/d', startedAt: '', finishedAt: '' };
  const csv = summaryCsv(job('/d', { records: [{ data: '(01)09520002000019(10)LOT42', symbology: 'gs1-128', selected: true }] }), r);
  const [head, row] = csv.trim().split('\r\n');
  assert.ok(head.includes(',gs1_elements,'));
  assert.ok(row.includes(',(01)09520002000019(10)LOT42,'), row);
  const d = tmp('gs1bad');
  const res = await runJob(job(d, { formats: ['svg'], records: [{ data: '(01)09520002000011', symbology: 'gs1-128', selected: true }] }), { rawFn: rawFnNode });
  assert.equal(res.files[0].status, 'invalid');
  assert.match(res.files[0].error ?? '', /check digit should be 9/);
  assert.doesNotMatch(res.files[0].error ?? '', /bwipp\./);
});
