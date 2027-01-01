/**
 * Preload bridge: exposes the narrow IPC surface to the renderer.
 * No Node APIs leak into the page — only the functions below.
 */
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  /** Test seam: simulate blocked storage (acceptance runner only). */
  flags: { blockStorage: process.argv.includes('--rsl-block-storage') },
  saveExportDialog: (defaultName: string, format: string) =>
    ipcRenderer.invoke('save-export-dialog', defaultName, format),
  writeFile: (path: string, data: Uint8Array) =>
    ipcRenderer.invoke('write-file', path, data),
  openProjectDialog: () => ipcRenderer.invoke('open-project-dialog'),
  openProjectAt: (path: string) => ipcRenderer.invoke('open-project-at', path),
  saveProjectDialog: (defaultName: string) => ipcRenderer.invoke('save-project-dialog', defaultName),
  setUnsaved: (unsaved: boolean, text: unknown) => ipcRenderer.send('unsaved-changes', unsaved, text),
  askUnsaved: () => ipcRenderer.invoke('ask-unsaved'),
  onSaveBeforeClose: (save: () => Promise<boolean>) => {
    ipcRenderer.on('save-before-close', () => {
      save().catch(() => false).then((saved) => ipcRenderer.send('save-before-close-done', saved));
    });
  },
  openLookup: (source: string, link: string, gtin: string) => ipcRenderer.invoke('open-lookup', source, link, gtin),
  productDetails: (gtin: string) => ipcRenderer.invoke('product-details', gtin),
  openReport: (html: string) => ipcRenderer.invoke('open-report', html),
  getRecents: () => ipcRenderer.invoke('get-recents'),
  addRecent: (path: string) => ipcRenderer.invoke('add-recents', path),
  removeRecent: (path: string) => ipcRenderer.invoke('remove-recents', path),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  batchDirDialog: (defaultName: string) => ipcRenderer.invoke('batch-dir-dialog', defaultName),
  exportBatch: (request: unknown) => ipcRenderer.invoke('export-batch', request),
  runExport: (request: unknown) => ipcRenderer.invoke('export', request),
  openContact: () => ipcRenderer.invoke('open-contact'),
  openNotices: () => ipcRenderer.invoke('open-notices'),
  saveJsonDialog: (defaultName: string, json: string) => ipcRenderer.invoke('save-json-dialog', defaultName, json),
  openJsonDialog: () => ipcRenderer.invoke('open-json-dialog'),
  /* v1.3 Batch Export Manager */
  bem: {
    getSettings: () => ipcRenderer.invoke('bem-settings-get'),
    saveSettings: (s: unknown) => ipcRenderer.invoke('bem-settings-save', s),
    restoreDefault: () => ipcRenderer.invoke('bem-settings-restore-default'),
    checkFolder: (p: string) => ipcRenderer.invoke('bem-folder-check', p),
    browseFolder: (start: string) => ipcRenderer.invoke('bem-folder-browse', start),
    createFolder: (parent: string, name: string) => ipcRenderer.invoke('bem-folder-create', parent, name),
    openFolder: (p: string) => ipcRenderer.invoke('bem-folder-open', p),
    revealFile: (p: string) => ipcRenderer.invoke('bem-file-reveal', p),
    importRecords: (fallback: string) => ipcRenderer.invoke('bem-import-records', fallback),
    plan: (job: unknown) => ipcRenderer.invoke('bem-plan', job),
    run: (job: unknown, opts: unknown) => ipcRenderer.invoke('bem-run', job, opts),
    cancel: () => ipcRenderer.invoke('bem-cancel'),
    exportPreset: (p: unknown) => ipcRenderer.invoke('bem-preset-export', p),
    importPresets: () => ipcRenderer.invoke('bem-preset-import'),
    onProgress: (handler: (p: unknown) => void) => {
      const fn = (_e: unknown, p: unknown) => handler(p);
      ipcRenderer.on('bem-progress', fn);
      return () => ipcRenderer.removeListener('bem-progress', fn);
    },
  },
  onAction: (handler: (action: string, arg?: string) => void) => {
    ipcRenderer.on('action', (_e, action: string, arg?: string) => handler(action, arg));
  },
  onRecentsChanged: (handler: (recents: string[]) => void) => {
    ipcRenderer.on('recents-changed', (_e, recents: string[]) => handler(recents));
  },
};

contextBridge.exposeInMainWorld('barcodeAPI', api);
