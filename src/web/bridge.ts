/**
 * window.barcodeAPI for every shell except Electron.
 *
 * Electron answers these calls from its main process (src/main + src/preload).
 * Here the same shared export code runs inside the page, on the file system
 * shim in shims/fs.ts. Desktop writes to the folder the person chose. Phone and
 * browser build the files in memory and hand over one file, or one ZIP.
 */
import { Buffer } from 'buffer';
import { createCloseGuard, closeText, DEFAULT_CLOSE_TEXT, type CloseChoice } from '../main/close-guard';
import { APP_NAME, APP_VERSION, CONTACT_EMAIL } from '../shared/branding';
import { planJob, runJob } from '../shared/batch/engine';
import { MAX_RECORD_FILE, presetFileText, readPresetFile, readRecordFile } from '../shared/batch/import';
import { checkFolder, createSubfolder, SettingsStore } from '../shared/batch/settings-store';
import type { BatchJob, BemSettings, ExportPreset, JobProgress, JobResult } from '../shared/batch/types';
import { writeZip } from '../shared/batch/zip';
import { runBatchExport, FORMAT_EXTENSIONS } from '../shared/export/exporter';
import { handleExport } from '../shared/export/request';
import type { RawFn } from '../shared/geometry';
import { lookupNumber, lookupUrl } from '../shared/gs1-link';
import type { BatchExportRequest, ExportRequest, SymbologyId } from '../shared/types';
import { browserShell } from './adapters/browser';
import { capacitorShell } from './adapters/capacitor';
import { tauriShell } from './adapters/tauri';
import type { Shell } from './adapters/types';
import { askName, choose, viewDocument } from './dialogs';
import { editionApi } from './edition-api';
import { createIndexedDBAdapter, createLocalStorageAdapter, createPlatform, createSqlAdapter, detectPlatform, openStorage, requestPersistence, type StoragePort } from './kit';
import { openProjectList, type StoredProject } from './projects';
import fs, { clearMemory, promises as fsp, refresh, refreshFolder, useDisk } from './shims/fs';
import { FONT_PATH } from './shims/globals';
import path from './shims/path';
import fontBytes from '../../assets/fonts/LiberationSans-Regular.ttf';
import notices from '../../THIRD-PARTY-NOTICES.md';

declare const require: (id: string) => { raw(bcid: string, text: string, opts: Record<string, unknown>): ReturnType<RawFn> };
const bwip = require('bwip-js/browser');
const rawFn: RawFn = (bcid, text, opts) => bwip.raw(bcid, text, opts ?? {});

const SETTINGS_DIR = '/~app/settings';
const COLLECTIONS = ['meta', 'settings', 'identity', 'license', 'projects'];
const MAX_RECENTS = 10;
const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ai': 'application/pdf', '.eps': 'application/postscript', '.dxf': 'image/vnd.dxf',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.tiff': 'image/tiff', '.bmp': 'image/bmp', '.zip': 'application/zip', '.json': 'application/json', '.html': 'text/html', '.csv': 'text/csv',
};
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const cleanName = (s: string) => (s || 'barcode').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);

fs.writeFileSync(FONT_PATH, fontBytes);

const kind = detectPlatform().shell;
// The page hides folder buttons where files are handed over instead of written to a folder.
document.documentElement.dataset.files = kind === 'tauri' ? 'disk' : 'deliver';

interface Ready { shell: Shell; port: StoragePort; store: SettingsStore }
const ready: Promise<Ready> = (async () => {
  const shell = await (kind === 'tauri' ? tauriShell() : kind === 'capacitor' ? capacitorShell() : browserShell());
  if (shell.desktop) useDisk(shell.desktop.disk);
  const { port } = await openStorage([
    ...(shell.openSql ? [async () => createSqlAdapter(await shell.openSql!())] : []),
    () => createIndexedDBAdapter({ dbName: 'rsl-barcode-studio-app', collections: COLLECTIONS }),
    async () => createLocalStorageAdapter({ prefix: 'rsl-barcode-studio' }),
  ]);
  if (port.kind !== 'sqlite') void requestPersistence();
  const store = new SettingsStore(SETTINGS_DIR, shell.desktop?.documents ?? '/');
  const saved = await port.get('settings', 'batch-export');
  if (saved) fs.writeFileSync(store.file, JSON.stringify(saved));
  return { shell, port, store };
})();

/* ---------------- settings ---------------- */

async function keepSettings<T>(change: (s: SettingsStore) => T): Promise<T> {
  const { port, store } = await ready;
  const out = change(store);
  await port.put('settings', 'batch-export', store.load());
  return out;
}

async function recents(): Promise<string[]> {
  const list = await (await ready).port.get('settings', 'recents');
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string').slice(0, MAX_RECENTS) : [];
}
let recentsChanged: (list: string[]) => void = () => undefined;
async function setRecents(list: string[]): Promise<string[]> {
  const next = list.slice(0, MAX_RECENTS);
  await (await ready).port.put('settings', 'recents', next);
  recentsChanged(next);
  return next;
}

/* ---------------- files ---------------- */

const mimeOf = (name: string) => MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

/** Phone and browser: hands over the finished files, several as one ZIP. Returns where they are, or null when cancelled. */
async function handOver(files: string[], root: string, zipName: string): Promise<string | null> {
  const { shell } = await ready;
  if (files.length === 1) return shell.deliver!(fs.readFileSync(files[0]) as Uint8Array, path.basename(files[0]), mimeOf(files[0]));
  const zip = writeZip(files.map((p) => ({ name: path.relative(root, p), data: fs.readFileSync(p) as Uint8Array })));
  return shell.deliver!(zip, zipName, MIME['.zip']);
}

async function openText(accept: string[], maxBytes: number): Promise<{ name: string; bytes: Uint8Array } | null> {
  const { shell } = await ready;
  // Phones grey out files whose ending they do not know, so everything is offered there and checked after opening.
  return createPlatform(shell.platform).openFile({ accept: shell.kind === 'capacitor' ? [] : accept, maxBytes });
}

/* ---------------- projects ---------------- */

const PROJECT = '.bsproj';
const readProject = async (p: string): Promise<{ path: string; json: string } | null> => {
  const { shell, port } = await ready;
  try {
    if (shell.desktop) return { path: p, json: await fsp.readFile(p, 'utf8') as string };
    const doc = await port.get('projects', path.basename(p, PROJECT)) as StoredProject | null;
    return doc ? { path: p, json: doc.json } : null;
  } catch { return null; }
};

/* ---------------- closing with unsaved work ---------------- */

let closeMessage = DEFAULT_CLOSE_TEXT;
let unsaved = false;
let saveProject: () => Promise<boolean> = async () => false;
const guard = createCloseGuard({
  ask: async (): Promise<CloseChoice> => (await choose<CloseChoice>(closeMessage.message, closeMessage.detail,
    [['save', closeMessage.save], ['discard', closeMessage.discard], ['cancel', closeMessage.cancel]])) ?? 'cancel',
  save: () => saveProject(),
  close: () => { void ready.then(({ shell }) => shell.desktop?.close()); },
});
void ready.then(({ shell }) => shell.desktop?.onClose((e) => guard.onClose(e)));
window.addEventListener('beforeunload', (e) => { if (unsaved && kind !== 'tauri') e.preventDefault(); });

/* ---------------- batch export ---------------- */

let running: { cancel: boolean } | null = null;
let onProgress: ((p: JobProgress) => void) | null = null;

/** Desktop: reads the target folders first, so the plan knows which files exist. */
async function planOnDisk(job: BatchJob) {
  await refresh(planJob(job, () => false).files.map((f) => f.dir));
  return planJob(job);
}

async function runBatch(job: BatchJob, setDefault: boolean): Promise<JobResult> {
  const { shell } = await ready;
  const token = { cancel: false };
  running = token;
  try {
    if (shell.desktop) {
      const dirs = [...new Set((await planOnDisk(job)).files.map((f) => f.dir))];
      await refresh([job.destination]); // the summary and ZIP go here
      await refreshFolder(job.destination);
      await shell.desktop.sweep(dirs);
    } else clearMemory();
    const result = await runJob(job, { rawFn, isCancelled: () => token.cancel, onProgress: (p) => onProgress?.(p) });
    const written = result.files.filter((f) => f.status === 'written' && f.path);
    if (!shell.desktop && written.length) {
      const all = result.zipPath ? [result.zipPath] : [...written.map((f) => f.path!), ...result.summaryPaths];
      const where = await handOver(all, job.destination, `BatchExport_${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}.zip`);
      if (!where) throw new Error('The export was finished but not saved. Export again to save it.');
      result.destination = where;
    }
    if (written.length) await keepSettings((s) => s.noteUsed(job.destination, setDefault));
    return result;
  } finally {
    running = null;
    if (!shell.desktop) clearMemory();
  }
}

const bem = {
  getSettings: async () => {
    const { store } = await ready;
    const settings = store.load();
    if (settings.lastUsed) await refreshFolder(settings.lastUsed);
    return { settings, initialFolder: store.initialFolder(settings) };
  },
  saveSettings: (s: BemSettings) => keepSettings((store) => store.save(s)),
  restoreDefault: () => keepSettings((store) => store.restoreDefault()),
  checkFolder: async (p: string) => {
    if (!(await ready).shell.desktop) return { ok: path.isAbsolute(p), exists: true, writable: true, message: path.isAbsolute(p) ? 'The files are handed over as one ZIP with this folder inside.' : 'Start the folder name with "/".' };
    await refreshFolder(p);
    return checkFolder(String(p ?? ''));
  },
  browseFolder: async (start: string) => (await ready).shell.desktop?.folderDialog(start) ?? null,
  createFolder: async (parent: string, name: string) => {
    try {
      if (!parent || !path.isAbsolute(parent)) return { ok: false, error: 'Choose a parent folder first.' };
      const p = createSubfolder(parent, String(name ?? ''));
      await fsp.mkdir(p);
      return { ok: true, path: p };
    } catch (err) { return { ok: false, error: errorText(err) }; }
  },
  openFolder: async (p: string) => { try { await (await ready).shell.desktop?.openPath(p); return ''; } catch (err) { return errorText(err); } },
  revealFile: async (p: string) => (await ready).shell.desktop?.reveal(p),
  importRecords: async (fallback: SymbologyId) => {
    try {
      const f = await openText(['.csv', '.txt', '.xlsx'], MAX_RECORD_FILE);
      return f ? { ok: true, file: f.name, ...readRecordFile(f.name, Buffer.from(f.bytes), fallback) } : null;
    } catch (err) { return { ok: false, error: errorText(err) }; }
  },
  plan: async (job: BatchJob) => {
    try { return { ok: true, plan: (await ready).shell.desktop ? await planOnDisk(job) : planJob(job, () => false) }; } catch (err) { return { ok: false, error: errorText(err) }; }
  },
  run: async (job: BatchJob, opts: { setDefault?: boolean } = {}) => {
    if (running) return { ok: false, error: 'An export is already running.' };
    try { return { ok: true, result: await runBatch(job, !!opts.setDefault) }; } catch (err) { return { ok: false, error: errorText(err) }; }
  },
  cancel: async () => { if (running) running.cancel = true; return !!running; },
  exportPreset: async (p: ExportPreset) => {
    const { shell } = await ready;
    return (await createPlatform(shell.platform).saveOrShare(presetFileText(p), `${cleanName(p?.name ?? 'preset')}.bspreset.json`, MIME['.json'])).ok;
  },
  importPresets: async () => {
    const f = await openText(['.json'], 1024 * 1024);
    if (!f) return null;
    try {
      const { presets, invalid } = readPresetFile(new TextDecoder().decode(f.bytes));
      return { presets, errors: invalid ? [`${f.name}: not a valid preset`] : [] };
    } catch (err) { return { presets: [], errors: [`${f.name}: ${errorText(err)}`] }; }
  },
  onProgress: (handler: (p: JobProgress) => void) => { onProgress = handler; return () => { if (onProgress === handler) onProgress = null; }; },
};

/* ---------------- the interface the page uses ---------------- */

const barcodeAPI = {
  flags: { blockStorage: false },
  saveExportDialog: async (name: string, format: keyof typeof FORMAT_EXTENSIONS) => {
    const ext = FORMAT_EXTENSIONS[format] ?? '.bin';
    const base = cleanName(name.toLowerCase().endsWith(ext) ? name.slice(0, -ext.length) : name);
    const { shell } = await ready;
    return shell.desktop ? shell.desktop.saveDialog(base + ext, { name: format.toUpperCase(), extensions: [ext.slice(1)] }) : `/Export/${base}${ext}`;
  },
  runExport: async (request: ExportRequest) => {
    const { shell } = await ready;
    if (shell.desktop) return handleExport(request, rawFn);
    try {
      const res = await handleExport(request, rawFn);
      if (!res.ok || !res.result?.path) return res;
      const where = await handOver([res.result.path], '/', '');
      if (!where) return { ok: false, error: 'The file was not saved.' };
      res.result.path = where;
      return res;
    } finally { clearMemory(); }
  },
  batchDirDialog: async (name: string) => (await ready).shell.desktop?.folderDialog('') ?? `/Export/${cleanName(name)}`,
  exportBatch: async (request: BatchExportRequest) => {
    const { shell } = await ready;
    try {
      if (shell.desktop) return { ok: true, results: await batchToDisk(request, shell.desktop.disk.replace) };
      const results = await runBatchExport(request.items, request, rawFn);
      const files = [...new Set(results.filter((r) => r.ok && r.path).map((r) => r.path!))];
      if (files.length && !(await handOver(files, request.directory, `${request.baseName}.zip`))) return { ok: false, error: 'The files were not saved.' };
      return { ok: true, results };
    } catch (err) { return { ok: false, error: errorText(err) }; } finally { if (!shell.desktop) clearMemory(); }
  },
  writeFile: async (p: string, data: Uint8Array) => {
    const { shell, port } = await ready;
    try {
      if (shell.desktop) await fsp.writeFile(p, data);
      else await port.put('projects', path.basename(p, PROJECT), { json: new TextDecoder().decode(data), savedAt: new Date().toISOString() } satisfies StoredProject);
      return { ok: true };
    } catch (err) { return { ok: false, error: errorText(err) }; }
  },
  saveProjectDialog: async (name: string) => {
    const { shell, port } = await ready;
    if (shell.desktop) return shell.desktop.saveDialog(name, { name: 'rsL Barcode Studio projects', extensions: ['bsproj'] });
    const wanted = await askName('Save project', 'Project name', path.basename(name, PROJECT));
    if (!wanted) return null;
    const id = cleanName(wanted);
    if (await port.get('projects', id) && (await choose('Replace this project?', `"${id}" is already saved in this app.`, [['replace', 'Replace'], ['cancel', 'Cancel']])) !== 'replace') return null;
    return `/${id}${PROJECT}`;
  },
  openProjectDialog: async () => {
    const { shell, port } = await ready;
    if (shell.desktop) {
      const p = await shell.desktop.openDialog({ name: 'rsL Barcode Studio projects', extensions: ['bsproj'] });
      return p ? readProject(p) : null;
    }
    return openProjectList({ port, collections: COLLECTIONS.filter((c) => c !== 'license' && c !== 'meta'), openFile: (accept) => openText(accept, 50 * 1024 * 1024),
      save: (text, name) => shell.deliver!(new TextEncoder().encode(text), name, MIME['.json']) });
  },
  openProjectAt: readProject,
  getRecents: recents,
  addRecent: async (p: string) => { await setRecents([p, ...(await recents()).filter((x) => x !== p)]); },
  removeRecent: async (p: string) => setRecents((await recents()).filter((x) => x !== p)),
  onRecentsChanged: (handler: (list: string[]) => void) => { recentsChanged = handler; },
  onAction: () => undefined, // menu commands exist only in Electron
  setUnsaved: (v: boolean, text: unknown) => { unsaved = v; closeMessage = closeText(text); guard.setUnsaved(v); },
  askUnsaved: () => guard.question(),
  onSaveBeforeClose: (save: () => Promise<boolean>) => { saveProject = save; },
  openLookup: async (source: string, link: string, gtin: string) => {
    const url = lookupUrl(source, link);
    if (!url) return false;
    const { shell } = await ready;
    if (/^\d{14}$/.test(gtin)) await shell.copy(lookupNumber(gtin)).catch(() => undefined); // the number is a convenience, the page matters
    try { await shell.openUrl(url); return true; } catch { return false; }
  },
  openReport: async (html: string) => {
    const { shell } = await ready;
    if (shell.desktop) return shell.desktop.openReport(html);
    const save = () => { void shell.deliver!(new TextEncoder().encode(html), `Barcode report ${new Date().toISOString().slice(0, 10)}.html`, MIME['.html']); };
    const print = (f: HTMLIFrameElement | null) => { f?.contentWindow?.print(); };
    return viewDocument('Report', { html }, shell.kind === 'web' ? [['Print', print], ['Save', save]] : [['Save or share', save]]);
  },
  getAppVersion: async () => APP_VERSION,
  openContact: async () => { await (await ready).shell.openUrl(`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(APP_NAME)}`); },
  openNotices: () => viewDocument('Third-party notices', { text: notices }, []),
  saveJsonDialog: async (name: string, json: string) => (await createPlatform((await ready).shell.platform).saveOrShare(json, name, MIME['.json'])).ok,
  openJsonDialog: async () => {
    const f = await openText(['.json'], 4 * 1024 * 1024).catch(() => null);
    return f ? new TextDecoder().decode(f.bytes) : null;
  },
  identityStore: async () => {
    const { port } = await ready;
    return port.kind === 'sqlite' ? { get: () => port.get('identity', 'current'), put: (v: unknown) => port.put('identity', 'current', v) } : null;
  },
  bem,
  ...editionApi(async () => (await ready).port),
};

/** The 1-to-20 batch writes synchronously; on the desktop its files go through memory and then to the chosen folder. */
async function batchToDisk(request: BatchExportRequest, write: (p: string, data: Uint8Array) => Promise<void>) {
  const staging = '/~app/batch';
  const results = await runBatchExport(request.items, { ...request, directory: staging }, rawFn);
  for (const p of new Set(results.filter((r) => r.ok && r.path).map((r) => r.path!))) {
    await write(path.join(request.directory, path.basename(p)), fs.readFileSync(p) as Uint8Array);
    fs.unlinkSync(p);
  }
  return results.map((r) => (r.path ? { ...r, path: path.join(request.directory, path.basename(r.path)) } : r));
}

(window as unknown as { barcodeAPI: typeof barcodeAPI }).barcodeAPI = barcodeAPI;
