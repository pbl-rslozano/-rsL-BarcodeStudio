/**
 * v1.3 — barcode record import (pure parts: CSV parsing, column mapping,
 * symbology names). Excel (.xlsx) cells are read by ./xlsx in the main
 * process and fed through the same mapping.
 */
import { SYMBOLOGIES } from '../symbologies';
import type { SymbologyId } from '../types';
import type { BatchRecord } from './types';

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
  data: ['gtin', 'barcode', 'data', 'code', 'ean', 'ean13', 'ean-13', 'upc', 'value', 'content', 'barcode number', 'gtin-13', 'gtin13', 'number'],
  product: ['product', 'product name', 'name', 'description', 'item', 'item name', 'productname'],
  sku: ['sku', 'item code', 'article', 'article number', 'material', 'part number', 'code sku'],
  symbology: ['symbology', 'type', 'barcode type', 'symbol', 'format'],
  rev: ['rev', 'revision', 'version'],
  addon: ['addon', 'add-on', 'supplement', 'ean-2', 'ean-5'],
  project: ['project', 'project name'],
};

const norm = (s: string) => s.toLowerCase().replace(/[_\s]+/g, ' ').trim();

/** Maps header cells to record fields; null when the first row is not a header. */
export function detectColumns(header: string[]): Partial<Record<keyof Omit<BatchRecord, 'selected' | 'importError'>, number>> | null {
  const map: Partial<Record<keyof Omit<BatchRecord, 'selected' | 'importError'>, number>> = {};
  header.forEach((h, i) => {
    const n = norm(h);
    for (const [field, names] of Object.entries(HEADERS) as Array<[keyof typeof HEADERS, string[]]>) {
      if (map[field] === undefined && names.includes(n)) { map[field] = i; break; }
    }
  });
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
  const offset = headerDetected ? 1 : 0;
  body.forEach((r, bi) => {
    const data = get(r, map!.data);
    if (!data) return;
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
      selected: true,
    });
    if (rows.numeric?.has(`${bi + offset}:${map!.data}`)) {
      const problem = numericCellProblem(data, symbology);
      if (problem) { records[records.length - 1].importError = problem; numericFlagged++; }
    }
  });
  if (rows.unterminatedQuote) warnings.push('The file ends inside a quoted field (a \" is not closed) — the last rows may have been merged into one value. Check the file.');
  if (numericFlagged) warnings.push(`${numericFlagged} row(s) hold GTINs stored as numbers in Excel that may have lost leading zeros or digits — they are marked invalid and will not be exported. Format the GTIN column as Text.`);
  if (unknownSym) warnings.push(`${unknownSym} row(s) had an unrecognised barcode type — the current type was used.`);
  if (records.length > MAX_RECORDS) {
    warnings.push(`Only the first ${MAX_RECORDS} records were imported (${records.length - MAX_RECORDS} ignored).`);
    records.length = MAX_RECORDS;
  }
  if (!headerDetected) warnings.push('No header row found — columns read as: data, product, SKU, type.');
  return { records, warnings, headerDetected };
}

/**
 * Excel stores long GTINs as numbers ("6285843052209" / "6285843052209.0" /
 * "6.285843052209E+12"): restore the digits only when they are all present.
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
