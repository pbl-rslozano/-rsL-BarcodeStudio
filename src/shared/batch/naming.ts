/**
 * v1.3 — unified, template-driven file naming (pure; renderer + main).
 *
 * One base name (or template) drives every format of a record:
 *   "{GTIN}_{PRODUCT}_{SYMBOL}_{REV}" → 6285843052209_Cake_Rusk_160g_EAN-13_01
 * Windows rules are enforced because the files land on NTFS / SMB shares:
 * forbidden characters  < > : " / \ | ? *  and control characters are
 * replaced, trailing dots/spaces trimmed, reserved device names (CON, NUL,
 * COM1…) prefixed, and the name is capped so the full path stays < 260.
 */
import { SYMBOLOGIES } from '../symbologies';
import type { SymbologyId } from '../types';
import type { BatchRecord } from './types';

export const PLACEHOLDERS = ['GTIN', 'PRODUCT', 'SKU', 'SYMBOL', 'DATE', 'TIME', 'REV', 'SEQ'] as const;
export type Placeholder = typeof PLACEHOLDERS[number];

export const MAX_NAME = 150;
export const MAX_PATH = 259;
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f]/g;

/** Short symbology label for names/folders: "EAN-13", "GS1-128", "QR-Code". */
export function symbolLabel(id: SymbologyId): string {
  const name = SYMBOLOGIES[id]?.name ?? id;
  return sanitizeSegment(name.replace(/\s*\(.*?\)\s*/g, ' ').trim().replace(/\s+/g, '-')).name || id;
}

export interface NameContext {
  record: BatchRecord;
  /** 1-based position of the record within the exported selection. */
  seq: number;
  /** Total records (for {SEQ} zero padding). */
  total: number;
  at: Date;
}

function pad(n: number, w: number): string { return String(n).padStart(w, '0'); }

export function placeholderValues(ctx: NameContext): Record<Placeholder, string> {
  const r = ctx.record;
  const d = ctx.at;
  const product = (r.product ?? '').trim().replace(/\s+/g, '_');
  return {
    GTIN: (r.data ?? '').trim().replace(/[()\s]/g, ''),
    PRODUCT: product,
    SKU: (r.sku ?? '').trim().replace(/\s+/g, '_'),
    SYMBOL: symbolLabel(r.symbology),
    DATE: `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}`,
    TIME: `${pad(d.getHours(), 2)}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}`,
    REV: (r.rev ?? '').trim() ? normRev(r.rev!) : 'Rev01',
    SEQ: pad(ctx.seq, Math.max(3, String(ctx.total).length)),
  };
}

function normRev(rev: string): string {
  const t = rev.trim();
  if (/^rev/i.test(t)) return 'Rev' + t.slice(3).replace(/^[\s_-]+/, '');
  return /^\d+$/.test(t) ? `Rev${t.padStart(2, '0')}` : `Rev${t}`;
}

export interface RenderedName {
  name: string;
  /** Problems the user must fix (unknown placeholder, empty result). */
  errors: string[];
  /** Automatic repairs that were applied (shown in the preview). */
  changes: string[];
}

/** Unknown placeholders in a template (case-insensitive). */
export function unknownPlaceholders(template: string): string[] {
  const out: string[] = [];
  for (const m of template.matchAll(/\{([^{}]*)\}/g)) {
    const k = m[1].trim().toUpperCase();
    if (!(PLACEHOLDERS as readonly string[]).includes(k)) out.push(m[0]);
  }
  return out;
}

export function renderName(template: string, ctx: NameContext): RenderedName {
  const errors: string[] = [];
  const changes: string[] = [];
  const unknown = unknownPlaceholders(template);
  if (unknown.length) errors.push(`Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Use ${PLACEHOLDERS.map((p) => `{${p}}`).join(' ')}.`);
  const vals = placeholderValues(ctx);
  let raw = template.replace(/\{([^{}]*)\}/g, (m, k: string) => {
    const key = k.trim().toUpperCase() as Placeholder;
    return key in vals ? vals[key] : m;
  });
  // Empty placeholders leave doubled separators ("A__B", "_B"): collapse them.
  const collapsed = raw.replace(/([_\-. ])\1+/g, '$1').replace(/^[_\-. ]+|[_\-. ]+$/g, '');
  if (collapsed !== raw && /\{/.test(template)) changes.push('Empty placeholder values removed from the name.');
  raw = collapsed;
  const s = sanitizeSegment(raw);
  changes.push(...s.changes);
  if (!s.name) errors.push('The file name is empty — enter a base filename or a template.');
  return { name: s.name, errors, changes };
}

/** Makes one path segment (file or folder name) valid on Windows. */
export function sanitizeSegment(input: string): { name: string; changes: string[] } {
  const changes: string[] = [];
  let n = input.normalize('NFC');
  const replaced = n.replace(FORBIDDEN, '_');
  if (replaced !== n) changes.push('Invalid characters (< > : " / \\ | ? *) replaced with "_".');
  n = replaced;
  const trimmed = n.replace(/[. ]+$/g, '').replace(/^\s+/, '');
  if (trimmed !== n) changes.push('Trailing dots/spaces removed (not allowed on Windows).');
  n = trimmed;
  if (RESERVED.test(n)) { n = `_${n}`; changes.push('Reserved Windows device name prefixed with "_".'); }
  if (Array.from(n).length > MAX_NAME) { n = Array.from(n).slice(0, MAX_NAME).join('').replace(/[. ]+$/g, ''); changes.push(`Name shortened to ${MAX_NAME} characters.`); }
  return { name: n, changes };
}

/** Validates a base name typed by the user without rewriting it (for inline feedback). */
export function validateBaseName(template: string): { ok: boolean; messages: string[] } {
  const messages: string[] = [];
  const unknown = unknownPlaceholders(template);
  if (unknown.length) messages.push(`Unknown placeholder: ${unknown.join(', ')}`);
  const literal = template.replace(/\{[^{}]*\}/g, '');
  const bad = Array.from(new Set(literal.match(FORBIDDEN) ?? []));
  if (bad.length) messages.push(`Not allowed in Windows file names: ${bad.map((c) => (c.charCodeAt(0) < 32 ? `0x${c.charCodeAt(0).toString(16)}` : c)).join(' ')} (will be replaced with "_")`);
  if (!template.trim()) messages.push('Enter a base filename or a naming template.');
  if (/[. ]$/.test(template)) messages.push('Names cannot end with a dot or a space (it will be trimmed).');
  return { ok: !unknown.length && !!template.trim(), messages };
}

/** Next free "_RevNN" name: existing() tells whether a candidate base already exists. */
export function nextRevision(base: string, exists: (candidateBase: string) => boolean): string {
  const stem = base.replace(/_Rev\d{2,}$/i, '');
  for (let i = 1; i < 1000; i++) {
    const c = `${stem}_Rev${String(i).padStart(2, '0')}`;
    if (!exists(c)) return c;
  }
  throw new Error('More than 999 revisions exist for this file name.');
}

/** Next free "name (2)" style name. */
export function nextCopyName(base: string, exists: (candidateBase: string) => boolean): string {
  const stem = base.replace(/ \(\d+\)$/, '');
  for (let i = 2; i < 10000; i++) {
    const c = `${stem} (${i})`;
    if (!exists(c)) return c;
  }
  throw new Error('Too many copies of this file name.');
}
