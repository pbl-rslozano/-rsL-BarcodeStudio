/**
 * Customer Name Recall (CNR) — single source of truth for who the app serves.
 * Storage: IndexedDB store "identity" → localStorage fallback → session-only
 * (with a visible banner). Identity stays on this device; no telemetry.
 * Read names ONLY through getIdentity(); never hard-code a customer name.
 */
import { DEFAULT_CUSTOMER_LOGO } from '../../generated/default-logo';
import { FEATURE_CUSTOMER_DETAILS } from '../../shared/edition';

export interface Customer { legalName: string; shortName: string; code: string; logo: string; site: string }
export interface Operator { displayName: string; role: string; preferredLang: string }
export interface Prefs { theme: 'light' | 'dark' | 'system'; reduceMotion: 'system' | 'on' | 'off'; firstRunDone: boolean; navCollapsed: boolean }
export interface Identity { schema: 1; customer: Customer; operator: Operator; recent: Customer[]; prefs: Prefs; updatedAt: string }

export type StorageKind = 'sqlite' | 'indexeddb' | 'localstorage' | 'session';

export const SITES = ['SITE3', 'SITE4', 'SITE5', 'SITE6', 'SITE7', 'SITE9', 'SITE10', 'SITE11'];

export const DEFAULT_CUSTOMER: Customer = {
  legalName: 'Your Company',
  shortName: 'Company',
  code: 'ABC',
  logo: DEFAULT_CUSTOMER_LOGO,
  site: 'SITE5',
};

function defaults(): Identity {
  return {
    schema: 1,
    customer: { ...DEFAULT_CUSTOMER },
    operator: { displayName: '', role: 'QC/QA', preferredLang: 'en' },
    recent: [{ ...DEFAULT_CUSTOMER }],
    prefs: { theme: 'system', reduceMotion: 'system', firstRunDone: false, navCollapsed: false },
    updatedAt: new Date().toISOString(),
  };
}

let identity: Identity = defaults();
let storageKind: StorageKind = 'session';
const listeners: Array<(i: Identity) => void> = [];

const DB_NAME = 'rsl-barcode-studio';
const STORE = 'identity';
const LS_KEY = 'rsl-barcode-studio.identity';

/* ------------------------------------------------------------------ */
/* Normalisation & validation                                          */
/* ------------------------------------------------------------------ */

const norm = (s: unknown, max: number): string => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').slice(0, max);

export interface CustomerErrors { legalName?: boolean; shortName?: boolean; code?: boolean }

export function validateCustomer(c: Partial<Customer>): CustomerErrors {
  const e: CustomerErrors = {};
  const legal = norm(c.legalName, 999);
  if (!legal || legal.length > 120) e.legalName = true;
  const short = norm(c.shortName, 999);
  if (!short || short.length > 24) e.shortName = true;
  if (!/^[A-Z]{2,6}$/.test(String(c.code ?? ''))) e.code = true;
  return e;
}

function normCustomer(c: Partial<Customer>): Customer {
  return {
    legalName: norm(c.legalName, 120) || DEFAULT_CUSTOMER.legalName,
    shortName: norm(c.shortName, 24) || DEFAULT_CUSTOMER.shortName,
    code: /^[A-Z]{2,6}$/.test(String(c.code ?? '')) ? String(c.code) : DEFAULT_CUSTOMER.code,
    logo: typeof c.logo === 'string' && c.logo ? c.logo : DEFAULT_CUSTOMER.logo,
    site: SITES.includes(String(c.site)) ? String(c.site) : (c.site === '' ? '' : DEFAULT_CUSTOMER.site),
  };
}

function normIdentity(raw: unknown): Identity {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Identity>;
  return {
    schema: 1,
    customer: normCustomer(r.customer ?? {}),
    operator: {
      displayName: norm(r.operator?.displayName, 60),
      role: norm(r.operator?.role, 40) || 'QC/QA',
      preferredLang: norm(r.operator?.preferredLang, 8) || 'en',
    },
    recent: Array.isArray(r.recent) ? r.recent.slice(0, 5).map((c) => normCustomer(c)) : d.recent,
    prefs: {
      theme: r.prefs?.theme === 'light' || r.prefs?.theme === 'dark' ? r.prefs.theme : 'system',
      reduceMotion: r.prefs?.reduceMotion === 'on' || r.prefs?.reduceMotion === 'off' ? r.prefs.reduceMotion : 'system',
      firstRunDone: !!r.prefs?.firstRunDone,
      navCollapsed: !!r.prefs?.navCollapsed,
    },
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : d.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Logo sanitising (SVG / PNG / JPEG data URIs only)                    */
/* ------------------------------------------------------------------ */

export function sanitizeSvg(svgText: string): string | null {
  try {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) return null;
    svg.querySelectorAll('script, foreignObject, iframe, object, embed, audio, video, animate, set').forEach((n) => n.remove());
    const walk = (el: Element) => {
      for (const a of Array.from(el.attributes)) {
        const name = a.name.toLowerCase();
        const val = a.value.trim().toLowerCase();
        if (name.startsWith('on')) el.removeAttribute(a.name);
        else if ((name === 'href' || name === 'xlink:href' || name === 'src') && !val.startsWith('#') && !val.startsWith('data:image/png') && !val.startsWith('data:image/jpeg')) el.removeAttribute(a.name);
        else if (name === 'style' && /url\s*\(\s*['"]?(?!#)/i.test(a.value)) el.removeAttribute(a.name);
      }
      for (const c of Array.from(el.children)) walk(c);
    };
    walk(svg);
    doc.querySelectorAll('style').forEach((st) => { if (/@import|url\s*\(\s*['"]?(?!#)/i.test(st.textContent ?? '')) st.remove(); });
    const out = new XMLSerializer().serializeToString(svg);
    return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(out)));
  } catch { return null; }
}

/** Accept a File; returns a sanitised data URI or null when unsupported. */
export async function logoFromFile(file: File): Promise<string | null> {
  if (file.size > 2 * 1024 * 1024) return null;
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) return sanitizeSvg(await file.text());
  if (file.type === 'image/png' || file.type === 'image/jpeg') {
    const buf = new Uint8Array(await file.arrayBuffer());
    const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const jpg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!png && !jpg) return null;
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:${png ? 'image/png' : 'image/jpeg'};base64,${btoa(bin)}`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Persistence                                                          */
/* ------------------------------------------------------------------ */

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      // Schema v1: one "identity" object store, key "current".
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(): Promise<unknown> {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const r = tx.objectStore(STORE).get('current');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idbPut(value: Identity): Promise<void> {
  const db = await idbOpen();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, 'current');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Phone and desktop shells keep the identity in their own SQLite file; null means "use the browser storage below". */
interface NativeStore { get(): Promise<unknown>; put(value: Identity): Promise<void> }
const nativeStore = async (): Promise<NativeStore | null> =>
  (await (window as unknown as { barcodeAPI?: { identityStore?: () => Promise<NativeStore | null> } }).barcodeAPI?.identityStore?.()) ?? null;

const storageBlocked = (): boolean => !!(window as unknown as { barcodeAPI?: { flags?: { blockStorage?: boolean } } }).barcodeAPI?.flags?.blockStorage;

export async function loadIdentity(): Promise<Identity> {
  if (storageBlocked()) { storageKind = 'session'; identity = defaults(); return identity; }
  try {
    const native = await nativeStore();
    if (native) {
      identity = normIdentity(await native.get());
      storageKind = 'sqlite';
      await native.put(identity);
      return identity;
    }
  } catch { /* fall through */ }
  try {
    const raw = await idbGet();
    storageKind = 'indexeddb';
    identity = normIdentity(raw);
    if (!raw) await idbPut(identity);
    return identity;
  } catch { /* fall through */ }
  try {
    const raw = localStorage.getItem(LS_KEY);
    storageKind = 'localstorage';
    identity = normIdentity(raw ? JSON.parse(raw) : null);
    localStorage.setItem(LS_KEY, JSON.stringify(identity));
    return identity;
  } catch { /* fall through */ }
  storageKind = 'session';
  identity = defaults();
  return identity;
}

async function persist(): Promise<void> {
  identity.updatedAt = new Date().toISOString();
  try {
    if (storageKind === 'sqlite') { await (await nativeStore())!.put(identity); return; }
    if (storageKind === 'indexeddb') { await idbPut(identity); return; }
    if (storageKind === 'localstorage') { localStorage.setItem(LS_KEY, JSON.stringify(identity)); return; }
  } catch {
    storageKind = 'session';
  }
}

export function getIdentity(): Identity { return identity; }
export function getStorageKind(): StorageKind { return storageKind; }
export function onIdentityChange(fn: (i: Identity) => void): void { listeners.push(fn); }
function emit(): void { for (const fn of listeners) fn(identity); }

export async function setCustomer(c: Partial<Customer>): Promise<void> {
  const next = normCustomer({ ...identity.customer, ...c });
  identity.customer = next;
  identity.recent = [next, ...identity.recent.filter((r) => r.code !== next.code || r.legalName !== next.legalName)].slice(0, 5);
  await persist();
  emit();
}

export async function setOperator(o: Partial<Operator>): Promise<void> {
  identity.operator = { ...identity.operator, ...o, displayName: norm(o.displayName ?? identity.operator.displayName, 60) };
  await persist();
  emit();
}

export async function setPrefs(p: Partial<Prefs>): Promise<void> {
  identity.prefs = { ...identity.prefs, ...p };
  await persist();
  emit();
}

export async function forgetCustomer(code: string, legalName: string): Promise<void> {
  identity.recent = identity.recent.filter((r) => !(r.code === code && r.legalName === legalName));
  if (identity.customer.code === code && identity.customer.legalName === legalName) {
    identity.customer = identity.recent[0] ? { ...identity.recent[0] } : { ...DEFAULT_CUSTOMER };
  }
  if (identity.recent.length === 0) identity.recent = [{ ...identity.customer }];
  await persist();
  emit();
}

/* ------------------------------------------------------------------ */
/* Export / import (JSON with schema version + checksum)                */
/* ------------------------------------------------------------------ */

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function exportIdentityJson(): Promise<string> {
  const payload = JSON.stringify(identity);
  return JSON.stringify({ app: 'rsL Barcode Studio', kind: 'identity', schema: 1, checksum: await sha256Hex(payload), identity: JSON.parse(payload) }, null, 2);
}

export async function importIdentityJson(text: string): Promise<void> {
  const obj = JSON.parse(text);
  if (!obj || obj.kind !== 'identity' || obj.schema !== 1 || typeof obj.checksum !== 'string') throw new Error('Not an rsL Barcode Studio identity file (schema 1).');
  const sum = await sha256Hex(JSON.stringify(obj.identity));
  if (sum !== obj.checksum) throw new Error('Checksum mismatch — the file was modified or damaged.');
  const next = normIdentity(obj.identity);
  // Imported logos are re-sanitised.
  if (next.customer.logo.startsWith('data:image/svg+xml')) {
    try {
      const b64 = next.customer.logo.split(',')[1];
      next.customer.logo = sanitizeSvg(decodeURIComponent(escape(atob(b64)))) ?? DEFAULT_CUSTOMER.logo;
    } catch { next.customer.logo = DEFAULT_CUSTOMER.logo; }
  } else if (!/^data:image\/(png|jpeg);base64,/.test(next.customer.logo)) {
    next.customer.logo = DEFAULT_CUSTOMER.logo;
  }
  identity = next;
  await persist();
  emit();
}

/* ------------------------------------------------------------------ */
/* Helpers used across recall surfaces                                  */
/* ------------------------------------------------------------------ */

/** 1–2 grapheme initials (Intl.Segmenter). */
export function initials(name: string): string {
  const words = name.normalize('NFC').split(/[\s–—-]+/).filter(Boolean);
  const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const first = (w: string) => { const it = seg.segment(w)[Symbol.iterator]().next(); return it.done ? '' : it.value.segment; };
  return ((first(words[0] ?? '') + first(words[1] ?? '')) || '?').toUpperCase();
}

/** Deterministic avatar colour from the customer code. */
export function codeColor(code: string): string {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 62% 42%)`;
}

/** Report / export file name: <App>_<CODE>_<doc-id>_<yyyymmdd>. */
export function exportFileName(docId: string, ext = ''): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const safe = docId.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'doc';
  return FEATURE_CUSTOMER_DETAILS ? `BarcodeStudio_${identity.customer.code}_${safe}_${ymd}${ext}` : `BarcodeStudio_${safe}_${ymd}${ext}`;
}
