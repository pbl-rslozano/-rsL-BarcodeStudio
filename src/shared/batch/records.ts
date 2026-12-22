/**
 * v1.3 — barcode record import (pure parts: CSV parsing, column mapping,
 * symbology names). Excel (.xlsx) cells are read by ./xlsx in the main
 * process and fed through the same mapping.
 */
import { SYMBOLOGIES } from '../symbologies';
import type { SymbologyId } from '../types';
import type { BatchRecord } from './types';
import { approvedGtin14, isApprovalTextType, supportsApproval } from '../approval';

export const MAX_RECORDS = 5000;

/** RFC 4180 CSV with delimiter auto-detection (, ; tab) and BOM handling. */
export function parseCsv(text: string): SheetRows {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => ({ d, n: countOutsideQuotes(firstLine, d) }));
  const delim = counts.sort((a, b) => b.n - a.n)[0].n > 0 ? counts[0].d : ',';
  const rows: SheetRows = [];
  let row: string[] = [], field = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== '')) rows.push(row);
  if (q) rows.unterminatedQuote = true;
  return rows;
}

function countOutsideQuotes(line: string, d: string): number {
  let n = 0, q = false;
  for (const c of line) { if (c === '"') q = !q; else if (c === d && !q) n++; }
  return n;
}

const HEADERS: Record<keyof Omit<BatchRecord, 'selected' | 'importError'>, string[]> = {
  // Only as a second choice (see DATA_FALLBACK): gtin-8/12/14, upc-a, itf-14…
  data: ['gtin', 'barcode', 'data', 'code', 'ean', 'ean13', 'ean-13', 'upc', 'value', 'content', 'barcode number', 'gtin-13', 'gtin13', 'number'],
  product: ['product', 'product name', 'name', 'description', 'item', 'item name', 'productname'],
  sku: ['sku', 'item code', 'article', 'article number', 'material', 'part number', 'code sku'],
  symbology: ['symbology', 'type', 'barcode type', 'symbol', 'format'],
  rev: ['rev', 'revision', 'version'],
  addon: ['addon', 'add-on', 'supplement', 'ean-2', 'ean-5'],
  project: ['project', 'project name'],
  variant: ['variant', 'product variant', 'flavour', 'flavor', 'size'],
  approved: ['approved number', 'approved gtin', 'approved upc', 'approved ean', 'approved barcode', 'approved no', 'approved no.', 'approved gtin-12', 'approved gtin-13', 'approved gtin-14', 'approved upc-a', 'approved ean13', 'approved ean-13', 'approved code', 'approved isbn', 'approved issn', 'approved barcode number', 'الرقم المعتمد'],
  approvalSource: ['approval source', 'approved source', 'record source', 'master record'],
};

/** Barcode columns named after a type; used only when no name in HEADERS.data is present. */
const DATA_FALLBACK = ['gtin-12', 'gtin12', 'gtin-14', 'gtin14', 'gtin-8', 'gtin8', 'upc-a', 'upca', 'upc-e', 'upce', 'ean-8', 'ean8', 'itf-14', 'itf14', 'isbn', 'issn'];

const norm = (s: string) => s.toLowerCase().replace(/[_\s]+/g, ' ').trim();

/** Maps header cells to record fields; null when the first row is not a header. */
export function detectColumns(header: string[]): Partial<Record<keyof Omit<BatchRecord, 'selected' | 'importError'>, number>> | null {
  const map: Partial<Record<keyof Omit<BatchRecord, 'selected' | 'importError'>, number>> = {};
  // A row that holds a full product number is data, even if another cell says "UPC-A".
  if (header.some((h) => /^\d{8,}$/.test((h ?? '').trim()))) return null;
  header.forEach((h, i) => {
    const n = norm(h);
    for (const [field, names] of Object.entries(HEADERS) as Array<[keyof typeof HEADERS, string[]]>) {
      if (map[field] === undefined && names.includes(n)) { map[field] = i; break; }
    }
  });
  if (map.data === undefined) {
    const i = header.findIndex((h) => DATA_FALLBACK.includes(norm(h)));
    if (i >= 0) map.data = i;
  }
  return map.data !== undefined ? map : null;
}

/** Resolves "EAN-13", "ean13", "QR Code", "GS1-128", "Code 128"… to an id. */
export function resolveSymbology(name: string | undefined, fallback: SymbologyId): SymbologyId {
  if (!name || !name.trim()) return fallback;
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [id, s] of Object.entries(SYMBOLOGIES)) {
    if (id.replace(/[^a-z0-9]/g, '') === n) return id as SymbologyId;
    const sn = s.name.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');
    if (sn === n) return id as SymbologyId;
  }
  const aliases: Record<string, SymbologyId> = { qr: 'qrcode', qrcode: 'qrcode', ean: 'ean13', upc: 'upca', gs1128: 'gs1-128', ucc128: 'gs1-128', ean128: 'gs1-128', itf: 'itf14', dm: 'datamatrix', gs1dm: 'gs1datamatrix', code128: 'code128', code39: 'code39', i2of5: 'inter2of5', interleaved2of5: 'inter2of5', sscc: 'sscc18' };
  return aliases[n] ?? fallback;
}

export interface ImportResult { records: BatchRecord[]; warnings: string[]; headerDetected: boolean }

/**
 * Converts table rows to records. With a header row columns are matched by
 * name; without one, column 1 = data, 2 = product, 3 = SKU, 4 = symbology.
 */
/** Rows of a sheet; `numeric` holds "row:col" of cells Excel stored as numbers. */
export type SheetRows = string[][] & { numeric?: Set<string>; unterminatedQuote?: boolean };

export function rowsToRecords(rows: SheetRows, fallback: SymbologyId): ImportResult {
  const warnings: string[] = [];
  if (rows.length === 0) return { records: [], warnings: ['The file contains no rows.'], headerDetected: false };
  let map = detectColumns(rows[0]);
  const headerDetected = !!map;
  const body = headerDetected ? rows.slice(1) : rows;
  if (!map) map = { data: 0, product: 1, sku: 2, symbology: 3 };
  const get = (r: string[], i: number | undefined) => (i === undefined ? '' : (r[i] ?? '').toString().trim());
  const records: BatchRecord[] = [];
  let unknownSym = 0;
  let numericFlagged = 0;
  let approvedTextNumeric = 0;
  let approvedNoData = 0;
  const offset = headerDetected ? 1 : 0;
  body.forEach((r, bi) => {
    const data = get(r, map!.data);
    if (!data) { if (get(r, map!.approved)) approvedNoData++; return; }
    const symName = get(r, map!.symbology);
    const symbology = resolveSymbology(symName, fallback);
    if (symName && symbology === fallback && resolveSymbology(symName, 'code128') !== fallback && fallback !== 'code128') unknownSym++;
    records.push({
      data, symbology,
      product: get(r, map!.product) || undefined,
      sku: get(r, map!.sku) || undefined,
      rev: get(r, map!.rev) || undefined,
      addon: get(r, map!.addon) || undefined,
      project: get(r, map!.project) || undefined,
      variant: get(r, map!.variant) || undefined,
      approved: get(r, map!.approved) || undefined,
      approvalSource: get(r, map!.approvalSource) || undefined,
      selected: true,
    });
    if (rows.numeric?.has(`${bi + offset}:${map!.data}`)) {
      const problem = numericCellProblem(data, symbology);
      if (problem) { records[records.length - 1].importError = problem; numericFlagged++; }
    }
    if (map!.approved !== undefined && isApprovalTextType(symbology) && rows.numeric?.has(`${bi + offset}:${map!.approved}`)) approvedTextNumeric++;
  });
  if (rows.unterminatedQuote) warnings.push('The file ends inside a quoted field (a \" is not closed) — the last rows may have been merged into one value. Check the file.');
  if (numericFlagged) warnings.push(`${numericFlagged} row(s) hold GTINs stored as numbers in Excel that may have lost leading zeros or digits — they are marked invalid and will not be exported. Format the GTIN column as Text.`);
  if (unknownSym) warnings.push(`${unknownSym} row(s) had an unrecognised barcode type — the current type was used.`);
  warnings.push(...approvalWarnings(rows[0], headerDetected ? map : null, records));
  if (approvedNoData) warnings.push(`${approvedNoData} row(s) with an approved number have no barcode number and were not imported.`);
  if (approvedTextNumeric) warnings.push(`${approvedTextNumeric} approved number(s) are stored as numbers in Excel and may have lost leading zeros. Format the column as Text in Excel.`);
  if (records.length > MAX_RECORDS) {
    warnings.push(`Only the first ${MAX_RECORDS} records were imported (${records.length - MAX_RECORDS} ignored).`);
    records.length = MAX_RECORDS;
  }
  if (!headerDetected) warnings.push('No header row found — columns read as: data, product, SKU, type.');
  return { records, warnings, headerDetected };
}

/** Everything about the approved-number columns that must not pass silently. */
function approvalWarnings(header: string[], map: ReturnType<typeof detectColumns>, records: BatchRecord[]): string[] {
  const out: string[] = [];
  const used = new Set(Object.values(map ?? {}));
  header.forEach((h, i) => {
    const n = norm(h);
    const looksApproved = (/approv|master|معتمد/.test(n) && !/\b(by|date|on|status|carton|case|outer|pallet)\b/.test(n))
      || /^(reference|correct|expected)\b.*(gtin|upc|ean|barcode|number|code)/.test(n);
    if (!used.has(i) && looksApproved) {
      out.push(`Column "${h.trim()}" was not recognised. If it holds approved numbers, they are NOT checked; name it "Approved number" to compare them${map ? '' : ' and name the barcode column "GTIN"'}.`);
    }
  });
  if (!map) return out;
  if (map.approved === undefined) {
    if (records.some((r) => /^\d{8,14}$/.test(r.approvalSource ?? ''))) {
      out.push(`Column "${header[map.approvalSource!].trim()}" holds numbers but is read as the record source, so they are NOT checked. If they are approved numbers, name it "Approved number".`);
    }
    return out;
  }
  const blank = records.filter((r) => !r.approved).length;
  if (blank) out.push(`${blank} row(s) have no approved number and will be exported as "not checked".`);
  const unsupported = records.filter((r) => r.approved && !supportsApproval(r.symbology)).length;
  if (unsupported) out.push(`${unsupported} row(s) have an approved number that was not compared: not supported for this barcode type.`);
  // The approved record itself may hold a reused number.
  const byNumber = new Map<string, { names: Set<string>; number: string }>();
  records.forEach((r) => {
    const name = [r.product, r.variant].map((x) => (x ?? '').toLowerCase()).join('|');
    if (!r.approved || name === '|') return;
    const g = approvedGtin14(r.symbology, r.approved);
    const key = 'key' in g ? g.key : r.approved;
    const e = byNumber.get(key) ?? { names: new Set<string>(), number: r.approved };
    e.names.add(name);
    byNumber.set(key, e);
  });
  const reused = Array.from(byNumber.values()).filter((e) => e.names.size > 1);
  for (const e of reused.slice(0, 5)) {
    out.push(`Approved number ${e.number} is used for ${e.names.size} different products or variants. Check the product record.`);
  }
  if (reused.length > 5) out.push(`${reused.length - 5} more approved number(s) are used for different products or variants.`);
  return out;
}

/**
 * Excel stores long GTINs as numbers ("9520002000019" / "9520002000019.0" /
 * "9.520002000019E+12"): restore the digits only when they are all present.
 * Never pads with zeros — a shortened value stays as it is and fails validation.
 */
export function excelCellToText(v: string): string {
  const t = v.trim();
  if (/^\d+\.0+$/.test(t)) return t.replace(/\.0+$/, '');
  const m = /^(\d)(?:\.(\d+))?[eE]\+?(\d+)$/.exec(t);
  if (m) {
    const digits = m[1] + (m[2] ?? '');
    const exp = parseInt(m[3], 10);
    if (exp === digits.length - 1) return digits;
  }
  return t;
}

/** Fixed data lengths (including the check digit) of the GS1 numeric types. */
const FIXED_LENGTH: Partial<Record<SymbologyId, number>> = { ean13: 13, upca: 12, ean8: 8, itf14: 14, ean14: 14, sscc18: 18, isbn: 13 };

/**
 * A value that Excel stored as a number may have lost leading zeros or digits
 * beyond 15. Such rows are flagged (never "repaired" with a computed check digit,
 * which would produce a different but valid GTIN).
 */
export function numericCellProblem(data: string, symbology: SymbologyId): string | null {
  const fix = 'Format the column as Text in Excel and type the full number, then import again.';
  if (!/^\d+$/.test(data)) return `Excel stored this number in a shortened form (${data}). ${fix}`;
  if (data.replace(/^0+/, '').length > 15) return `Excel keeps only 15 significant digits; this ${data.length}-digit number may have been changed. ${fix}`;
  const L = FIXED_LENGTH[symbology];
  if (L && data.length !== L) return `${data.length} digits in a number cell; ${SYMBOLOGY_NAMES[symbology] ?? symbology} needs ${L} including the check digit (leading zeros are lost in number cells). ${fix}`;
  return null;
}
const SYMBOLOGY_NAMES: Partial<Record<SymbologyId, string>> = { ean13: 'EAN-13', upca: 'UPC-A', ean8: 'EAN-8', itf14: 'ITF-14', ean14: 'EAN-14', sscc18: 'SSCC-18', isbn: 'ISBN' };
