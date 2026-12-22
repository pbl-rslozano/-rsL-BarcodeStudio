/**
 * v1.3 — Batch Export Manager shared types (renderer + main + tests).
 */
import type { ColorMode, ExportFormatId, Rotation, SymbologyId } from '../types';

export type BemFormat = ExportFormatId;

/** Per-format export parameters (each format is configured independently). */
export interface FormatConfig {
  /** Raster resolution (PNG/JPEG/TIFF/BMP). */
  dpi: number;
  colorMode: ColorMode;
  background: 'white' | 'transparent' | 'custom';
  /** #RRGGBB when background = custom. */
  customBg: string;
  rotation: Rotation;
  /** JPEG quality 10–100. */
  jpegQuality: number;
  /** PNG zlib level 0–9. */
  pngCompression: number;
  tiffCompression: 'packbits' | 'none';
  /** Vector formats: outlined text instead of editable text. */
  outlineText: boolean;
  /** 'barcode' = artwork incl. quiet zones only; 'canvas' = add canvasMarginMm around it. */
  boundary: 'barcode' | 'canvas';
  canvasMarginMm: number;
}

export type FormatConfigMap = Record<BemFormat, FormatConfig>;

/** One barcode record (row) of a batch. */
export interface BatchRecord {
  /** Data to encode (GTIN / payload). */
  data: string;
  symbology: SymbologyId;
  product?: string;
  sku?: string;
  /** Revision label used by {REV} (e.g. "01" or "A"). */
  rev?: string;
  /** EAN-2 / EAN-5 add-on (retail types). */
  addon?: string;
  project?: string;
  /** Exact product variant (flavour, size, language…). */
  variant?: string;
  /** Number from the approved product record; compared with `data`, never derived from it. */
  approved?: string;
  /** Where the approved number came from (record name and version). */
  approvalSource?: string;
  /** Unselected records stay in the list but are not exported. */
  selected?: boolean;
  /** Set by the importer when the cell could not be read faithfully (never exported). */
  importError?: string;
}

export type OrgRule = 'symbology' | 'product' | 'gtin' | 'sku' | 'date' | 'format' | 'project' | 'record';
export type ConflictAction = 'overwrite' | 'skip' | 'rename' | 'revision';
export type ConflictPolicy = ConflictAction | 'ask';

/** Symbol-level options applied to every record (override the type defaults). */
export interface SymbolOverrides {
  showText?: boolean;
  /** Quiet zone in modules; applied only when ≥ the symbology minimum (validated). */
  quietZoneModules?: number;
  quietZoneRightModules?: number;
  barWidthReductionMm?: number;
  /** Magnification % (EAN/UPC: of 0.330 mm) — scales the module. */
  magnificationPercent?: number;
  moduleWidthMm?: number;
  heightMm?: number;
  fgColor?: string;
  lightMarginIndicator?: boolean;
}

export interface BatchJob {
  records: BatchRecord[];
  formats: BemFormat[];
  formatConfig: FormatConfigMap;
  /** Naming template or plain base filename (placeholders optional). */
  template: string;
  destination: string;
  organize: OrgRule[];
  conflictPolicy: ConflictPolicy;
  /** For policy 'ask': decisions keyed by planned absolute path (lower-cased). */
  decisions?: Record<string, ConflictAction>;
  /** Validate records before export (invalid records are reported, never written). */
  validate: boolean;
  /** Read every written file back and decode it (integrity engine). */
  verifyFiles: boolean;
  zip: boolean;
  /** Write the batch summary report. */
  summary: { csv: boolean; json: boolean };
  overrides: SymbolOverrides;
  projectName?: string;
  /** Restrict to a subset (retry): `${recordIndex}:${format}` keys. */
  only?: string[];
  /** Generation timestamp used for {DATE}/{TIME} (ISO); defaults to now. */
  at?: string;
}

export type FileStatus = 'pending' | 'written' | 'skipped' | 'failed' | 'cancelled' | 'invalid';

export interface PlannedFile {
  key: string;            // `${recordIndex}:${format}`
  recordIndex: number;
  format: BemFormat;
  dir: string;
  baseName: string;
  path: string;           // planned path (before conflict resolution)
  exists: boolean;        // a file already exists at `path`
  dupInBatch: boolean;    // another planned file had the same name (auto-suffixed)
}

export interface PlanResult {
  files: PlannedFile[];
  recordIssues: Array<{ recordIndex: number; errors: string[]; warnings: string[] }>;
  nameIssues: string[];
  conflicts: number;
  expectedFiles: number;
  validRecords: number;
  selectedRecords: number;
}

export interface FileResult {
  key: string;
  recordIndex: number;
  format: BemFormat;
  status: FileStatus;
  path?: string;
  bytes?: number;
  action?: ConflictAction | 'new';
  error?: string;
  notes?: string[];
  integrity?: { ok: boolean; checks: Array<{ name: string; ok: boolean; detail: string }>; decoded: string | null; decodeAvailable: boolean };
}

export interface JobProgress {
  done: number;
  total: number;
  current?: string;
  file?: FileResult;
  phase: 'export' | 'zip' | 'summary' | 'done' | 'cancelled';
}

export interface JobResult {
  ok: boolean;
  cancelled: boolean;
  files: FileResult[];
  records: Array<{ recordIndex: number; data: string; ok: boolean; errors: string[] }>;
  zipPath?: string;
  summaryPaths: string[];
  destination: string;
  startedAt: string;
  finishedAt: string;
  error?: string;
}

/** A saved export profile. */
export interface ExportPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  description?: string;
  formats: BemFormat[];
  formatConfig: FormatConfigMap;
  template: string;
  organize: OrgRule[];
  conflictPolicy: ConflictPolicy;
  zip: boolean;
  summary: { csv: boolean; json: boolean };
  validate: boolean;
  verifyFiles: boolean;
  overrides: SymbolOverrides;
}

/** Persistent settings (userData/batch-export-settings.json). */
export interface BemSettings {
  schema: 'rsl-barcode-studio/batch-export-settings';
  version: 1;
  defaultDestination: string;
  /** The factory default (Documents\Barcode Library) — "Restore default". */
  originalDefault: string;
  lastUsed: string | null;
  rememberLast: boolean;
  recentFolders: string[];
  template: string;
  formats: BemFormat[];
  formatConfig: FormatConfigMap;
  organize: OrgRule[];
  conflictPolicy: ConflictPolicy;
  validate: boolean;
  verifyFiles: boolean;
  zip: boolean;
  summary: { csv: boolean; json: boolean };
  overrides: SymbolOverrides;
  customPresets: ExportPreset[];
  activePresetId: string | null;
  projectName: string;
}
