/** Typed door to the rsL Core Kit modules, which are plain JavaScript and stay unchanged. */
// eslint-disable-next-line @typescript-eslint/no-var-requires
import * as storage from '../../packages/core/rsl-storage.js';
import * as platform from '../../packages/core/rsl-platform.js';

export interface StoragePort {
  kind: 'sqlite' | 'indexeddb' | 'localstorage' | 'memory';
  durable: boolean;
  get(col: string, id: string): Promise<unknown>;
  put(col: string, id: string, doc: unknown): Promise<void>;
  del(col: string, id: string): Promise<void>;
  list(col: string): Promise<Array<{ id: string; doc: unknown }>>;
}
export interface Platform {
  info: { shell: string; os: string; mobile: boolean };
  saveOrShare(data: Uint8Array | string, name: string, mime?: string): Promise<{ ok: boolean; path?: string; cancelled?: boolean }>;
  openFile(o: { accept?: string[]; maxBytes?: number }): Promise<{ name: string; bytes: Uint8Array } | null>;
}
interface SnapshotInfo { appId: string; appVersion: string; collections: string[] }

export const createPlatform = platform.createPlatform as (adapters: Record<string, unknown>) => Platform;
export const detectPlatform = platform.detectPlatform as () => Platform['info'];
export const openStorage = storage.openStorage as (f: Array<() => Promise<StoragePort>>) => Promise<{ port: StoragePort; notice: string | null }>;
export const createSqlAdapter = storage.createSqlAdapter as (sql: unknown) => Promise<StoragePort>;
export const createIndexedDBAdapter = storage.createIndexedDBAdapter as unknown as (o: { dbName: string; collections: string[] }) => Promise<StoragePort>;
export const createLocalStorageAdapter = storage.createLocalStorageAdapter as unknown as (o: { prefix: string }) => StoragePort;
export const fromTauriSql = storage.fromTauriSql as (db: unknown) => unknown;
export const fromCapacitorSqlite = storage.fromCapacitorSqlite as (db: unknown) => unknown;
export const requestPersistence = storage.requestPersistence as () => Promise<boolean | null>;
export const exportSnapshot = storage.exportSnapshot as (p: StoragePort, o: SnapshotInfo) => Promise<unknown>;
export const importSnapshot = storage.importSnapshot as (p: StoragePort, b: unknown, o: { appId: string; maxSchemaVersion: number; mode: 'merge' }) => Promise<unknown>;
