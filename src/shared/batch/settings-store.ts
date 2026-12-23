/**
 * v1.3 — persistent Batch Export Manager settings and folder utilities
 * (main process; directory injectable for tests).
 *
 * Stored as JSON in the Electron userData folder. Writes are atomic
 * (temp file + rename) so a crash never leaves a half-written settings file;
 * a corrupt file is moved aside and defaults are used.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { BemSettings, ExportPreset } from './types';
import { BEM_FORMATS, BUILTIN_PRESETS, defaultSettings, normaliseFormatConfigMap, ORG_RULES } from './defaults';

const FILE = 'batch-export-settings.json';
const MAX_RECENT = 10;

export class SettingsStore {
  constructor(private dir: string, private documentsDir: string) {}

  get file(): string { return path.join(this.dir, FILE); }

  load(): BemSettings {
    const d = defaultSettings(this.documentsDir, path.sep);
    let raw: unknown;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (err) {
      if (fs.existsSync(this.file)) { try { fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`); } catch { /* */ } }
      void err;
      return d;
    }
    return normaliseSettings(raw, d);
  }

  save(s: BemSettings): BemSettings {
    const clean = normaliseSettings(s, defaultSettings(this.documentsDir, path.sep));
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
    return clean;
  }

  update(patch: Partial<BemSettings>): BemSettings {
    return this.save({ ...this.load(), ...patch });
  }

  /** Records a successful export folder (recent list + last used). */
  noteUsed(folder: string, setDefault: boolean): BemSettings {
    const s = this.load();
    const recent = [folder, ...s.recentFolders.filter((f) => f.toLowerCase() !== folder.toLowerCase())].slice(0, MAX_RECENT);
    return this.save({ ...s, recentFolders: recent, lastUsed: s.rememberLast ? folder : s.lastUsed, defaultDestination: setDefault ? folder : s.defaultDestination });
  }

  restoreDefault(): BemSettings {
    const s = this.load();
    return this.save({ ...s, defaultDestination: s.originalDefault });
  }

  /** Folder the manager opens with: last used (if remembered and still present) → default. */
  initialFolder(s = this.load()): string {
    if (s.rememberLast && s.lastUsed && fs.existsSync(s.lastUsed)) return s.lastUsed;
    return s.defaultDestination;
  }
}

export function normaliseSettings(raw: unknown, d: BemSettings): BemSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<BemSettings>;
  const str = (v: unknown, f: string) => (typeof v === 'string' && v.trim() ? v : f);
  const bool = (v: unknown, f: boolean) => (typeof v === 'boolean' ? v : f);
  const orgIds = new Set(ORG_RULES.map((o) => o.id));
  return {
    ...d,
    defaultDestination: str(r.defaultDestination, d.defaultDestination),
    originalDefault: d.originalDefault,
    lastUsed: typeof r.lastUsed === 'string' ? r.lastUsed : null,
    rememberLast: bool(r.rememberLast, d.rememberLast),
    recentFolders: Array.isArray(r.recentFolders) ? r.recentFolders.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [],
    template: typeof r.template === 'string' ? r.template : d.template,
    formats: Array.isArray(r.formats) ? BEM_FORMATS.filter((f) => (r.formats as string[]).includes(f)) : d.formats,
    formatConfig: normaliseFormatConfigMap(r.formatConfig),
    organize: Array.isArray(r.organize) ? (r.organize.filter((x) => orgIds.has(x)) as BemSettings['organize']) : d.organize,
    conflictPolicy: (['ask', 'overwrite', 'skip', 'rename', 'revision'] as const).includes(r.conflictPolicy as 'ask') ? r.conflictPolicy! : d.conflictPolicy,
    validate: bool(r.validate, d.validate),
    verifyFiles: bool(r.verifyFiles, d.verifyFiles),
    zip: bool(r.zip, d.zip),
    summary: { csv: bool(r.summary?.csv, d.summary.csv), json: bool(r.summary?.json, d.summary.json) },
    overrides: r.overrides && typeof r.overrides === 'object' ? r.overrides : {},
    customPresets: Array.isArray(r.customPresets) ? r.customPresets.map((p) => normalisePreset(p)).filter((p): p is ExportPreset => !!p) : [],
    activePresetId: typeof r.activePresetId === 'string' ? r.activePresetId : null,
    projectName: typeof r.projectName === 'string' ? r.projectName : '',
  };
}

/** Validates an imported / stored preset; returns null when unusable. */
export function normalisePreset(raw: unknown): ExportPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<ExportPreset>;
  if (typeof p.name !== 'string' || !p.name.trim()) return null;
  const base = BUILTIN_PRESETS[BUILTIN_PRESETS.length - 1];
  const orgIds = new Set(ORG_RULES.map((o) => o.id));
  return {
    id: typeof p.id === 'string' && p.id && !BUILTIN_PRESETS.some((b) => b.id === p.id) ? p.id : `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: p.name.trim().slice(0, 80),
    description: typeof p.description === 'string' ? p.description.slice(0, 300) : undefined,
    builtIn: false,
    formats: Array.isArray(p.formats) ? BEM_FORMATS.filter((f) => (p.formats as string[]).includes(f)) : base.formats,
    formatConfig: normaliseFormatConfigMap(p.formatConfig),
    template: typeof p.template === 'string' ? p.template : base.template,
    organize: Array.isArray(p.organize) ? (p.organize.filter((x) => orgIds.has(x)) as ExportPreset['organize']) : [],
    conflictPolicy: (['ask', 'overwrite', 'skip', 'rename', 'revision'] as const).includes(p.conflictPolicy as 'ask') ? p.conflictPolicy! : 'revision',
    zip: !!p.zip,
    summary: { csv: !!p.summary?.csv, json: !!p.summary?.json },
    validate: p.validate !== false,
    verifyFiles: p.verifyFiles !== false,
    overrides: p.overrides && typeof p.overrides === 'object' ? p.overrides : {},
  };
}

/** Accessibility + write-permission test for a destination folder. */
export function checkFolder(folder: string): { ok: boolean; exists: boolean; writable: boolean; message: string } {
  if (!folder || !path.isAbsolute(folder)) return { ok: false, exists: false, writable: false, message: `Enter a complete folder path (for example ${process.platform === 'win32' ? 'D:\\Barcode Library' : '/home/you/Barcode Library'}).` };
  let exists = false;
  try { exists = fs.statSync(folder).isDirectory(); } catch { exists = false; }
  if (!exists) {
    // Can it be created? Walk up to the nearest existing parent.
    let p = path.dirname(folder);
    while (p && !fs.existsSync(p) && path.dirname(p) !== p) p = path.dirname(p);
    if (!fs.existsSync(p)) return { ok: false, exists: false, writable: false, message: 'The drive or network location is not available. Reconnect it or choose another folder.' };
    if (!fs.statSync(p).isDirectory()) return { ok: false, exists: false, writable: false, message: `The folder cannot be created because ${p} is a file, not a folder.` };
    try { fs.accessSync(p, fs.constants.W_OK); } catch { return { ok: false, exists: false, writable: false, message: `The folder does not exist and cannot be created in ${p} (no write permission).` }; }
    return { ok: true, exists: false, writable: true, message: 'The folder does not exist yet — it will be created when you export.' };
  }
  const probe = path.join(folder, `.rsl-write-test-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (err) {
    return { ok: false, exists: true, writable: false, message: `No write permission in this folder (${(err as NodeJS.ErrnoException).code ?? 'error'}). Choose another folder or ask your administrator.` };
  }
  return { ok: true, exists: true, writable: true, message: 'Folder is accessible and writable.' };
}

/** Creates a sub-folder (validated name) and returns its path. */
export function createSubfolder(parent: string, name: string): string {
  const clean = name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '');
  if (!clean) throw new Error('Enter a folder name.');
  const p = path.join(parent, clean);
  fs.mkdirSync(p, { recursive: true });
  return p;
}
