/** Phone and browser: the list of projects saved in the app, with files in and out and a backup of everything. */
import { APP_CODE, APP_VERSION } from '../shared/branding';
import { button, choose, el, openDialog } from './dialogs';
import { exportSnapshot, importSnapshot, type StoragePort } from './kit';

export interface StoredProject { json: string; savedAt: string }
type Opened = { path: string; json: string };

interface Deps {
  port: StoragePort;
  /** What a backup holds. The license key is left out on purpose. */
  collections: string[];
  openFile(accept: string[]): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** Returns where the file went, or null when cancelled. */
  save(text: string, name: string): Promise<string | null>;
}

export async function openProjectList(d: Deps): Promise<Opened | null> {
  const rows = (await d.port.list('projects')).map(({ id, doc }) => ({ id, ...(doc as StoredProject) })).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return openDialog<Opened>('Open project', (body, foot, close) => {
    const status = el('p', { className: 'hint', role: 'status' });
    const attempt = (run: () => Promise<string | null>) => () => { run().then((m) => { status.textContent = m ?? ''; }, (e: Error) => { status.textContent = e.message; }); };
    const list = el('ul', { className: 'web-projects' });
    if (!rows.length) list.append(el('li', { textContent: 'No projects are saved in this app yet.' }));
    for (const r of rows) {
      const item = el('li', {},
        el('button', { type: 'button', className: 'btn web-open', onclick: () => close({ path: `/${r.id}.bsproj`, json: r.json }) },
          el('strong', { textContent: r.id }), el('small', { textContent: new Date(r.savedAt).toLocaleString() })),
        button('Save as file', attempt(async () => { const w = await d.save(r.json, `${r.id}.bsproj`); return w && `Saved: ${w}`; })),
        button('Delete', attempt(async () => {
          if (await choose('Delete this project?', `"${r.id}" will be removed from this app. This cannot be undone.`, [['delete', 'Delete'], ['cancel', 'Cancel']]) !== 'delete') return null;
          await d.port.del('projects', r.id);
          item.remove();
          return `Deleted: ${r.id}`;
        })));
      list.append(item);
    }
    body.append(list, status);
    foot.append(
      button('Back up everything', attempt(async () => {
        const backup = await exportSnapshot(d.port, { appId: APP_CODE, appVersion: APP_VERSION, collections: d.collections });
        const w = await d.save(JSON.stringify(backup), `BarcodeStudio_backup_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.rslbak`);
        return w && `Backup saved: ${w}`;
      })),
      button('Restore a backup', attempt(async () => {
        const f = await d.openFile(['.rslbak']);
        if (!f) return null;
        let backup: { data?: Record<string, unknown> };
        try { backup = JSON.parse(new TextDecoder().decode(f.bytes)); } catch { throw new Error('This is not an rsL Barcode Studio backup.'); }
        if (Object.keys(backup?.data ?? {}).some((c) => !d.collections.includes(c))) throw new Error('This is not an rsL Barcode Studio backup.');
        if (await choose('Restore this backup?', 'Projects with the same name are replaced by the ones in the backup. Other projects stay.', [['restore', 'Restore'], ['cancel', 'Cancel']]) !== 'restore') return null;
        await importSnapshot(d.port, backup, { appId: APP_CODE, maxSchemaVersion: 0, mode: 'merge' });
        return 'Backup restored. Close and open the app to see it.';
      })),
      button('Open a file', attempt(async () => {
        const f = await d.openFile(['.bsproj']);
        if (f) close({ path: `/${f.name}`, json: new TextDecoder().decode(f.bytes) });
        return null;
      }), true));
  });
}
