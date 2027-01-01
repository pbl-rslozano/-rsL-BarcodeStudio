/**
 * v1.3 — Batch Export Manager engine (main process; unit-tested in Node).
 *
 *   records × formats → plan (names, folders, conflicts) → export → atomic
 *   write → read-back integrity check → summary / ZIP.
 *
 * Safety rules:
 *  - Invalid data is never written (validated by the same engine as the editor).
 *  - Existing files are never overwritten silently: overwrite happens only for
 *    the 'overwrite' policy or an explicit per-file decision; 'ask' without a
 *    decision skips the file.
 *  - Every file is written to a hidden temporary file in the target folder,
 *    flushed, read back and verified, and only then renamed into place. A
 *    cancelled, crashed or failed export therefore never leaves a partial or
 *    corrupted file under the final name (temporaries are cleaned up).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { BarcodeOptions, ExportSettings } from '../types';
import { defaultOptionsFor, SYMBOLOGIES } from '../symbologies';
import { validate } from '../validators';
import { parseGs1Ais, cleanEncoderError } from '../gs1-ais';
import { computeGeometry, type RawFn } from '../geometry';
import { runExportWithGeometry } from '../export/exporter';
import { checkExportedFile } from './integrity';
import { renderName, nextCopyName, nextRevision, unknownPlaceholders, MAX_PATH } from './naming';
import { BEM_EXT, BEM_FORMATS, folderSegments, normaliseFormatConfig } from './defaults';
import { writeZip } from './zip';
import { MAX_RECORDS } from './records';
import { approvalProblem, compareApproved } from '../approval';
import { checkFolder } from './settings-store';
import type { BatchJob, BatchRecord, ConflictAction, FileResult, JobProgress, JobResult, PlanResult, PlannedFile, SymbolOverrides, BemFormat } from './types';

export const TEMP_SUFFIX = '.bsxpart';
export const MAX_FILES = 20000;
/** Characters kept free in every path for a later _RevNN / (NN) suffix. */
export const PATH_HEADROOM = 7;

function selectedRecords(job: BatchJob): Array<{ rec: BatchRecord; index: number }> {
  return job.records.map((rec, index) => ({ rec, index })).filter((r) => r.rec.selected !== false);
}

/** Effective template: a plain base name gets "_{SEQ}" when several records share it. */
export function effectiveTemplate(template: string, selectedCount: number): { template: string; note?: string } {
  const t = (template ?? '').trim();
  if (selectedCount > 1 && !/\{[^{}]+\}/.test(t)) {
    return { template: `${t}_{SEQ}`, note: `A plain base filename was given for ${selectedCount} records — "_{SEQ}" was appended so every record gets a unique name.` };
  }
  return { template: t };
}

/** Barcode options for one record: type defaults + batch overrides (+ add-on). */
export function optionsFor(rec: BatchRecord, ov: SymbolOverrides): BarcodeOptions {
  const o = defaultOptionsFor(rec.symbology);
  const sym = SYMBOLOGIES[rec.symbology];
  if (ov.showText !== undefined) o.showText = ov.showText && sym.supportsText;
  if (ov.moduleWidthMm && ov.moduleWidthMm > 0) o.moduleWidthMm = ov.moduleWidthMm;
  if (ov.magnificationPercent && ov.magnificationPercent > 0) {
    const nominal = ['ean13', 'ean8', 'upca', 'upce', 'isbn', 'issn'].includes(rec.symbology) ? 0.33 : o.moduleWidthMm;
    const k = ov.magnificationPercent / 100;
    o.heightMm = o.heightMm * ((nominal * k) / o.moduleWidthMm);
    o.textHeightMm = o.textHeightMm * ((nominal * k) / o.moduleWidthMm);
    o.moduleWidthMm = nominal * k;
  }
  if (ov.heightMm && ov.heightMm > 0) o.heightMm = ov.heightMm;
  // Quiet zones: never below the symbology minimum.
  if (ov.quietZoneModules !== undefined && ov.quietZoneModules >= sym.minQuietZoneModules) o.quietZoneModules = ov.quietZoneModules;
  if (ov.quietZoneRightModules !== undefined && ov.quietZoneRightModules >= (o.quietZoneRightModules ?? 0)) o.quietZoneRightModules = ov.quietZoneRightModules;
  if (ov.barWidthReductionMm !== undefined && ov.barWidthReductionMm >= 0) o.barWidthReductionMm = ov.barWidthReductionMm;
  if (ov.fgColor && /^#[0-9a-f]{6}$/i.test(ov.fgColor)) o.fgColor = ov.fgColor;
  if (ov.lightMarginIndicator !== undefined) o.lightMarginIndicator = ov.lightMarginIndicator;
  if (rec.addon) o.addon = rec.addon.replace(/\D+/g, '');
  return o;
}

export function hrtPrefix(rec: BatchRecord): string | undefined {
  if (rec.symbology === 'isbn') return `ISBN ${rec.data.trim()}`;
  if (rec.symbology === 'issn') {
    const raw = rec.data.trim().replace(/\s+/g, '');
    return `ISSN ${raw.includes('-') ? raw : raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw}`;
  }
  return undefined;
}

/** Builds the full file plan (also used by "Preview Files"). */
export function planJob(job: BatchJob, exists: (p: string) => boolean = fs.existsSync): PlanResult & { template: string; templateNote?: string } {
  const at = job.at ? new Date(job.at) : new Date();
  const sel = selectedRecords(job);
  const { template, note } = effectiveTemplate(job.template, sel.length);
  const formats = BEM_FORMATS.filter((f) => job.formats.includes(f));
  const nameIssues: string[] = [];
  if (!job.destination || !path.isAbsolute(job.destination)) nameIssues.push('Choose an absolute destination folder.');
  const unknown = unknownPlaceholders(template);
  if (unknown.length) nameIssues.push(`Unknown placeholder: ${unknown.join(', ')}`);
  if (formats.length === 0) nameIssues.push('Select at least one export format.');
  if (!(job.template ?? '').trim()) nameIssues.push('Enter a base filename or naming template.');
  if (sel.length === 0) nameIssues.push('Select at least one barcode record.');
  if (sel.length > MAX_RECORDS) nameIssues.push(`At most ${MAX_RECORDS} records per batch.`);
  if (sel.length * formats.length > MAX_FILES) nameIssues.push(`At most ${MAX_FILES} files per batch (requested ${sel.length * formats.length}).`);

  const only = job.only ? new Set(job.only) : null;
  const files: PlannedFile[] = [];
  const recordIssues: PlanResult['recordIssues'] = [];
  const taken = new Set<string>();
  let validRecords = 0;

  sel.forEach(({ rec, index }, k) => {
    const v0 = validate(rec.symbology, rec.data, optionsFor(rec, job.overrides ?? {}));
    const problem = rec.importError ?? (v0.ok ? approvalProblem(rec, v0.encodedData) : null);
    const v = problem ? { ...v0, ok: false, errors: [{ message: problem } as typeof v0.errors[number], ...v0.errors] } : v0;
    if (!v.ok) recordIssues.push({ recordIndex: index, errors: v.errors.map((e) => e.message), warnings: v.warnings.map((w) => w.message) });
    else {
      validRecords++;
      if (v.warnings.length) recordIssues.push({ recordIndex: index, errors: [], warnings: v.warnings.map((w) => w.message) });
    }
    if (!v.ok && job.validate) return; // pre-flight: invalid records get no files
    const name = renderName(template, { record: rec, seq: k + 1, total: sel.length, at });
    if (name.errors.length) { nameIssues.push(`Record ${index + 1}: ${name.errors.join(' ')}`); return; }
    for (const f of formats) {
      const key = `${index}:${f}`;
      if (only && !only.has(key)) continue;
      const segs = folderSegments(job.organize ?? [], { record: rec, format: f, baseName: name.name, at, projectName: job.projectName });
      const dir = path.join(job.destination || '', ...segs);
      let baseName = name.name;
      let dup = false;
      const lower = (b: string) => path.join(dir, b + BEM_EXT[f]).toLowerCase();
      if (taken.has(lower(baseName))) { dup = true; baseName = nextCopyName(baseName, (b) => taken.has(lower(b))); }
      taken.add(lower(baseName));
      const p = path.join(dir, baseName + BEM_EXT[f]);
      // Leave room for a later "_RevNN" / " (NN)" suffix (7 characters).
      if (p.length + PATH_HEADROOM > MAX_PATH) nameIssues.push(`Path too long for Windows (${p.length} + ${PATH_HEADROOM} reserved for a revision suffix > ${MAX_PATH} characters): ${p.slice(0, 60)}…`);
      files.push({ key, recordIndex: index, format: f, dir, baseName, path: p, exists: exists(p), dupInBatch: dup });
    }
  });
  if (files.some((f) => f.dupInBatch)) nameIssues.push('Some records produce the same file name — a " (2)" suffix was added inside this batch. Add {SEQ}, {SKU} or {GTIN} to the template to avoid it.');
  return {
    files, recordIssues, nameIssues: Array.from(new Set(nameIssues)),
    conflicts: files.filter((f) => f.exists).length,
    expectedFiles: files.length,
    validRecords, selectedRecords: sel.length,
    template, templateNote: note,
  };
}

export interface RunHooks {
  rawFn: RawFn;
  onProgress?: (p: JobProgress) => void;
  isCancelled?: () => boolean;
  /** Test seam: called after the temporary file is written (simulate crashes). */
  afterTempWrite?: (tmpPath: string, file: PlannedFile) => void | Promise<void>;
}

function settingsFor(job: BatchJob, f: BemFormat, dir: string, baseName: string): ExportSettings {
  const c = normaliseFormatConfig(f, job.formatConfig?.[f]);
  return {
    format: f,
    fileName: baseName,
    directory: dir,
    dpi: c.dpi,
    jpegQuality: c.jpegQuality,
    transparentBackground: c.background === 'transparent',
    colorMode: c.colorMode,
    cmyk: c.colorMode === 'cmyk',
    cmykFg: [0, 0, 0, 100],
    cmykBg: [0, 0, 0, 0],
    rotation: c.rotation,
    outlineText: c.outlineText,
    canvasMarginMm: c.boundary === 'canvas' ? c.canvasMarginMm : 0,
    pngCompression: c.pngCompression,
    tiffCompression: c.tiffCompression,
  };
}

/**
 * Writes `data` to a short temporary name, flushes it, runs `check` on it and
 * then publishes it under `final`.
 *
 * Unless `overwrite` is set, publishing never replaces an existing file: the
 * temporary is hard-linked to the final name (fails with EEXIST if a file
 * appeared after the conflict check — another program, another PC, a second
 * export), falling back to an exclusive copy on file systems without hard
 * links. On EEXIST `onExists` picks a new name (revision / rename) or returns
 * null (skip). Returns the published path, or null when skipped.
 */
async function writeAtomic(final: string, data: Uint8Array, hooks: RunHooks, file: PlannedFile | undefined, check: (tmp: string) => Promise<void>,
  opts: { overwrite?: boolean; onExists?: (taken: string) => string | null } = {}): Promise<string | null> {
  const dir = path.dirname(final);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.bs${crypto.randomBytes(4).toString('hex')}${TEMP_SUFFIX}`);
  try {
    const fh = await fsp.open(tmp, 'wx');
    try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
    if (hooks.afterTempWrite && file) await hooks.afterTempWrite(tmp, file);
    await check(tmp);
    if (opts.overwrite) { await fsp.rename(tmp, final); return final; }
    let target: string | null = final;
    for (let guard = 0; target && guard < 1000; guard++) {
      try {
        await publishExclusive(tmp, target, data.length);
        return target;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        target = opts.onExists ? opts.onExists(target) : null;
      }
    }
    return null;
  } finally {
    if (fs.existsSync(tmp)) { try { await fsp.unlink(tmp); } catch { /* best effort */ } }
  }
}

/** Creates `target` from `tmp` without ever replacing an existing file (EEXIST if it exists). */
async function publishExclusive(tmp: string, target: string, size: number): Promise<void> {
  try {
    await fsp.link(tmp, target);
    return;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw err;
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS', 'EACCES', 'EINVAL', 'EISDIR'].includes(code ?? '')) throw err;
  }
  // No hard links here (FAT/exFAT USB drives, some network shares): exclusive copy.
  try {
    await fsp.copyFile(tmp, target, fs.constants.COPYFILE_EXCL);
    const st = await fsp.stat(target);
    if (st.size !== size) throw new Error(`Copied file size ${st.size} ≠ ${size} bytes.`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err;
    try { await fsp.unlink(target); } catch { /* nothing to remove */ }
    throw err;
  }
}

/** Removes leftover temporaries from an earlier interrupted run. */
export function sweepTemps(dirs: Iterable<string>, maxAgeMs = 60 * 60 * 1000): number {
  // Only temporaries older than maxAgeMs: a younger one may belong to an export
  // still running on another PC writing to the same shared folder.
  let n = 0;
  const now = Date.now();
  for (const d of dirs) {
    let list: string[] = [];
    try { list = fs.readdirSync(d); } catch { continue; }
    for (const f of list) {
      if (!f.endsWith(TEMP_SUFFIX)) continue;
      const p = path.join(d, f);
      try { if (now - fs.statSync(p).mtimeMs < maxAgeMs) continue; fs.unlinkSync(p); n++; } catch { /* in use */ }
    }
  }
  return n;
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function runJob(job: BatchJob, hooks: RunHooks): Promise<JobResult> {
  const startedAt = new Date().toISOString();
  const at = job.at ? new Date(job.at) : new Date();
  job = { ...job, at: at.toISOString() };
  const plan = planJob(job);
  const fatal = plan.nameIssues.filter((m) => !m.startsWith('Some records produce'));
  const base: JobResult = { ok: false, cancelled: false, files: [], records: [], summaryPaths: [], destination: job.destination, startedAt, finishedAt: startedAt };
  if (fatal.length) return { ...base, error: fatal.join(' '), finishedAt: new Date().toISOString() };

  // Destination must be writable before anything starts.
  try {
    await fsp.mkdir(job.destination, { recursive: true });
    const c = checkFolder(job.destination); // real write test, not only the permission bits
    if (!c.writable) throw new Error(c.message);
  } catch (err) {
    return { ...base, error: `The destination folder is not writable: ${err instanceof Error ? err.message : String(err)}`, finishedAt: new Date().toISOString() };
  }
  sweepTemps(new Set(plan.files.map((f) => f.dir)));

  const files: FileResult[] = [];
  const recResults = new Map<number, { recordIndex: number; data: string; ok: boolean; errors: string[] }>();
  for (const ri of plan.recordIssues) if (ri.errors.length) recResults.set(ri.recordIndex, { recordIndex: ri.recordIndex, data: job.records[ri.recordIndex].data, ok: false, errors: ri.errors });
  // Invalid records (pre-flight) are reported as 'invalid' for every selected format.
  if (job.validate) {
    const only = job.only ? new Set(job.only) : null;
    for (const ri of plan.recordIssues) if (ri.errors.length) for (const f of BEM_FORMATS.filter((x) => job.formats.includes(x))) {
      const key = `${ri.recordIndex}:${f}`;
      if (only && !only.has(key)) continue;
      files.push({ key, recordIndex: ri.recordIndex, format: f, status: 'invalid', error: ri.errors.join(' ') });
    }
  }
  const total = plan.files.length + files.length;
  let done = files.length;
  const geomCache = new Map<number, ReturnType<typeof computeGeometry> | Error>();

  for (const pf of plan.files) {
    if (hooks.isCancelled?.()) { files.push({ key: pf.key, recordIndex: pf.recordIndex, format: pf.format, status: 'cancelled' }); continue; }
    const rec = job.records[pf.recordIndex];
    hooks.onProgress?.({ done, total, current: path.basename(pf.path), phase: 'export' });
    let fr: FileResult = { key: pf.key, recordIndex: pf.recordIndex, format: pf.format, status: 'pending' };
    try {
      let g = geomCache.get(pf.recordIndex);
      if (!g) {
        const opts = optionsFor(rec, job.overrides ?? {});
        const v = validate(rec.symbology, rec.data, opts);
        const problem = rec.importError ?? (v.ok ? approvalProblem(rec, v.encodedData) : null);
        if (problem) g = new Error(problem);
        else if (!v.ok) g = new Error(v.errors.map((e) => e.message).join(' '));
        else {
          try {
            g = computeGeometry({ symbology: rec.symbology, encodedData: v.encodedData, options: { ...opts, addon: v.addon ?? '' }, gs1Elements: v.gs1Elements, hrtPrefix: hrtPrefix(rec), rawFn: hooks.rawFn });
          } catch (e) { g = new Error(cleanEncoderError(e instanceof Error ? e.message : String(e))); }
        }
        geomCache.set(pf.recordIndex, g);
      }
      if (g instanceof Error) {
        fr = { ...fr, status: 'invalid', error: g.message };
        if (!recResults.has(pf.recordIndex)) recResults.set(pf.recordIndex, { recordIndex: pf.recordIndex, data: rec.data, ok: false, errors: [g.message] });
      } else {
        const geometry = g;
        // Per-format background colour.
        const c = normaliseFormatConfig(pf.format, job.formatConfig?.[pf.format]);
        const geo = c.background === 'custom' ? { ...geometry, options: { ...geometry.options, bgColor: c.customBg } } : geometry;
        // Conflict resolution against the disk *now* (not the preview).
        let target = pf.path;
        let action: FileResult['action'] = 'new';
        if (fs.existsSync(target)) {
          const decided: ConflictAction | undefined = job.conflictPolicy === 'ask' ? job.decisions?.[target.toLowerCase()] : job.conflictPolicy;
          if (!decided || decided === 'skip') {
            fr = { ...fr, status: 'skipped', path: target, action: 'skip', notes: [decided ? 'Existing file kept (skip).' : 'Existing file kept — no overwrite decision was given.'] };
          } else {
            action = decided;
            const ext = BEM_EXT[pf.format];
            const ex = (b: string) => fs.existsSync(path.join(pf.dir, b + ext));
            if (decided === 'rename') target = path.join(pf.dir, nextCopyName(pf.baseName, ex) + ext);
            else if (decided === 'revision') target = path.join(pf.dir, nextRevision(pf.baseName, ex) + ext);
          }
        }
        if (fr.status !== 'skipped') {
          const fileBase = path.basename(target, BEM_EXT[pf.format]);
          const settings = settingsFor(job, pf.format, pf.dir, fileBase);
          const out = await runExportWithGeometry(geo, settings, false);
          let integrity: FileResult['integrity'];
          const ext = BEM_EXT[pf.format];
          const exAll = (b: string) => fs.existsSync(path.join(pf.dir, b + ext));
          const askDecision = job.conflictPolicy === 'ask' ? job.decisions?.[pf.path.toLowerCase()] : undefined;
          // A file that appears under the target name during the export is never replaced.
          const policy: ConflictAction | undefined = action === 'new' ? (job.conflictPolicy === 'ask' ? askDecision : job.conflictPolicy) : action;
          const onExists = (taken: string): string | null => {
            if (policy === 'revision') return path.join(pf.dir, nextRevision(pf.baseName, exAll) + ext);
            if (policy === 'rename') return path.join(pf.dir, nextCopyName(pf.baseName, exAll) + ext);
            void taken;
            return null; // skip, overwrite-not-confirmed-for-this-file, or ask without answer
          };
          const published = await writeAtomic(target, out.bytes, hooks, pf, async (tmp) => {
            if (!job.verifyFiles) return;
            const back = await fsp.readFile(tmp);
            if (back.length !== out.bytes.length) throw new Error(`Read-back size ${back.length} ≠ written ${out.bytes.length} bytes.`);
            integrity = await checkExportedFile(back, geo, settings, out.result);
            if (!integrity.ok) {
              const bad = integrity.checks.filter((x) => !x.ok).map((x) => `${x.name}: ${x.detail}`).join('; ');
              throw new Error(`Integrity check failed — file not saved (${bad}).`);
            }
          }, { overwrite: action === 'overwrite', onExists });
          if (published === null) {
            fr = { ...fr, status: 'skipped', path: target, action: 'skip', notes: ['A file with this name appeared during the export and was kept (not overwritten).'] };
          } else {
            const raced = published !== target;
            fr = { ...fr, status: 'written', path: published, bytes: out.bytes.length, action: raced ? (policy === 'rename' ? 'rename' : 'revision') : action, notes: raced ? [...out.result.notes, 'A file with the planned name appeared during the export; saved under a new name.'] : out.result.notes, integrity };
          }
        }
      }
    } catch (err) {
      fr = { ...fr, status: 'failed', error: err instanceof Error ? err.message : String(err) };
    }
    files.push(fr);
    done++;
    hooks.onProgress?.({ done, total, current: path.basename(fr.path ?? pf.path), file: fr, phase: 'export' });
    await new Promise((r) => setImmediate(r)); // keep the main process responsive
  }

  const cancelled = !!hooks.isCancelled?.() || files.some((f) => f.status === 'cancelled');
  for (const { rec, index } of selectedRecords(job)) {
    if (!recResults.has(index)) {
      const mine = files.filter((f) => f.recordIndex === index);
      const errs = mine.filter((f) => f.status === 'failed').map((f) => `${f.format}: ${f.error}`);
      recResults.set(index, { recordIndex: index, data: rec.data, ok: errs.length === 0, errors: errs });
    }
  }
  const result: JobResult = {
    ...base,
    cancelled,
    files,
    records: Array.from(recResults.values()).sort((a, b) => a.recordIndex - b.recordIndex),
    finishedAt: new Date().toISOString(),
  };
  const st = stamp(at);

  if (job.summary?.csv || job.summary?.json) { // also on cancel: a record of what was saved
    hooks.onProgress?.({ done, total, phase: 'summary' });
    if (job.summary.csv) {
      const p0 = uniquePath(path.join(job.destination, `BatchExport_${st}_summary.csv`));
      const p = (await writeAtomic(p0, Buffer.from('﻿' + summaryCsv(job, result), 'utf8'), {} as RunHooks, undefined, async () => undefined, { onExists: (t) => uniquePath(t) })) ?? p0;
      result.summaryPaths.push(p);
    }
    if (job.summary.json) {
      const p0 = uniquePath(path.join(job.destination, `BatchExport_${st}_summary.json`));
      const p = (await writeAtomic(p0, Buffer.from(JSON.stringify(summaryJson(job, result), null, 2), 'utf8'), {} as RunHooks, undefined, async () => undefined, { onExists: (t) => uniquePath(t) })) ?? p0;
      result.summaryPaths.push(p);
    }
  }
  if (!cancelled && job.zip) {
    hooks.onProgress?.({ done, total, phase: 'zip' });
    const written = files.filter((f) => f.status === 'written' && f.path);
    const entries = await Promise.all([...written.map((f) => f.path!), ...result.summaryPaths].map(async (p) => ({ name: path.relative(job.destination, p), data: await fsp.readFile(p) })));
    if (entries.length) {
      const zp0 = uniquePath(path.join(job.destination, `BatchExport_${st}.zip`));
      const zp = (await writeAtomic(zp0, writeZip(entries), {} as RunHooks, undefined, async () => undefined, { onExists: (t) => uniquePath(t) })) ?? zp0;
      result.zipPath = zp;
    }
  }
  result.finishedAt = new Date().toISOString();
  result.ok = !cancelled && files.every((f) => f.status === 'written' || f.status === 'skipped');
  hooks.onProgress?.({ done, total, phase: cancelled ? 'cancelled' : 'done' });
  return result;
}

function uniquePath(p: string): string {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p), stem = p.slice(0, -ext.length);
  for (let i = 2; ; i++) { const c = `${stem} (${i})${ext}`; if (!fs.existsSync(c)) return c; }
}

const csvCell = (v: unknown) => { let s = v === undefined || v === null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** What the integrity column says: never blank for a written file. */
export function integrityLabel(f: FileResult): string {
  if (f.status !== 'written') return '';
  if (!f.integrity) return 'not checked (verification off)';
  if (!f.integrity.ok) return 'fail';
  return f.integrity.decodeAvailable ? 'pass (decoded)' : 'pass (structural only, no decoder)';
}

/** "(01)…(10)…" for GS1 records with valid element strings, else ''. */
export function gs1ElementString(rec: { symbology: string; data: string }): string {
  if (!GS1_RECORD_SYMBOLOGIES.has(rec.symbology)) return '';
  const p = parseGs1Ais(rec.data);
  return p.ok ? p.elements.map((e) => `(${e.ai})${e.value}`).join('') : '';
}
const GS1_RECORD_SYMBOLOGIES = new Set(['gs1-128', 'gs1datamatrix', 'databarexpanded']);

/**
 * Approved-number result for one file. A match is claimed only for a file that
 * was written in this run; a skipped or failed file was not verified.
 */
export function approvalLabel(job: BatchJob, f: FileResult): string {
  const rec = job.records[f.recordIndex];
  if (!rec.approved?.trim()) return 'not checked';
  const v = validate(rec.symbology, rec.data, optionsFor(rec, job.overrides ?? {}));
  if (rec.importError || !v.ok) return 'cannot compare';
  const r = compareApproved(rec.symbology, v.encodedData, 'no-decode', rec.approved);
  if (r.status === 'mismatch') return 'mismatch';
  if (r.status === 'not-checked') return 'not compared (type not supported)';
  if (r.status === 'cannot-compare' || f.status !== 'written') return 'cannot compare';
  return f.integrity?.ok && f.integrity.decodeAvailable ? 'match (decoded)' : 'match (not decoded)';
}

export function summaryCsv(job: BatchJob, r: JobResult): string {
  const head = ['record', 'data', 'symbology', 'product', 'sku', 'format', 'status', 'action', 'path', 'bytes', 'integrity', 'decoded', 'error', 'gs1_elements', 'variant', 'approved_number', 'approval_source', 'approval_check'];
  const rows = r.files.map((f) => {
    const rec = job.records[f.recordIndex];
    return [f.recordIndex + 1, rec.data, SYMBOLOGIES[rec.symbology]?.name ?? rec.symbology, rec.product ?? '', rec.sku ?? '', f.format.toUpperCase(), f.status, f.action ?? '', f.path ?? '', f.bytes ?? '',
      integrityLabel(f), f.integrity?.decoded ?? '', f.error ?? '', gs1ElementString(rec), rec.variant ?? '', rec.approved ?? '', rec.approvalSource ?? '', approvalLabel(job, f)];
  });
  return [head, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function summaryJson(job: BatchJob, r: JobResult): unknown {
  const count = (s: string) => r.files.filter((f) => f.status === s).length;
  return {
    schema: 'rsl-barcode-studio/batch-export-summary', version: 1,
    startedAt: r.startedAt, finishedAt: r.finishedAt, destination: r.destination,
    totals: { records: r.records.length, formats: job.formats.length, files: r.files.length, written: count('written'), skipped: count('skipped'), failed: count('failed'), invalid: count('invalid'), cancelled: count('cancelled') },
    settings: { formats: job.formats, template: job.template, organize: job.organize, conflictPolicy: job.conflictPolicy, verifyFiles: job.verifyFiles, formatConfig: job.formatConfig },
    records: r.records.map((x) => {
      const rec = job.records[x.recordIndex];
      const p = GS1_RECORD_SYMBOLOGIES.has(rec.symbology) ? parseGs1Ais(rec.data) : undefined;
      return { ...x, symbology: rec.symbology, product: rec.product ?? null, sku: rec.sku ?? null,
        variant: rec.variant ?? null, approved: rec.approved ?? null, approvalSource: rec.approvalSource ?? null,
        ...(p?.ok ? { gs1Elements: p.elements.map((e) => ({ ai: e.ai, value: e.value, title: e.title })) } : {}) };
    }),
    files: r.files.map((f) => ({ ...f, integritySummary: integrityLabel(f) || null, approvalCheck: approvalLabel(job, f) })),
    note: 'Digital validation only (file read-back and software decoding). Physical print quality per ISO/IEC 15416 / 15415 requires a printed sample graded with a barcode verifier.',
  };
}
