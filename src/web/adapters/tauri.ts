/** Windows, macOS and Linux shell (Tauri 2). The matching commands are in apps/desktop/src-tauri/src/files.rs. */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { documentDir, homeDir } from '@tauri-apps/api/path';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openPath, openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import Database from '@tauri-apps/plugin-sql';
import { TEMP_SUFFIX } from '../../shared/batch/engine';
import type { Disk, Probe } from '../shims/fs';
import path from '../shims/path';
import { fromTauriSql } from '../kit';
import type { Shell } from './types';

/** The commands answer an error as "CODE: message"; the code goes where Node puts it. */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(cmd, args); } catch (err) { throw toError(err); }
}
function toError(err: unknown): Error {
  const text = String(err);
  return Object.assign(new Error(text), { code: /^(E[A-Z]+):/.exec(text)?.[1] });
}
/** Large files travel as raw bytes; the path goes in a header, percent-encoded. */
async function send(cmd: string, p: string, data: Uint8Array): Promise<void> {
  try { await invoke(cmd, data, { headers: { 'x-path': encodeURIComponent(p) } }); } catch (err) { throw toError(err); }
}

const disk: Disk = {
  caseInsensitive: !/Linux/.test(navigator.userAgent),
  probe: (p) => call<Probe[]>('fs_probe', { path: p }),
  list: (dirs) => call<string[][]>('fs_list', { dirs }),
  mkdir: (p) => call('fs_mkdir', { path: p }),
  read: async (p) => new Uint8Array(await call<ArrayBuffer>('fs_read', { path: p })),
  create: (p, data) => send('fs_create', p, data),
  replace: (p, data) => send('fs_replace', p, data),
  link: (from, to) => call('fs_link', { from, to }),
  copyNew: (from, to) => call('fs_copy_new', { from, to }),
  rename: (from, to) => call('fs_rename', { from, to }),
  remove: (p) => call('fs_remove', { path: p }),
  size: (p) => call<number>('fs_size', { path: p }),
};

export async function tauriShell(): Promise<Shell> {
  const documents = await documentDir().catch(() => homeDir()); // some systems name no Documents folder
  const win = getCurrentWindow();
  return {
    kind: 'tauri',
    platform: { tauri: { dialog: { save, open }, fs: { writeFile: disk.replace, readFile: disk.read } } },
    openSql: async () => fromTauriSql(await Database.load('sqlite:barcode-studio.db')),
    desktop: {
      disk,
      documents,
      saveDialog: (name, filter) => save({ defaultPath: path.join(documents, name), filters: [filter] }),
      openDialog: (filter) => open({ multiple: false, defaultPath: documents, filters: [filter] }),
      folderDialog: (start) => open({ directory: true, multiple: false, defaultPath: start || documents }),
      openPath,
      reveal: revealItemInDir,
      openReport: async (html) => openPath(await call<string>('save_report', { html })),
      sweep: (dirs) => call('fs_sweep', { dirs, suffix: TEMP_SUFFIX }),
      onClose: (handler) => { void win.onCloseRequested((e) => handler(e)); },
      close: () => { void win.destroy(); },
    },
    openUrl,
    copy: (text) => navigator.clipboard.writeText(text),
  };
}
