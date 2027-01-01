/** Reads record files (CSV, Excel) and preset files for the Batch Export Manager. Every shell uses this. */
import type { SymbologyId } from '../types';
import type { ExportPreset } from './types';
import { parseCsv, rowsToRecords } from './records';
import { normalisePreset } from './settings-store';
import { readXlsx } from './xlsx';

export const MAX_RECORD_FILE = 20 * 1024 * 1024;

export function readRecordFile(name: string, buf: Buffer, fallback: SymbologyId): ReturnType<typeof rowsToRecords> {
  const excel = /\.xlsx$/i.test(name) || buf.subarray(0, 2).toString('latin1') === 'PK' || buf.subarray(0, 4).toString('hex') === 'd0cf11e0';
  return rowsToRecords(excel ? readXlsx(buf) : parseCsv(buf.toString('utf8')), fallback);
}

export function presetFileText(preset: ExportPreset): string {
  return JSON.stringify({ schema: 'rsl-barcode-studio/export-preset', version: 1, preset: normalisePreset(preset) }, null, 2);
}

/** Throws when the text is not JSON; `invalid` counts entries that are not presets. */
export function readPresetFile(text: string): { presets: ExportPreset[]; invalid: number } {
  const j = JSON.parse(text);
  const list: unknown[] = Array.isArray(j) ? j : j?.preset ? [j.preset] : Array.isArray(j?.presets) ? j.presets : [j];
  const presets: ExportPreset[] = [];
  let invalid = 0;
  for (const p of list) {
    const n = normalisePreset(p);
    if (n) presets.push({ ...n, id: `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` });
    else invalid++;
  }
  return { presets, invalid };
}
