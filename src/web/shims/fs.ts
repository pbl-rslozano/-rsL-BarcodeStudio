/**
 * node:fs for the web build.
 *
 * Phone and browser: files live in memory until they are handed to the person.
 * Desktop (Tauri): the asynchronous calls go to the real disk through a small
 * Rust interface. The synchronous calls answer from what refresh() read just
 * before. A stale answer is safe: publishing a file never replaces an existing
 * one (link and exclusive copy fail with EEXIST on the disk itself).
 *
 * Paths below /~app/ always stay in memory (font, settings file).
 */
import { Buffer } from 'buffer';
import path from './path';

export interface Probe { path: string; isDir: boolean; isFile: boolean; writable: boolean }
export interface Disk {
  caseInsensitive: boolean;
  /** The path itself and each parent up to the root. */
  probe(p: string): Promise<Probe[]>;
  /** File names in each folder (empty for a missing folder). */
  list(dirs: string[]): Promise<string[][]>;
  mkdir(p: string): Promise<void>;
  read(p: string): Promise<Uint8Array>;
  /** Creates a new file, or fails with EEXIST. Flushes to disk. */
  create(p: string, data: Uint8Array): Promise<void>;
  replace(p: string, data: Uint8Array): Promise<void>;
  link(from: string, to: string): Promise<void>;
  copyNew(from: string, to: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(p: string): Promise<void>;
  size(p: string): Promise<number>;
}

const APP = '/~app/';
/** Memory limit for one export on a phone or in a browser. */
export const MEMORY_LIMIT = 400 * 1024 * 1024;

let disk: Disk | null = null;
/** null = the file exists on disk and its content is not held here. */
const files = new Map<string, Uint8Array | null>();
const dirs = new Set<string>(['/']);
const readOnly = new Set<string>();
let used = 0;

const norm = (p: string) => path.normalize(p).replace(/(.)\/+$/, '$1');
const key = (p: string) => (disk?.caseInsensitive ? norm(p).toLowerCase() : norm(p));
const onDisk = (p: string) => !!disk && !norm(p).startsWith(APP);

function fail(code: string, p: string): never {
  throw Object.assign(new Error(`${code}: ${p}`), { code });
}
function put(p: string, data: Uint8Array | null): void {
  const old = files.get(key(p));
  const next = used - (old?.length ?? 0) + (data?.length ?? 0);
  if (next > MEMORY_LIMIT) fail('This export is too large for this device. Export fewer barcodes or formats at a time', p);
  used = next;
  files.set(key(p), data);
}
function drop(p: string): void {
  used -= files.get(key(p))?.length ?? 0;
  files.delete(key(p));
}
function addDirs(p: string): void {
  for (let d = norm(p); !dirs.has(key(d)); d = path.dirname(d)) {
    dirs.add(key(d));
    if (path.dirname(d) === d) break;
  }
}

export function useDisk(d: Disk): void { disk = d; }

/** Desktop: reads the state of these folders from the disk before synchronous code asks about them. */
export async function refresh(folders: string[]): Promise<void> {
  if (!disk) return;
  const list = [...new Set(folders.filter((f) => f && path.isAbsolute(f)).map(norm))];
  const names = await disk.list(list);
  const wanted = new Set(list.map(key));
  for (const k of [...files.keys()]) if (!k.startsWith(APP) && wanted.has(path.dirname(k))) drop(k);
  list.forEach((d, i) => { for (const n of names[i]) files.set(key(path.join(d, n)), null); });
}

/** Desktop: is this folder there, and may the app write to it? */
export async function refreshFolder(folder: string): Promise<void> {
  if (!disk || !folder || !path.isAbsolute(folder)) return;
  for (const p of await disk.probe(folder)) {
    const k = key(p.path);
    dirs.delete(k); readOnly.delete(k); drop(p.path);
    if (p.isDir) dirs.add(k);
    if (p.isFile) files.set(k, null);
    if (!p.writable) readOnly.add(k);
  }
}

/** Phone and browser: forget every file outside /~app/ and free the memory. */
export function clearMemory(): void {
  for (const k of [...files.keys()]) if (!k.startsWith(APP)) drop(k);
}

const stat = (p: string) => {
  const data = files.get(key(p));
  if (data === undefined && !dirs.has(key(p))) fail('ENOENT', p);
  return { isDirectory: () => dirs.has(key(p)), isFile: () => data !== undefined, size: data?.length ?? 0, mtimeMs: Date.now() };
};
const readSync = (p: string, enc?: string) => {
  const data = files.get(key(p));
  if (!data) fail('ENOENT', p);
  const buf = Buffer.from(data);
  return enc ? buf.toString(enc as 'utf8') : buf;
};
const bytes = (data: Uint8Array | string) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

const sync = {
  constants: { W_OK: 2, COPYFILE_EXCL: 1 },
  existsSync: (p: string) => files.has(key(p)) || dirs.has(key(p)),
  statSync: stat,
  readFileSync: readSync,
  readdirSync: (): string[] => [], // only used to sweep old temporary files; the desktop shell does that itself
  mkdirSync: (p: string, _opts?: unknown) => { addDirs(p); },
  accessSync: (p: string, _mode?: number) => { if (readOnly.has(key(p))) fail('EACCES', p); },
  writeFileSync: (p: string, data: Uint8Array | string, _enc?: unknown) => {
    if (readOnly.has(key(path.dirname(p)))) fail('EACCES', p);
    put(p, bytes(data));
  },
  unlinkSync: (p: string) => { drop(p); },
  renameSync: (a: string, b: string) => { const d = files.get(key(a)); if (d === undefined) fail('ENOENT', a); drop(a); put(b, d); },
};

export const promises = {
  mkdir: async (p: string, _opts?: unknown) => { if (onDisk(p)) await disk!.mkdir(p); addDirs(p); },
  readFile: async (p: string, enc?: string) => {
    if (!onDisk(p)) return readSync(p, enc);
    const buf = Buffer.from(await disk!.read(p));
    return enc ? buf.toString(enc as 'utf8') : buf;
  },
  writeFile: async (p: string, data: Uint8Array | string, _enc?: unknown) => {
    if (onDisk(p)) { await disk!.replace(p, bytes(data)); files.set(key(p), null); } else put(p, bytes(data));
  },
  /** Only the exclusive mode ('wx') the batch engine uses. */
  open: async (p: string, _mode: string) => ({
    writeFile: async (data: Uint8Array) => {
      if (onDisk(p)) { await disk!.create(p, data); files.set(key(p), null); return; }
      if (files.has(key(p))) fail('EEXIST', p);
      put(p, data);
    },
    sync: async () => undefined, // create() flushes
    close: async () => undefined,
  }),
  link: (a: string, b: string) => publish(a, b, (d) => d.link(a, b)),
  copyFile: (a: string, b: string, _flags?: number) => publish(a, b, (d) => d.copyNew(a, b)),
  rename: async (a: string, b: string) => { if (onDisk(b)) { await disk!.rename(a, b); drop(a); files.set(key(b), null); } else sync.renameSync(a, b); },
  unlink: async (p: string) => { if (onDisk(p)) await disk!.remove(p); drop(p); },
  stat: async (p: string) => (onDisk(p) ? { size: await disk!.size(p) } : stat(p)),
};

/** Never replaces an existing file; a file that turns out to exist is remembered, so the caller picks another name. */
async function publish(from: string, to: string, run: (d: Disk) => Promise<void>): Promise<void> {
  if (!onDisk(to)) {
    if (files.has(key(to))) fail('EEXIST', to);
    const data = files.get(key(from));
    if (!data) fail('ENOENT', from);
    put(to, data);
    return;
  }
  try { await run(disk!); } catch (err) {
    if ((err as { code?: string }).code === 'EEXIST') files.set(key(to), null);
    throw err;
  }
  files.set(key(to), null);
}

export default sync;
export const { existsSync, statSync, readFileSync, readdirSync, mkdirSync, accessSync, writeFileSync, unlinkSync, renameSync, constants } = sync;
