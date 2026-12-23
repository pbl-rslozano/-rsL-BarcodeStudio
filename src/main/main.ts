/**
 * Barcode Studio — Electron main process.
 *
 * Security model: contextIsolation on, no Node integration in the renderer,
 * all file access through the narrow IPC surface below. The application makes
 * no network requests of any kind (fully offline).
 */
import { app, BrowserWindow, ipcMain, dialog, Menu, shell, session } from 'electron';

// Offline guarantee (v1.2): stop Chromium background services that would
// otherwise phone home (spell-check dictionary downloads via
// redirector.gvt1.com, component updates, variations, domain reliability).
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-features', 'SpellcheckService,OptimizationHints,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication');
app.commandLine.appendSwitch('no-pings');
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { runExport, runBatchExport, FORMAT_EXTENSIONS } from '../shared/export/exporter';
import type { ExportRequest, BatchExportRequest } from '../shared/types';
import { rawFnNode } from './bwip-raw';
import { getRecents, addRecent, removeRecent } from './recent';
import { APP_NAME, DISPLAY_VERSION, BUILD_ID, CONTACT_EMAIL } from '../shared/branding';
import { registerBatchIpc } from './batch-ipc';
import { reportFolder } from './linux-paths';
import { askSavePath } from './save-dialog';
import { createCloseGuard, closeText, DEFAULT_CLOSE_TEXT, type CloseChoice } from './close-guard';
import { parseGs1Ais, cleanEncoderError } from '../shared/gs1-ais';

let mainWindow: BrowserWindow | null = null;

const isDev = !!process.env.BARCODE_STUDIO_DEV;

/* "Save before closing?": the page reports unsaved changes, main asks and closes. */
let closeMessage = DEFAULT_CLOSE_TEXT;
let finishCloseSave: ((saved: boolean) => void) | null = null;

const closeGuard = createCloseGuard({
  ask: async () => {
    if (!mainWindow) return 'discard';
    const choices: CloseChoice[] = ['save', 'discard', 'cancel'];
    const res = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: closeMessage.title,
      message: closeMessage.message,
      detail: closeMessage.detail,
      buttons: [closeMessage.save, closeMessage.discard, closeMessage.cancel],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    return choices[res.response] ?? 'cancel';
  },
  save: () => new Promise<boolean>((resolve) => {
    finishCloseSave = resolve;
    mainWindow?.webContents.send('save-before-close');
  }),
  close: () => mainWindow?.close(),
});

ipcMain.on('unsaved-changes', (_e, unsaved: unknown, text: unknown) => {
  closeMessage = closeText(text);
  closeGuard.setUnsaved(unsaved === true);
});
ipcMain.on('save-before-close-done', (_e, saved: unknown) => {
  finishCloseSave?.(saved === true);
  finishCloseSave = null;
});

ipcMain.handle('ask-unsaved', () => closeGuard.question());

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: Number(process.env.RSL_WIN_W) || 1366,
    height: Number(process.env.RSL_WIN_H) || 768,
    minWidth: 380,
    minHeight: 560,
    title: `rsL ${APP_NAME} · ${DISPLAY_VERSION} · build ${BUILD_ID}`,
    backgroundColor: '#0B1B33',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      additionalArguments: process.env.RSL_BLOCK_STORAGE ? ['--rsl-block-storage'] : [],
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('close', (e) => { void closeGuard.onClose(e); });
  // A crashed page has nothing left to save; never trap the person in a dead window.
  mainWindow.webContents.on('render-process-gone', () => closeGuard.setUnsaved(false));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function sendMenuRecents(): void {
  mainWindow?.webContents.send('recents-changed', getRecents());
}

/* ------------------------------------------------------------------ */
/* IPC surface                                                         */
/* ------------------------------------------------------------------ */

function extFilterFor(format: string): { name: string; extensions: string[] } {
  switch (format) {
    case 'ai': return { name: 'Adobe Illustrator (PDF-compatible)', extensions: ['ai'] };
    case 'svg': return { name: 'SVG vector', extensions: ['svg'] };
    case 'pdf': return { name: 'PDF document', extensions: ['pdf'] };
    case 'eps': return { name: 'Encapsulated PostScript', extensions: ['eps'] };
    case 'dxf': return { name: 'DXF (R12 ASCII)', extensions: ['dxf'] };
    case 'png': return { name: 'PNG image', extensions: ['png'] };
    case 'jpeg': return { name: 'JPEG image', extensions: ['jpg', 'jpeg'] };
    case 'tiff': return { name: 'TIFF image', extensions: ['tiff'] };
    case 'bmp': return { name: 'Windows bitmap', extensions: ['bmp'] };
    default: return { name: 'All files', extensions: ['*'] };
  }
}

ipcMain.handle('save-export-dialog', async (_e, defaultName: string, format: string) => {
  if (!mainWindow) return null;
  const ext = FORMAT_EXTENSIONS[format as keyof typeof FORMAT_EXTENSIONS] ?? '.bin';
  return askSavePath(mainWindow, {
    title: 'Export barcode',
    defaultPath: path.join(app.getPath('documents'), sanitizeFileName(defaultName) + ext),
    filters: [extFilterFor(format), { name: 'All files', extensions: ['*'] }],
  });
});

ipcMain.handle('write-file', async (_e, filePath: string, data: Uint8Array) => {
  try {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
      return { ok: false, error: 'Invalid file path.' };
    }
    const buf = Buffer.from(data);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, buf);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('open-project-dialog', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Open barcode project',
    defaultPath: app.getPath('documents'),
    properties: ['openFile'],
    filters: [
      { name: 'Barcode Studio projects', extensions: ['bsproj'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  const p = res.filePaths[0];
  try {
    const json = await fsp.readFile(p, 'utf8');
    return { path: p, json };
  } catch (err) {
    dialog.showErrorBox('Could not open project', err instanceof Error ? err.message : String(err));
    return null;
  }
});

ipcMain.handle('open-project-at', async (_e, p: string) => {
  try {
    if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
    const json = await fsp.readFile(p, 'utf8');
    return { path: p, json };
  } catch (err) {
    dialog.showErrorBox('Could not open project', err instanceof Error ? err.message : String(err));
    return null;
  }
});

ipcMain.handle('save-project-dialog', async (_e, defaultName: string) => {
  if (!mainWindow) return null;
  return askSavePath(mainWindow, {
    title: 'Save barcode project',
    defaultPath: path.join(app.getPath('documents'), sanitizeFileName(defaultName) + '.bsproj'),
    filters: [{ name: 'Barcode Studio projects', extensions: ['bsproj'] }],
  });
});

const REPORT_PREFIX = 'barcode-studio-report-';
/** Remove report files this app left in %TEMP% more than a day ago (the browser may still show newer ones). */
function sweepReportTemps(maxAgeMs = 24 * 60 * 60 * 1000): void {
  try {
    const dir = app.getPath('temp');
    const now = Date.now();
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith(REPORT_PREFIX) || !name.endsWith('.html')) continue;
      const p = path.join(dir, name);
      try { if (now - fs.statSync(p).mtimeMs > maxAgeMs) fs.unlinkSync(p); } catch { /* in use or gone */ }
    }
  } catch { /* temp folder unreadable: nothing to clean */ }
}

ipcMain.handle('open-report', async (_e, html: string) => {
  sweepReportTemps();
  const folder = reportFolder(process.platform, app.getPath('documents'), app.getPath('temp'));
  await fsp.mkdir(folder, { recursive: true });
  const file = path.join(folder, `${REPORT_PREFIX}${Date.now()}.html`);
  await fsp.writeFile(file, html, 'utf8');
  await shell.openPath(file);
});

registerBatchIpc(() => mainWindow);

ipcMain.handle('get-recents', () => getRecents());
ipcMain.handle('add-recents', (_e, p: string) => {
  addRecent(p);
  buildMenu();
  sendMenuRecents();
});
ipcMain.handle('remove-recents', (_e, p: string) => {
  const list = removeRecent(p);
  buildMenu();
  sendMenuRecents();
  return list;
});
ipcMain.handle('get-app-version', () => app.getVersion());

/* rsL identity system: contact, notices, settings JSON files. (Free build: no license system.) */
ipcMain.handle('open-contact', async () => {
  // Fixed address only — the renderer cannot open arbitrary URLs.
  await shell.openExternal(`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(APP_NAME)}`);
});
ipcMain.handle('open-notices', async () => {
  const notices = path.join(process.resourcesPath ?? '', 'THIRD-PARTY-NOTICES.md');
  const local = path.join(app.getAppPath(), 'THIRD-PARTY-NOTICES.md');
  const target = fs.existsSync(notices) ? notices : local;
  if (fs.existsSync(target)) await shell.openPath(target);
});
ipcMain.handle('save-json-dialog', async (_e, defaultName: string, json: string) => {
  if (!mainWindow) return false;
  const file = await askSavePath(mainWindow, {
    defaultPath: path.join(app.getPath('documents'), sanitizeFileName(defaultName)),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (!file) return false;
  await fsp.writeFile(file, String(json), 'utf8');
  return true;
});
ipcMain.handle('open-json-dialog', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (res.canceled || res.filePaths.length === 0) return null;
  const st = await fsp.stat(res.filePaths[0]);
  if (st.size > 4 * 1024 * 1024) return null;
  return fsp.readFile(res.filePaths[0], 'utf8');
});

ipcMain.handle('batch-dir-dialog', async (_e, defaultName: string) => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose batch export folder',
    defaultPath: path.join(app.getPath('documents'), sanitizeFileName(defaultName)),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  return res.filePaths[0];
});

ipcMain.handle('export-batch', async (_e, request: BatchExportRequest) => {
  try {
    const results = await runBatchExport(request.items, request, rawFnNode);
    // Attach the written paths (runBatchExport already wrote the files).
    return { ok: true, results };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

const GS1_SYMBOLOGIES = new Set(['gs1-128', 'gs1datamatrix', 'databarexpanded']);

/** Main re-checks GS1 data from the renderer: elements must parse and match the encoded data exactly. */
function gs1RequestError(request: ExportRequest): string | undefined {
  const els = request.gs1Elements;
  if (!els || els.length === 0) return GS1_SYMBOLOGIES.has(request.symbology) ? 'GS1 data is missing its Application Identifiers.' : undefined;
  const parsed = parseGs1Ais(els.map((e) => `(${e.ai})${e.value}`).join(''));
  if (!parsed.ok) return parsed.errors.join(' ');
  if (parsed.raw !== request.encodedData) return 'GS1 elements do not match the encoded data. Edit the data again and re-export.';
  return undefined;
}

ipcMain.handle('export', async (_e, request: ExportRequest) => {
  try {
    const gs1Err = gs1RequestError(request);
    if (gs1Err) return { ok: false, error: gs1Err };
    const out = await runExport({
      symbology: request.symbology,
      encodedData: request.encodedData,
      options: request.options,
      gs1Elements: request.gs1Elements,
      hrtPrefix: request.hrtPrefix,
      rawFn: rawFnNode,
      settings: request.settings,
      verify: request.verify,
    });

    // Derive the destination path from the settings.
    if (!request.settings.directory || !request.settings.fileName) {
      return { ok: false, error: 'Choose a destination file first.' };
    }
    const ext = FORMAT_EXTENSIONS[request.settings.format] ?? '';
    const fileName = request.settings.fileName.toLowerCase().endsWith(ext)
      ? request.settings.fileName
      : request.settings.fileName + ext;
    const dest = path.join(request.settings.directory, fileName);

    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, Buffer.from(out.bytes));

    out.result.path = dest;
    return { ok: true, result: out.result, verification: out.verification };
  } catch (err) {
    return { ok: false, error: cleanEncoderError(err instanceof Error ? err.message : String(err)) };
  }
});

/* ------------------------------------------------------------------ */
/* Menu                                                                */
/* ------------------------------------------------------------------ */

function sanitizeFileName(name: string): string {
  return (name || 'barcode').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
}

/**
 * v1.2: no native (English-only) menu bar. Every command is in the translated
 * in-app shell (toolbar, navigation rail, command palette Ctrl+K) and the
 * keyboard shortcuts are handled by the renderer, so every language covers
 * the full UI.
 */
function buildMenu(): void {
  Menu.setApplicationMenu(null);
}

/* ------------------------------------------------------------------ */
/* App lifecycle                                                       */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // Offline guarantee: nothing in this app should ever touch the network.
    app.on('web-contents-created', (_e, contents) => {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', (e, url) => {
        if (!url.startsWith('file://')) e.preventDefault();
      });
    });

    // No spell-check service and no dictionary downloads (offline-first).
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setSpellCheckerLanguages([]);
    session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/');
    // Block every non-local request at the session level as a safety net.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, cb) => {
      console.log('NETWORK_BLOCKED ' + details.url);
      cb({ cancel: true });
    });
    buildMenu();
    createWindow();
    sweepReportTemps();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });

    // Headless acceptance mode (development/CI only): RSL_STEPS_FILE points to
    // a JSON list of { js?, wait?, shot? } steps run against the real UI.
    // Each `shot` is written as PNG; console errors are logged as CONSOLE_ERROR.
    if (process.env.RSL_STEPS_FILE && (!app.isPackaged || process.env.BARCODE_STUDIO_DEV)) {
      type Key = { key: string; mods?: Array<'control' | 'shift' | 'alt'> };
      const steps = JSON.parse(fs.readFileSync(process.env.RSL_STEPS_FILE, 'utf8')) as Array<{ js?: string; wait?: number; shot?: string; size?: [number, number]; keys?: Key[]; axe?: boolean; delay?: number }>;
      mainWindow?.webContents.on('console-message', (_e, level, message) => {
        if (level >= 3) console.log('CONSOLE_ERROR ' + message);
      });
      mainWindow?.webContents.once('did-finish-load', async () => {
        try {
          for (const st of steps) {
            if (st.delay) await new Promise((r) => setTimeout(r, st.delay));
            if (st.size) { mainWindow!.setContentSize(st.size[0], st.size[1]); await new Promise((r) => setTimeout(r, 400)); }
            if (st.keys) {
              mainWindow!.focus();
              mainWindow!.webContents.focus();
              for (const k of st.keys) {
                const wc = mainWindow!.webContents;
                wc.sendInputEvent({ type: 'keyDown', keyCode: k.key, modifiers: k.mods ?? [] });
                if (k.key.length === 1) wc.sendInputEvent({ type: 'char', keyCode: k.key, modifiers: k.mods ?? [] });
                wc.sendInputEvent({ type: 'keyUp', keyCode: k.key, modifiers: k.mods ?? [] });
                await new Promise((r) => setTimeout(r, 120));
              }
            }
            if (st.axe) {
              const src = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
              await mainWindow!.webContents.executeJavaScript(src + ';true');
              const res = await mainWindow!.webContents.executeJavaScript(
                "axe.run(document, { runOnly: ['wcag2a','wcag2aa','wcag21aa','wcag22aa'] }).then(r => r.violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0,2).map(n => n.target.join(' ')) })))", true);
              console.log('AXE ' + JSON.stringify(res));
            }
            if (st.js) {
              const out = await mainWindow!.webContents.executeJavaScript(st.js, true);
              if (out !== undefined && out !== null && out !== true) console.log('STEP_OUT ' + JSON.stringify(out));
            }
            await new Promise((r) => setTimeout(r, st.wait ?? 300));
            if (st.shot) {
              const image = await mainWindow!.webContents.capturePage();
              fs.writeFileSync(st.shot, image.toPNG());
              console.log('SHOT ' + st.shot);
            }
          }
          console.log('STEPS_DONE');
        } catch (err) {
          console.error('STEPS_FAIL', err);
        }
        app.exit(0); // not quit(): the runner must not stop at "Save before closing?"
      });
    }
  });
}

app.on('window-all-closed', () => {
  app.quit();
});
