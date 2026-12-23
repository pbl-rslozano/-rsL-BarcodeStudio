/**
 * Where a printable report is written before it is opened in the browser.
 *
 * Windows and macOS use the temp folder. On Linux the browser is often a snap
 * (the default in Ubuntu), which cannot read /tmp or hidden folders, so the
 * report goes to a normal folder in Documents. The app never deletes those.
 */
import path from 'node:path';

export function reportFolder(platform: NodeJS.Platform, documents: string, temp: string): string {
  return platform === 'linux' ? path.join(documents, 'Barcode Studio Reports') : temp;
}

/**
 * The Linux save window returns the name exactly as typed; Windows adds the file
 * ending itself. Without it, a saved project is hidden in the Open window.
 */
export function withExtension(filePath: string, extensions: readonly string[]): string {
  const name = filePath.toLowerCase();
  return extensions.includes('*') || extensions.some((e) => name.endsWith(`.${e}`)) ? filePath : `${filePath}.${extensions[0]}`;
}
