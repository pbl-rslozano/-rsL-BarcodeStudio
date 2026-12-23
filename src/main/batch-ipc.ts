/**
 * v1.3 — IPC surface of the Batch Export Manager (main process).
 * All file-system work happens here; the renderer only sends plain data.
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { rawFnNode } from './bwip-raw';
import { askSavePath } from './save-dialog';
import { planJob, runJob } from '../shared/batch/engine';
import { SettingsStore, checkFolder, createSubfolder, normalisePreset } from '../shared/batch/settings-store';
import { parseCsv, rowsToRecords } from '../shared/batch/records';
import { readXlsx } from '../shared/batch/xlsx';
import type { BatchJob, BemSettings, ExportPreset } from '../shared/batch/types';
import type { SymbologyId } from '../shared/types';

let store: SettingsStore | null = null;
const getStore = () => (store ??= new SettingsStore(app.getPath('userData'), app.getPath('documents')));

let running: { cancel: boolean } | null = null;

const log = (msg: string) => {
  try {
    const f = path.join(app.getPath('userData'), 'batch-export.log');
    fs.appendFileSync(f, `${new Date().toISOString()} ${msg}\n`);
    const st = fs.statSync(f);
    if (st.size > 2 * 1024 * 1024) fs.renameSync(f, `${f}.1`);
  } catch { /* logging never breaks an export */ }
};

export function registerBatchIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('bem-settings-get', () => {
    const s = getStore().load();
    return { settings: s, initialFolder: getStore().initialFolder(s) };
  });
  ipcMain.handle('bem-settings-save', (_e, s: BemSettings) => getStore().save(s));
  ipcMain.handle('bem-settings-restore-default', () => getStore().restoreDefault());

  ipcMain.handle('bem-folder-check', (_e, p: string) => checkFolder(String(p ?? '')));
  ipcMain.handle('bem-folder-browse', async (_e, start: string) => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose export destination folder',
      defaultPath: start && fs.existsSync(start) ? start : app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate', 'dontAddToRecent'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
  ipcMain.handle('bem-folder-create', (_e, parent: string, name: string) => {
    try {
      if (!parent || !path.isAbsolute(parent)) return { ok: false, error: 'Choose a parent folder first.' };
      return { ok: true, path: createSubfolder(parent, String(name ?? '')) };
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle('bem-folder-open', async (_e, p: string) => {
    if (!p || !path.isAbsolute(p)) return 'Invalid folder.';
    let target = p;
    while (!fs.existsSync(target) && path.dirname(target) !== target) target = path.dirname(target);
    return shell.openPath(target); // '' on success, else an error string
  });
  ipcMain.handle('bem-file-reveal', (_e, p: string) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); });

  ipcMain.handle('bem-import-records', async (_e, fallback: SymbologyId) => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Import barcode records',
      properties: ['openFile'],
      filters: [{ name: 'CSV or Excel', extensions: ['csv', 'txt', 'xlsx'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const file = res.filePaths[0];
    try {
      const st = await fsp.stat(file);
      if (st.size > 20 * 1024 * 1024) return { ok: false, error: 'The file is larger than 20 MB.' };
      const buf = await fsp.readFile(file);
      const rows = /\.xlsx$/i.test(file) || buf.subarray(0, 2).toString('latin1') === 'PK' || buf.subarray(0, 4).toString('hex') === 'd0cf11e0'
        ? readXlsx(buf) : parseCsv(buf.toString('utf8'));
      const out = rowsToRecords(rows, fallback);
      log(`import ${file}: ${out.records.length} records`);
      return { ok: true, file, ...out };
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  });

  ipcMain.handle('bem-plan', (_e, job: BatchJob) => {
    try { return { ok: true, plan: planJob(job) }; } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  });

  ipcMain.handle('bem-run', async (e, job: BatchJob, opts: { setDefault?: boolean } = {}) => {
    if (running) return { ok: false, error: 'An export is already running.' };
    const token = { cancel: false };
    running = token;
    log(`run start: ${job.records.filter((r) => r.selected !== false).length} records × ${job.formats.length} formats → ${job.destination}`);
    try {
      const result = await runJob(job, {
        rawFn: rawFnNode,
        isCancelled: () => token.cancel,
        onProgress: (p) => { if (!e.sender.isDestroyed()) e.sender.send('bem-progress', p); },
      });
      for (const f of result.files.filter((x) => x.status === 'failed')) log(`failed ${f.key}: ${f.error}`);
      log(`run end: ok=${result.ok} cancelled=${result.cancelled} written=${result.files.filter((f) => f.status === 'written').length}`);
      if (result.files.some((f) => f.status === 'written')) getStore().noteUsed(job.destination, !!opts.setDefault);
      return { ok: true, result };
    } catch (err) {
      log(`run error: ${err instanceof Error ? err.stack : String(err)}`);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      running = null;
    }
  });
  ipcMain.handle('bem-cancel', () => { if (running) running.cancel = true; return !!running; });

  ipcMain.handle('bem-preset-export', async (_e, preset: ExportPreset) => {
    const win = getWindow();
    if (!win) return false;
    const target = await askSavePath(win, {
      title: 'Export preset',
      defaultPath: path.join(app.getPath('documents'), `${String(preset?.name ?? 'preset').replace(/[<>:"/\\|?*]+/g, '_')}.bspreset.json`),
      filters: [{ name: 'Barcode Studio preset', extensions: ['json'] }],
    });
    if (!target) return false;
    const clean = normalisePreset(preset);
    await fsp.writeFile(target, JSON.stringify({ schema: 'rsl-barcode-studio/export-preset', version: 1, preset: clean }, null, 2), 'utf8');
    return true;
  });
  ipcMain.handle('bem-preset-import', async () => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, { title: 'Import preset', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Barcode Studio preset', extensions: ['json'] }] });
    if (res.canceled || res.filePaths.length === 0) return null;
    const presets: ExportPreset[] = [];
    const errors: string[] = [];
    for (const f of res.filePaths) {
      try {
        const st = await fsp.stat(f);
        if (st.size > 1024 * 1024) throw new Error('file too large');
        const j = JSON.parse(await fsp.readFile(f, 'utf8'));
        const list = Array.isArray(j) ? j : j?.preset ? [j.preset] : Array.isArray(j?.presets) ? j.presets : [j];
        for (const p of list) { const n = normalisePreset(p); if (n) presets.push({ ...n, id: `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` }); else errors.push(`${path.basename(f)}: not a valid preset`); }
      } catch (err) { errors.push(`${path.basename(f)}: ${err instanceof Error ? err.message : String(err)}`); }
    }
    return { presets, errors };
  });
}
