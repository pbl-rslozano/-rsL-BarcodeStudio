/**
 * v1.3 — Excel Open XML (.xlsx) reader for record import (main process).
 * Reads the first worksheet: shared strings, inline strings, numbers and
 * booleans. Legacy binary .xls is not supported (save as .xlsx or .csv).
 */
import { readZip } from './zip';
import { excelCellToText, type SheetRows } from './records';

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');

function textOf(xml: string): string {
  return Array.from(xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)).map((m) => unxml(m[1])).join('');
}

function colIndex(ref: string): number {
  const letters = /^([A-Z]+)/.exec(ref)?.[1] ?? 'A';
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(buf: Buffer): string[][] {
  if (buf.subarray(0, 4).toString('hex') === 'd0cf11e0') throw new Error('This is a legacy .xls workbook. Save it as .xlsx or .csv and import again.');
  const files = readZip(buf);
  const wb = files.get('xl/workbook.xml')?.toString('utf8');
  if (!wb) throw new Error('Not an Excel workbook (xl/workbook.xml missing).');
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const firstSheet = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  let target = 'worksheets/sheet1.xml';
  if (firstSheet) {
    const rel = new RegExp(`<Relationship\\b[^>]*\\bId="${firstSheet}"[^>]*\\bTarget="([^"]+)"`).exec(rels)
      ?? new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${firstSheet}"`).exec(rels);
    if (rel) target = rel[1].replace(/^\/?xl\//, '');
  }
  const sheet = files.get(`xl/${target}`)?.toString('utf8');
  if (!sheet) throw new Error(`Worksheet ${target} not found in the workbook.`);
  const sst = files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  const strings = Array.from(sst.matchAll(/<si>([\s\S]*?)<\/si>/g)).map((m) => textOf(m[1]));
  const rows: SheetRows = [];
  rows.numeric = new Set<string>();
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    const numCols: number[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /\bt="(\w+)"/.exec(attrs)?.[1] ?? 'n';
      const inner = cm[2] ?? '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val = '';
      if (type === 's' && v !== undefined) val = strings[parseInt(v, 10)] ?? '';
      else if (type === 'inlineStr') val = textOf(inner);
      else if (type === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) val = type === 'str' ? unxml(v) : excelCellToText(unxml(v));
      const idx = ref ? colIndex(ref) : row.length;
      while (row.length < idx) row.push('');
      row[idx] = val;
      if (type === 'n' && v !== undefined) numCols.push(idx);
    }
    if (row.some((c) => c.trim() !== '')) {
      for (const c of numCols) rows.numeric.add(`${rows.length}:${c}`);
      rows.push(row);
    }
  }
  return rows;
}
