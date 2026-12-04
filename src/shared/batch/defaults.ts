/**
 * v1.3 — Batch Export Manager defaults, built-in export profiles and the
 * folder-organisation rules (pure; renderer + main).
 */
import type { BatchRecord, BemFormat, BemSettings, ExportPreset, FormatConfig, FormatConfigMap, OrgRule } from './types';
import { sanitizeSegment, symbolLabel, placeholderValues } from './naming';

export const BEM_FORMATS: BemFormat[] = ['ai', 'svg', 'pdf', 'eps', 'dxf', 'png', 'jpeg', 'tiff', 'bmp'];
export const BEM_VECTOR: BemFormat[] = ['ai', 'svg', 'pdf', 'eps', 'dxf'];
export const BEM_RASTER: BemFormat[] = ['png', 'jpeg', 'tiff', 'bmp'];
export const BEM_EXT: Record<BemFormat, string> = { ai: '.ai', svg: '.svg', pdf: '.pdf', eps: '.eps', dxf: '.dxf', png: '.png', jpeg: '.jpg', tiff: '.tiff', bmp: '.bmp' };
export const BEM_LABEL: Record<BemFormat, string> = { ai: 'AI', svg: 'SVG', pdf: 'PDF', eps: 'EPS', dxf: 'DXF', png: 'PNG', jpeg: 'JPEG', tiff: 'TIFF', bmp: 'BMP' };
export const BEM_DESC: Record<BemFormat, string> = {
  ai: 'Adobe Illustrator (PDF-based .ai)', svg: 'Scalable Vector Graphics', pdf: 'Portable Document Format',
  eps: 'Encapsulated PostScript', dxf: 'Drawing Exchange Format (CAD)', png: 'Portable Network Graphics',
  jpeg: 'JPEG image', tiff: 'Tagged Image File Format', bmp: 'Windows Bitmap',
};
/** Which per-format parameters apply (drives the settings UI and validation). */
export const FORMAT_CAPS: Record<BemFormat, { dpi: boolean; colorModes: Array<FormatConfig['colorMode']>; transparent: boolean; compression: 'jpeg' | 'png' | 'tiff' | null; outline: boolean }> = {
  ai:   { dpi: false, colorModes: ['rgb', 'cmyk', 'grayscale', 'monochrome'], transparent: true, compression: null, outline: true },
  pdf:  { dpi: false, colorModes: ['rgb', 'cmyk', 'grayscale', 'monochrome'], transparent: true, compression: null, outline: true },
  eps:  { dpi: false, colorModes: ['rgb', 'cmyk', 'grayscale', 'monochrome'], transparent: true, compression: null, outline: true },
  svg:  { dpi: false, colorModes: ['rgb', 'grayscale', 'monochrome'], transparent: true, compression: null, outline: true },
  dxf:  { dpi: false, colorModes: ['rgb'], transparent: true, compression: null, outline: true },
  png:  { dpi: true, colorModes: ['rgb', 'grayscale', 'monochrome'], transparent: true, compression: 'png', outline: false },
  jpeg: { dpi: true, colorModes: ['rgb', 'grayscale', 'monochrome'], transparent: false, compression: 'jpeg', outline: false },
  tiff: { dpi: true, colorModes: ['rgb', 'grayscale', 'monochrome'], transparent: true, compression: 'tiff', outline: false },
  bmp:  { dpi: true, colorModes: ['rgb', 'grayscale', 'monochrome'], transparent: false, compression: null, outline: false },
};
export const DPI_CHOICES = [72, 150, 300, 600, 1200];

export function defaultFormatConfig(f: BemFormat): FormatConfig {
  return {
    dpi: 600, colorMode: 'rgb', background: 'white', customBg: '#ffffff', rotation: 0,
    jpegQuality: 95, pngCompression: 9, tiffCompression: 'packbits',
    outlineText: false, boundary: 'barcode', canvasMarginMm: 0,
    ...(f === 'jpeg' ? { jpegQuality: 95 } : {}),
  };
}

export function defaultFormatConfigMap(): FormatConfigMap {
  return Object.fromEntries(BEM_FORMATS.map((f) => [f, defaultFormatConfig(f)])) as FormatConfigMap;
}

/** Repairs a (possibly user-edited / imported) per-format config. */
export function normaliseFormatConfig(f: BemFormat, c: Partial<FormatConfig> | undefined): FormatConfig {
  const d = defaultFormatConfig(f);
  const v = { ...d, ...(c ?? {}) } as FormatConfig;
  const caps = FORMAT_CAPS[f];
  v.dpi = Math.max(36, Math.min(4800, Math.round(Number(v.dpi) || d.dpi)));
  if (!caps.colorModes.includes(v.colorMode)) v.colorMode = caps.colorModes[0];
  if (!['white', 'transparent', 'custom'].includes(v.background)) v.background = 'white';
  if (v.background === 'transparent' && !caps.transparent) v.background = 'white';
  if (!/^#[0-9a-f]{6}$/i.test(v.customBg)) v.customBg = '#ffffff';
  v.rotation = ([0, 90, 180, 270] as const).includes(Number(v.rotation) as 0) ? (Number(v.rotation) as FormatConfig['rotation']) : 0;
  v.jpegQuality = Math.max(10, Math.min(100, Math.round(Number(v.jpegQuality) || 95)));
  v.pngCompression = Math.max(0, Math.min(9, Math.round(Number.isFinite(Number(v.pngCompression)) ? Number(v.pngCompression) : 9)));
  if (v.tiffCompression !== 'none') v.tiffCompression = 'packbits';
  v.outlineText = !!v.outlineText && caps.outline;
  if (v.boundary !== 'canvas') v.boundary = 'barcode';
  v.canvasMarginMm = Math.max(0, Math.min(100, Number(v.canvasMarginMm) || 0));
  return v;
}

export function normaliseFormatConfigMap(m: Partial<FormatConfigMap> | undefined): FormatConfigMap {
  return Object.fromEntries(BEM_FORMATS.map((f) => [f, normaliseFormatConfig(f, m?.[f])])) as FormatConfigMap;
}

function cfg(over: Partial<Record<BemFormat, Partial<FormatConfig>>>, all: Partial<FormatConfig> = {}): FormatConfigMap {
  return Object.fromEntries(BEM_FORMATS.map((f) => [f, normaliseFormatConfig(f, { ...all, ...(over[f] ?? {}) })])) as FormatConfigMap;
}

const base = { conflictPolicy: 'revision' as const, zip: false, summary: { csv: true, json: false }, validate: true, verifyFiles: true, overrides: {} };

export const BUILTIN_PRESETS: ExportPreset[] = [
  {
    ...base, id: 'packaging-prepress', name: 'Packaging Artwork and Prepress', builtIn: true,
    description: 'AI, PDF, EPS and SVG in CMYK (100 % K bars), text outlined for artwork; 1200 DPI TIFF proof.',
    formats: ['ai', 'pdf', 'eps', 'svg', 'tiff'],
    formatConfig: cfg({ ai: { colorMode: 'cmyk', outlineText: true }, pdf: { colorMode: 'cmyk', outlineText: true }, eps: { colorMode: 'cmyk', outlineText: true }, svg: { outlineText: true }, tiff: { dpi: 1200, colorMode: 'grayscale' } }),
    template: '{GTIN}_{PRODUCT}', organize: ['symbology', 'record'],
  },
  {
    ...base, id: 'commercial-print', name: 'Commercial Printing', builtIn: true,
    description: 'Press-ready PDF and EPS in CMYK plus a 600 DPI TIFF.',
    formats: ['pdf', 'eps', 'tiff'],
    formatConfig: cfg({ pdf: { colorMode: 'cmyk' }, eps: { colorMode: 'cmyk' }, tiff: { dpi: 600 } }),
    template: '{GTIN}_{PRODUCT}_{REV}', organize: ['product'],
  },
  {
    ...base, id: 'gs1-library', name: 'GS1 Barcode Library', builtIn: true,
    description: 'The full library set per GTIN: AI, SVG, PDF, EPS, PNG, JPEG, TIFF, sorted by symbology and record, with a CSV summary.',
    formats: ['ai', 'svg', 'pdf', 'eps', 'png', 'jpeg', 'tiff'],
    formatConfig: cfg({}, { dpi: 600 }),
    template: '{GTIN}_{PRODUCT}', organize: ['symbology', 'record'],
  },
  {
    ...base, id: 'digital-web', name: 'Digital and Web Graphics', builtIn: true,
    description: 'SVG and transparent PNG at 300 DPI for screens and web.',
    formats: ['svg', 'png'],
    formatConfig: cfg({ png: { dpi: 300, background: 'transparent' }, svg: { background: 'transparent' } }),
    template: '{GTIN}_{PRODUCT}', organize: ['format'], summary: { csv: false, json: false },
  },
  {
    ...base, id: 'hires-raster', name: 'High-Resolution Raster', builtIn: true,
    description: 'PNG, TIFF and BMP at 1200 DPI.',
    formats: ['png', 'tiff', 'bmp'],
    formatConfig: cfg({}, { dpi: 1200 }),
    template: '{GTIN}_{PRODUCT}', organize: ['format'],
  },
  {
    ...base, id: 'custom', name: 'Custom User Preset', builtIn: true,
    description: 'Starting point for your own preset: AI, SVG, PDF, EPS, PNG, JPEG and TIFF.',
    formats: ['ai', 'svg', 'pdf', 'eps', 'png', 'jpeg', 'tiff'],
    formatConfig: defaultFormatConfigMap(),
    template: '{GTIN}_{PRODUCT}', organize: [],
  },
];

export const ORG_RULES: Array<{ id: OrgRule; label: string }> = [
  { id: 'project', label: 'Project name' },
  { id: 'symbology', label: 'Barcode symbology' },
  { id: 'product', label: 'Product name' },
  { id: 'gtin', label: 'GTIN' },
  { id: 'sku', label: 'SKU' },
  { id: 'date', label: 'Generation date' },
  { id: 'record', label: 'Record (base filename)' },
  { id: 'format', label: 'File format' },
];

/**
 * Sub-folder segments for one file, in rule order. Empty values (e.g. no SKU)
 * fall back to a readable placeholder folder instead of being dropped, so files
 * never silently move up a level.
 */
export function folderSegments(rules: OrgRule[], ctx: { record: BatchRecord; format: BemFormat; baseName: string; at: Date; projectName?: string }): string[] {
  const vals = placeholderValues({ record: ctx.record, seq: 1, total: 1, at: ctx.at });
  const seg = (v: string, empty: string) => sanitizeSegment(v.trim() || empty).name || empty;
  const date = `${ctx.at.getFullYear()}-${String(ctx.at.getMonth() + 1).padStart(2, '0')}-${String(ctx.at.getDate()).padStart(2, '0')}`;
  const out: string[] = [];
  for (const r of rules) {
    if (r === 'symbology') out.push(symbolLabel(ctx.record.symbology));
    else if (r === 'product') out.push(seg(ctx.record.product ?? '', 'No-Product'));
    else if (r === 'gtin') out.push(seg(vals.GTIN, 'No-GTIN'));
    else if (r === 'sku') out.push(seg(ctx.record.sku ?? '', 'No-SKU'));
    else if (r === 'date') out.push(date);
    else if (r === 'format') out.push(BEM_LABEL[ctx.format]);
    else if (r === 'project') out.push(seg(ctx.record.project || ctx.projectName || '', 'No-Project'));
    else if (r === 'record') out.push(seg(ctx.baseName, 'Record'));
  }
  return out;
}

export function defaultSettings(documentsDir: string, sep = '\\'): BemSettings {
  const lib = `${documentsDir.replace(/[\\/]+$/, '')}${sep}Barcode Library`;
  return {
    schema: 'rsl-barcode-studio/batch-export-settings',
    version: 1,
    defaultDestination: lib,
    originalDefault: lib,
    lastUsed: null,
    rememberLast: true,
    recentFolders: [],
    template: '{GTIN}_{PRODUCT}',
    formats: ['ai', 'svg', 'pdf', 'eps', 'png', 'jpeg', 'tiff'],
    formatConfig: defaultFormatConfigMap(),
    organize: [],
    conflictPolicy: 'revision',
    validate: true,
    verifyFiles: true,
    zip: false,
    summary: { csv: true, json: false },
    overrides: {},
    customPresets: [],
    activePresetId: null,
    projectName: '',
  };
}
