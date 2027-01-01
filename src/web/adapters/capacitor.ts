/** Android and iPhone shell (Capacitor). */
import { App } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { Buffer } from 'buffer';
import { fromCapacitorSqlite } from '../kit';
import type { Shell } from './types';

const FOLDER = 'Barcode Studio';

/** A name that is not in use yet: "a.svg", "a (2).svg", … */
async function freeName(name: string): Promise<string> {
  const taken = new Set((await Filesystem.readdir({ path: FOLDER, directory: Directory.Documents })).files.map((f) => f.name.toLowerCase()));
  const dot = name.lastIndexOf('.');
  let out = name;
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${name.slice(0, dot)} (${i})${name.slice(dot)}`;
  return out;
}

/** Saves into Documents/Barcode Studio, then offers the share sheet. Closing the sheet does not remove the file. */
async function deliver(data: Uint8Array, name: string): Promise<string | null> {
  const base64 = Buffer.from(data).toString('base64');
  let where: string;
  let uri: string;
  try {
    await Filesystem.mkdir({ path: FOLDER, directory: Directory.Documents, recursive: true }).catch(() => undefined); // it may exist already
    const free = await freeName(name);
    uri = (await Filesystem.writeFile({ path: `${FOLDER}/${free}`, directory: Directory.Documents, data: base64 })).uri;
    where = `Documents/${FOLDER}/${free}`;
  } catch {
    // Some phones do not let apps write to Documents: then the share sheet is the only way out.
    uri = (await Filesystem.writeFile({ path: name, directory: Directory.Cache, data: base64 })).uri;
    where = '';
  }
  try { await Share.share({ title: name, files: [uri] }); } catch { if (!where) return null; }
  return where || name;
}

/** Android's back button closes the open dialog first and never throws away work. */
function backButton(): void {
  void App.addListener('backButton', () => {
    const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop();
    if (!open) { void App.minimizeApp(); return; }
    if (open.dispatchEvent(new Event('cancel', { cancelable: true }))) open.close();
  });
}

export async function capacitorShell(): Promise<Shell> {
  backButton();
  return {
    kind: 'capacitor',
    platform: { capacitor: { Filesystem, Directory, Share } },
    openSql: async () => {
      const sqlite = new SQLiteConnection(CapacitorSQLite);
      await sqlite.checkConnectionsConsistency(); // drops a connection left from before a page reload
      const db = await sqlite.createConnection('barcode-studio', false, 'no-encryption', 1, false);
      await db.open();
      return fromCapacitorSqlite(db);
    },
    deliver,
    openUrl: async (url) => { window.open(url, '_blank'); }, // Capacitor hands outside addresses to the phone's browser
    copy: (text) => navigator.clipboard.writeText(text),
  };
}
