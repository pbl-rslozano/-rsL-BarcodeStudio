/** Save window that behaves the same on Windows and Linux (see withExtension). */
import { dialog, type BrowserWindow, type SaveDialogOptions } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { withExtension } from './linux-paths';

export async function askSavePath(win: BrowserWindow, options: SaveDialogOptions & { filters: NonNullable<SaveDialogOptions['filters']> }): Promise<string | null> {
  const res = await dialog.showSaveDialog(win, options);
  if (res.canceled || !res.filePath) return null;
  if (process.platform !== 'linux') return res.filePath;
  const target = withExtension(res.filePath, options.filters[0].extensions);
  // The save window only asked about the name without the ending.
  if (target !== res.filePath && fs.existsSync(target)) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: `Replace "${path.basename(target)}"?`,
      detail: 'A file with this name already exists in the folder. Replacing it overwrites its contents.',
      buttons: ['Replace', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return null;
  }
  return target;
}
