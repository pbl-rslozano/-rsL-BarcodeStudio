/**
 * Shared type definitions for rsL Barcode Studio.
 * These types are used by the main process, the renderer, and the tests.
 */

/** Symbology identifiers (match bwip-js encoder names). */
export type SymbologyId =
  | 'ean13'
  | 'ean8'
  | 'upca'
  | 'upce'
  | 'isbn'
  | 'issn'
  | 'itf14'
  | 'ean14'
  | 'sscc18'
  | 'gs1-128'
  | 'databaromni'
  | 'databarstacked'
  | 'databarlimited'
  | 'databarexpanded'
  | 'code128'
  | 'code39'
  | 'code93'
  | 'code11'
  | 'codabar'
  | 'codabarr'
  | 'inter2of5'
  | 'code25'
  | 'matrix2of5'
  | 'msi'
  | 'code16k'
  | 'code32'
  | 'identcode'
  | 'leitcode'
  | 'pharmacode'
  | 'pharmacode2'
  | 'postnet'
  | 'planet'
  | 'royalmail'
  | 'qrcode'
  | 'datamatrix'
  | 'gs1datamatrix'
  | 'pdf417'
  | 'aztec';

export type SymbologyCategory = 'retail' | 'logistics' | 'linear' | 'postal' | '2d';

/** Export format identifiers. */
export type ExportFormatId =
  | 'ai'    // Adobe Illustrator via Illustrator-compatible PDF-based workflow
  | 'svg'
  | 'pdf'
  | 'eps'
  | 'dxf'
  | 'png'
  | 'jpeg'
  | 'tiff'
  | 'bmp';   // v1.3: Windows bitmap (24-bit BI_RGB, legacy systems)

/** v1.3: colour model written to the file. */
export type ColorMode = 'rgb' | 'cmyk' | 'grayscale' | 'monochrome';
/** v1.3: clockwise artwork rotation in degrees. */
export type Rotation = 0 | 90 | 180 | 270;

export interface ValidationIssue {
  /** Machine-readable code, e.g. "EAN13_LENGTH". */
  code: string;
  /** Plain-language message for the user. */
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  /** Canonical string that will actually be encoded (never different from user data except explicit check digit auto-add). */
  encodedData: string;
  /** If a check digit was added automatically, this is it (single character / digits). */
  addedCheckDigit?: string;
  /** Human-friendly description of the check digit handling. */
  checkDigitNote?: string;
  /** For GS1: parsed AIs, keyed by AI. */
  gs1Elements?: Gs1Element[];
  /** v1.2: validated EAN-2/EAN-5 add-on digits (merged into options.addon for geometry). */
  addon?: string;
  /** v1.2: GS1 prefix classification (EAN/UPC family). */
  prefixInfo?: { prefix: string; label: string; kind: 'info' | 'warning' };
}

export interface Gs1Element {
  ai: string;
  value: string;
  title: string;
  fixedLength: boolean;
}

/** Per-symbology adjustable options (all optional from UI perspective). */
export interface BarcodeOptions {
  /** Desired module (narrow bar / dark cell) width in millimetres. */
  moduleWidthMm: number;
  /** Bar height in millimetres (linear symbologies). */
  heightMm: number;
  /** Quiet zone in modules (each side, left/right). Overrides only if >= minimum. */
  quietZoneModules: number;
  /** Top/bottom quiet zone in modules. */
  quietZoneTopBottomModules: number;
  /** Foreground (bar) colour, #RRGGBB. */
  fgColor: string;
  /** Background colour, #RRGGBB (raster/vector backgrounds). */
  bgColor: string;
  /** Show human-readable text (linear symbologies). */
  showText: boolean;
  /** Human-readable text size in millimetres (cap height approximated by font size). */
  textHeightMm: number;
  /** QR / PDF417 / DataMatrix error correction. */
  ecLevel?: 'L' | 'M' | 'Q' | 'H';       // QR
  ecLevelPdf417?: number;                 // 0..8
  ecLevelDataMatrix?: number;             // 0..8 (ECC200)
  /** PDF417 layout */
  pdf417Columns?: number;                 // 0 = auto
  pdf417Rows?: number;                    // 0 = auto
  /** DataMatrix shape preference: square or rectangular. */
  dataMatrixRectangular?: boolean;
  /** Code 39: include/validate MOD43 check character. */
  code39Check?: boolean;
  /** Generic optional check digit toggle (Code 11, 2-of-5 family, MSI). */
  optionalCheckDigit?: boolean;
  /** Aztec: error correction in percent of codewords (10–90). */
  aztecEcPercent?: number;
  /** Strict check-digit mode: validate user-supplied check digit instead of auto-adding. */
  validateCheckDigit: boolean;
  /** ITF-14 bearer-bar handling is built into the symbology; show text toggle still applies. */
  /* ---- v1.2 retail (EAN/UPC) options ---- */
  /** EAN-2 / EAN-5 add-on digits (EAN-13, ISBN, ISSN, UPC-A, UPC-E). Empty/undefined = none. */
  addon?: string;
  /** Gap between main symbol and add-on, in modules (GS1: 7–12X). Default 9. */
  addonGapModules?: number;
  /** Right quiet zone in modules when different from the left (EAN-13: 11X left / 7X right). */
  quietZoneRightModules?: number;
  /** Print the light margin indicator ">" (and "<" for EAN-8) in the quiet zones. */
  lightMarginIndicator?: boolean;
  /** Bar width reduction for print gain, mm (applied to every dark bar). 0 = none. */
  barWidthReductionMm?: number;
}

/** A single dark bar/box in module coordinates. */
export interface Rect {
  x: number; // in modules (2D) or fractional modules (linear), origin at left edge of left quiet zone
  y: number;
  w: number;
  h: number;
}

/** A human-readable text segment placed relative to the barcode. */
export interface TextSegment {
  x: number;
  y: number;          // baseline y in module units (positive = downward, origin top-left)
  text: string;
  /** Approximate glyph advance per character, in modules (for centering decisions). */
  charWidthModules: number;
  fontSizeModules: number;
  align: 'left' | 'center' | 'right';
}

/** Geometry computed once from validated data; every exporter consumes this. */
export interface BarcodeGeometry {
  symbology: SymbologyId;
  /** 1 = linear (bars), 2 = matrix (2D modules). */
  kind: 1 | 2;
  /** Width of the encoded symbol itself (excluding quiet zones), in modules. */
  symbolWidthModules: number;
  /** Height of the symbol itself, in modules (linear: bar height in module units = heightMm / moduleWidthMm). */
  symbolHeightModules: number;
  /** Dark shapes to draw. For linear: bars from baseline. For 2D: dark modules. */
  dark: Rect[];
  /** Light shapes that must be forced white (e.g. under-cut guard bars for EAN text windows). */
  light: Rect[];
  /** Human-readable text segments (empty when showText=false or 2D). */
  text: TextSegment[];
  /** Effective quiet zones in modules. */
  quietLeft: number;
  quietRight: number;
  quietTop: number;
  quietBottom: number;
  /** Total incl. quiet zones. */
  totalWidthModules: number;
  totalHeightModules: number;
  /** For linear: number of modules the text row occupies below the bars (0 if none). */
  textRowModules: number;
  /** Content origin: minimum x/y of all content (bars, frame, text) in module units. */
  originXModules: number;
  originYModules: number;
  /** Which actual options produced this geometry. */
  options: BarcodeOptions;
  /** Decoded-reference of what the symbol contains (canonical encoded data). */
  encodedData: string;
}

export interface ExportSettings {
  format: ExportFormatId;
  /** Base file name without extension. */
  fileName: string;
  /** Absolute destination directory chosen by the user. */
  directory: string;
  /** Physical width of the *symbol* (excluding quiet zones) in mm — user-set scale. */
  symbolWidthMm?: number;
  /** Or explicit magnification percent (linear retail). One of the two is used. */
  magnificationPercent?: number;
  /** Raster resolution in DPI (png/jpeg/tiff). */
  dpi?: number;
  /** Background treatment for raster: transparent or solid bg colour. */
  transparentBackground?: boolean;
  /** JPEG quality 10..100. */
  jpegQuality?: number;
  /** Colour space note for TIFF: RGB. */
  /** v1.2: write vector print files (PDF/AI/EPS) in DeviceCMYK. Values 0–100 %. */
  cmyk?: boolean;
  cmykFg?: [number, number, number, number];
  cmykBg?: [number, number, number, number];
  /* ---- v1.3 Batch Export Manager settings (all optional; defaults = v1.2 behaviour) ---- */
  /** Colour model. 'cmyk' is equivalent to cmyk=true. Default 'rgb'. */
  colorMode?: ColorMode;
  /** Clockwise rotation of the whole artwork (0/90/180/270). Default 0. */
  rotation?: Rotation;
  /** Vector formats: convert human-readable text to outlined paths (no font needed). Default false. */
  outlineText?: boolean;
  /** Extra canvas margin around the artwork (outside the quiet zones), mm. 0 = barcode only. */
  canvasMarginMm?: number;
  /** PNG zlib level 0–9 (default 9). */
  pngCompression?: number;
  /** TIFF compression (default PackBits). */
  tiffCompression?: 'packbits' | 'none';
}

export interface ExportResult {
  format: ExportFormatId;
  path: string;
  bytes: number;
  /** Actual physical size written (mm) — raster is snapped to whole pixels per module. */
  physicalWidthMm?: number;
  physicalHeightMm?: number;
  pixelWidth?: number;
  pixelHeight?: number;
  /** Whole-pixel module size used (raster only). */
  pxPerModule?: number;
  notes: string[];
}

/** Versioned project file schema. */
export interface ProjectFileV1 {
  schema: 'barcode-studio/project';
  version: 1;
  createdAt: string;
  updatedAt: string;
  symbology: SymbologyId;
  data: string;
  options: BarcodeOptions;
  exportPreferences: Partial<ExportSettings>;
}

/** One entry in a batch generation run (1–20 barcodes at once). */
export interface BatchItem {
  symbology: SymbologyId;
  encodedData: string;
  options: BarcodeOptions;
  gs1Elements?: Gs1Element[];
  /** Optional human-readable prefix line drawn above the bars (ISBN/ISSN). */
  hrtPrefix?: string;
  /** Original input line (for reports). */
  sourceLine: string;
}

export interface BatchExportRequest {
  items: BatchItem[];
  /** multipage-pdf: one multi-page PDF; individual: one file per barcode. */
  mode: 'multipage-pdf' | 'individual';
  format: ExportFormatId;
  directory: string;
  baseName: string;
  dpi?: number;
  jpegQuality?: number;
  transparentBackground?: boolean;
  verify: boolean;
  cmyk?: boolean;
  cmykFg?: [number, number, number, number];
  cmykBg?: [number, number, number, number];
}

export interface BatchItemResult {
  index: number;
  ok: boolean;
  path?: string;
  error?: string;
  verification?: { ok: boolean; message: string; decoded: string | null; decodedFormat: string | null; expected: string; details?: string[] } | null;
}

export interface ScanWarning {
  code: string;
  message: string;
  severity: 'info' | 'warning';
}

/** Request payload for the main-process export pipeline. */
export interface ExportRequest {
  symbology: SymbologyId;
  encodedData: string;
  options: BarcodeOptions;
  gs1Elements?: Gs1Element[];
  /** Optional human-readable prefix line drawn above the bars (ISBN/ISSN). */
  hrtPrefix?: string;
  settings: ExportSettings;
  /** When true, the main process also decodes a high-resolution raster render and compares it with the input. */
  verify?: boolean;
}

/** IPC API surface exposed to the renderer via contextBridge. */
export interface ExporterApi {
  saveExportDialog(defaultName: string, format: ExportFormatId): Promise<string | null>;
  writeFile(path: string, data: Uint8Array): Promise<{ ok: boolean; error?: string }>;
  openProjectDialog(): Promise<{ path: string; json: string } | null>;
  openProjectAt(path: string): Promise<{ path: string; json: string } | null>;
  saveProjectDialog(defaultName: string): Promise<string | null>;
  openReport(html: string): Promise<void>;
  getRecents(): Promise<string[]>;
  addRecent(path: string): Promise<void>;
  removeRecent(path: string): Promise<string[]>;
  getAppVersion(): Promise<string>;
  /** Picks a destination directory for batch exports. */
  batchDirDialog(defaultName: string): Promise<string | null>;
  /** Runs a batch export (1–20 barcodes) in the main process. */
  exportBatch(request: BatchExportRequest): Promise<{ ok: boolean; results?: BatchItemResult[]; error?: string }>;
  /** Runs the export pipeline in the main process and writes the file. */
  runExport(request: ExportRequest): Promise<{ ok: boolean; result?: ExportResult; verification?: VerificationSummary; error?: string }>;
}

export interface VerificationSummary {
  ok: boolean;
  message: string;
  decoded: string | null;
  decodedFormat: string | null;
  expected: string;
  details?: string[];
}
