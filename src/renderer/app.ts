/**
 * rsL Barcode Studio renderer application.
 * Live preview, validation, properties, presets, projects, export dialog.
 * All barcode geometry is computed with the same shared engine the exporters
 * use, so the preview is faithful to the output files.
 */
import type {
  SymbologyId, BarcodeOptions, ValidationResult, BarcodeGeometry, ExportFormatId,
  ExportResult, VerificationSummary, ProjectFileV1, ExportSettings, BatchItem, BatchItemResult,
} from '../shared/types';
import { SYMBOLOGIES, SYMBOLOGY_CATEGORIES, defaultOptionsFor } from '../shared/symbologies';
import { PRESETS } from '../shared/presets';
import { validate, ADDON_TYPES } from '../shared/validators';
import { computeGeometry, isMatrix, physicalSizeMm } from '../shared/geometry';
import type { RawFn } from '../shared/geometry';
import { scanWarnings, GS1_X_TARGET } from '../shared/warnings';
import { newProject, parseProject, serializeProject, PROJECT_EXTENSION } from '../shared/project';
import { exportSvg } from '../shared/export/svg';
import { creatorString } from '../shared/branding';
import { t, tMaybe, onLangChange, isolate, lang, withLang, fmtDate, fmtNumber } from './rsl/i18n';
import { cleanEncoderError } from '../shared/gs1-ais';
import { compareApproved } from '../shared/approval';
import { approvalSectionHtml, escH, signOffHtml } from '../shared/approval-report';
import type { ProductAnswer, ProductDetails } from '../shared/product-lookup';
import { barcodeGtin, compareLink, linkBarcode, linkCheckHtml, lookupNumber, lookupUrl, parseGs1Link, LOOKUP_RESULTS, LOOKUP_SOURCES, type LinkCheckInput } from '../shared/gs1-link';
import { initShell, reportChrome, renderContext, openSettings, openAbout, openShortcuts, openPalette, announce, type ShellApi } from './rsl/shell';
import { FEATURE_CUSTOMER_DETAILS } from '../shared/edition';
import { getIdentity, onIdentityChange, exportFileName, setCustomer, exportIdentityJson, importIdentityJson, getStorageKind, setPrefs } from './rsl/identity';
import { setLang, LANGS, LANG_CHOICE, catalogStatus } from './rsl/i18n';
import { mountMono3D, type Mono3D } from './rsl/mono3d';
import { reducedMotion, showSplash } from './rsl/shell';
import { initBatchManager, openBatchManager, bemTestState, bemTestSet } from './batch-manager';

/* Browser-side raw encoder (bwip-js browser build). */
// eslint-disable-next-line @typescript-eslint/no-var-requires
declare const require: (id: string) => any;
const bwipBrowser = require('bwip-js/browser');
const EAN_UPC: SymbologyId[] = ['ean13', 'ean8', 'upca', 'upce', 'isbn', 'issn'];
const rawFnBrowser: RawFn = (bcid, text, opts) => bwipBrowser.raw(bcid, text, opts ?? {});

interface BarcodeApi {
  saveExportDialog(defaultName: string, format: string): Promise<string | null>;
  writeFile(path: string, data: Uint8Array): Promise<{ ok: boolean; error?: string }>;
  openProjectDialog(): Promise<{ path: string; json: string } | null>;
  openProjectAt(path: string): Promise<{ path: string; json: string } | null>;
  saveProjectDialog(defaultName: string): Promise<string | null>;
  setUnsaved(unsaved: boolean, text: Record<string, string>): void;
  askUnsaved(): Promise<'save' | 'discard' | 'cancel'>;
  onSaveBeforeClose(save: () => Promise<boolean>): void;
  openLookup(source: string, link: string, gtin: string): Promise<boolean>;
  /** Only in the full desktop app; the other versions cannot reach the service. */
  productDetails?(gtin: string): Promise<ProductAnswer>;
  openReport(html: string): Promise<void>;
  getRecents(): Promise<string[]>;
  addRecent(path: string): Promise<void>;
  removeRecent(path: string): Promise<string[]>;
  getAppVersion(): Promise<string>;
  batchDirDialog(defaultName: string): Promise<string | null>;
  exportBatch(request: unknown): Promise<{ ok: boolean; results?: BatchItemResult[]; error?: string }>;
  runExport(request: unknown): Promise<{ ok: boolean; result?: ExportResult; verification?: VerificationSummary; error?: string }>;
  onAction(handler: (action: string, arg?: string) => void): void;
  onRecentsChanged(handler: (recents: string[]) => void): void;
}
const api = (window as unknown as { barcodeAPI?: BarcodeApi & ShellApi }).barcodeAPI;

/* ---------------------------------------------------------------- */
/* State                                                             */
/* ---------------------------------------------------------------- */

interface AppState {
  symbology: SymbologyId;
  data: string;
  options: BarcodeOptions;
  validation: ValidationResult | null;
  geometry: BarcodeGeometry | null;
  projectPath: string | null;
  dirty: boolean;
  zoom: number | null; // px per module; null = fit
  exportFormat: ExportFormatId;
  exportPath: string | null;
  lastResult: ExportResult | null;
  lastVerification: VerificationSummary | null;
  /** Barcode that lastResult / lastVerification belong to. */
  exportedKey: string | null;
  lastDpi: number;
  lastJpegQuality: number;
  lastTransparent: boolean;
  lastCmyk: boolean;
  cmykFg: [number, number, number, number];
  cmykBg: [number, number, number, number];
}

const state: AppState = {
  symbology: 'ean13',
  data: '590123412345',
  options: defaultOptionsFor('ean13'),
  validation: null,
  geometry: null,
  projectPath: null,
  dirty: false,
  zoom: null,
  exportFormat: 'ai',
  exportPath: null,
  lastResult: null,
  lastVerification: null,
  exportedKey: null,
  lastDpi: 300,
  lastJpegQuality: 90,
  lastTransparent: false,
  lastCmyk: false,
  cmykFg: [0, 0, 0, 100],
  cmykBg: [0, 0, 0, 0],
};

/** Options actually sent to geometry/export: the validated add-on is merged in. */
function geomOptions(v: ValidationResult | null = state.validation): BarcodeOptions {
  return { ...state.options, addon: v?.addon ?? '' };
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Human-readable line drawn above the bars for ISBN/ISSN ("ISBN …" / "ISSN …"). */
function hrtPrefixFor(symbology: SymbologyId, data: string): string | undefined {
  if (symbology === 'isbn') return `ISBN ${data.trim()}`;
  if (symbology === 'issn') {
    const raw = data.trim().replace(/\s+/g, '');
    const dashed = raw.includes('-') ? raw : (raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw);
    return `ISSN ${dashed}`;
  }
  return undefined;
}

/* ---------------------------------------------------------------- */
/* Validation + geometry pipeline                                    */
/* ---------------------------------------------------------------- */

/** Identifies the barcode on screen; a report is valid only for the barcode it was exported from. */
function barcodeKey(): string {
  return JSON.stringify([state.symbology, state.validation?.encodedData ?? '', state.validation?.addon ?? '']);
}

/** Forgets the last export: its result, verification and approved number belong to one barcode only. */
function clearExportResult(): void {
  state.lastResult = null;
  state.lastVerification = null;
  state.exportedKey = null;
  $('export-result').textContent = '';
  ($('btn-report') as HTMLButtonElement).disabled = true;
  for (const id of ['appr-product', 'appr-number', 'appr-source', 'link-url', 'link-source', 'link-result', 'link-shown']) ($(id) as HTMLInputElement | HTMLTextAreaElement).value = '';
  fillReportFromDetails();
}

function recompute(): void {
  const validation = validate(state.symbology, state.data, state.options);
  state.validation = validation;
  state.geometry = null;

  if (validation.ok) {
    try {
      state.geometry = computeGeometry({
        symbology: state.symbology,
        encodedData: validation.encodedData,
        options: geomOptions(validation),
        gs1Elements: validation.gs1Elements,
        hrtPrefix: hrtPrefixFor(state.symbology, state.data),
        rawFn: rawFnBrowser,
      });
    } catch (err) {
      validation.ok = false;
      validation.errors.push({
        code: 'ENCODE_FAIL',
        message: t('msg.encodeFail', { error: cleanEncoderError(err instanceof Error ? err.message : String(err)) }),
      });
    }
  }
  dropOldDetails();
  if (state.exportedKey !== null && state.exportedKey !== barcodeKey()) clearExportResult();
  renderMessages();
  renderPrefixBadge();
  ($('addon') as HTMLInputElement).placeholder = validation.addon && !state.options.addon ? validation.addon : '';
  renderPreview();
  renderPreviewMeta();
  renderScanWarnings();
  updateExportSummary();
}

function renderMessages(): void {
  const box = $('messages');
  box.textContent = '';
  const v = state.validation;
  if (!v) return;
  if (v.ok && v.errors.length === 0) {
    const ok = document.createElement('div');
    ok.className = 'msg ok';
    ok.textContent = v.addedCheckDigit
      ? t('msg.validCheck', { digit: v.addedCheckDigit })
      : t('msg.valid');
    box.appendChild(ok);
  }
  for (const e of v.errors) {
    const d = document.createElement('div');
    d.className = 'msg error';
    d.textContent = e.message;
    box.appendChild(d);
  }
  // v1.2: warnings were computed but never shown in v1.1.
  for (const w of v.warnings) {
    if (w.code === 'PREFIX') continue; // shown in the prefix badge
    box.appendChild(msgEl('warning', w.message));
  }
  const checkNote = $('check-note');
  checkNote.textContent = v.checkDigitNote ?? '';
  renderGs1Elements(v);
}

/** GS1 AI title in the active language (catalog key gs1ai.<ai> or gs1ai.<prefix>n), else the English table title. */
function gs1Title(el: { ai: string; title: string }): string {
  const direct = tMaybe(`gs1ai.${el.ai}`);
  if (direct) return direct;
  const m = /^(3[1-6]\d|39[02])(\d)$/.exec(el.ai);
  return (m && tMaybe(`gs1ai.${m[1]}n`, { d: m[2] })) || el.title;
}

/** GS1 element table for the printable reports (header row + one row per AI). */
function gs1ReportTable(els: ValidationResult['gs1Elements']): string {
  if (!els || els.length === 0) return '';
  const rows = els.map((e) => `<tr><td dir="ltr"><code>(${escH(e.ai)})</code></td><td dir="ltr"><code>${escH(e.value)}</code></td><td>${escH(gs1Title(e))}</td></tr>`).join('');
  return `<table class="gs1"><tr><th>${escH(t('report.gs1Ai'))}</th><th>${escH(t('report.gs1Value'))}</th><th>${escH(t('report.gs1Meaning'))}</th></tr>${rows}</table>`;
}

function renderGs1Elements(v: ValidationResult): void {
  const box = $('gs1-elements');
  box.textContent = '';
  if (!v.gs1Elements || v.gs1Elements.length === 0) return;
  for (const el of v.gs1Elements) {
    const d = document.createElement('div');
    d.className = 'gs1-el';
    const b = document.createElement('b');
    b.textContent = `(${el.ai})`;
    d.appendChild(b);
    d.appendChild(document.createTextNode(` ${el.value} — ${gs1Title(el)}${el.fixedLength ? '' : ` (${t('gs1.variable')})`}`));
    box.appendChild(d);
  }
}

function renderPrefixBadge(): void {
  const el = $('prefix-badge');
  const info = state.validation?.ok ? state.validation.prefixInfo : undefined;
  el.hidden = !info;
  if (!info) return;
  el.className = `prefix-badge${info.kind === 'warning' ? ' warning' : ''}`;
  el.textContent = '';
  const b = document.createElement('b');
  b.textContent = info.prefix;
  el.append(`${t('left.prefix')} `, b, document.createElement('br'), document.createTextNode(info.label));
  el.setAttribute('dir', 'ltr');
}

const isRasterFormat = (f: ExportFormatId) => f === 'png' || f === 'jpeg' || f === 'tiff' || f === 'bmp';

function renderScanWarnings(): void {
  const box = $('scan-warnings');
  box.textContent = '';
  if (!state.geometry) {
    box.appendChild(msgEl('info', t('msg.warningsLater')));
    return;
  }
  // v1.2: use the DPI and format actually chosen (v1.1 always assumed 300 DPI).
  const list = scanWarnings(state.geometry, isRasterFormat(state.exportFormat) ? state.lastDpi : undefined, state.exportFormat);
  if (list.length === 0) {
    box.appendChild(msgEl('ok', t('msg.noScanIssues')));
    return;
  }
  for (const w of list) box.appendChild(msgEl(w.severity === 'warning' ? 'warning' : 'info', w.message));
}

function msgEl(kind: string, text: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = `msg ${kind}`;
  d.textContent = text;
  return d;
}

/* ---------------------------------------------------------------- */
/* Preview                                                           */
/* ---------------------------------------------------------------- */

function fitZoom(): number {
  const wrap = $('preview-wrap');
  if (!state.geometry) return 2;
  const availW = wrap.clientWidth - 40;
  const availH = wrap.clientHeight - 40;
  const g = state.geometry;
  return Math.max(1, Math.min(Math.floor(availW / g.totalWidthModules), Math.floor(availH / g.totalHeightModules), 14));
}

let emptyMono: Mono3D | null = null;

function renderPreview(): void {
  const canvas = $('preview') as HTMLCanvasElement;
  const empty = $('preview-empty');
  const g = state.geometry;
  if (!g) {
    canvas.style.display = 'none';
    empty.style.display = 'block';
    $('preview-empty-text').textContent = state.data.trim() ? t('center.empty') : (FEATURE_CUSTOMER_DETAILS ? t('center.emptyCustomer', { customer: isolate(getIdentity().customer.shortName) }) : t('center.empty'));
    if (!emptyMono) emptyMono = mountMono3D($('empty-mark'), { reducedMotion: reducedMotion() });
    return;
  }
  if (emptyMono) { emptyMono.dispose(); emptyMono = null; }
  canvas.style.display = 'block';
  empty.style.display = 'none';
  canvas.setAttribute('aria-label', `${SYMBOLOGIES[g.symbology].name} ${g.encodedData}`);

  if (state.zoom === null) state.zoom = fitZoom();
  const ppm = state.zoom;
  const dpr = window.devicePixelRatio || 1;
  const cssW = g.totalWidthModules * ppm;
  const cssH = g.totalHeightModules * ppm;

  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  // Background
  ctx.fillStyle = state.options.bgColor;
  ctx.fillRect(0, 0, cssW, cssH);

  const ox = (m: number) => (m - g.originXModules + g.quietLeft) * ppm;
  const oy = (m: number) => (m - g.originYModules + g.quietTop) * ppm;

  // Dark shapes
  ctx.fillStyle = state.options.fgColor;
  for (const r of g.dark) {
    const x = ox(r.x), y = oy(r.y);
    ctx.fillRect(x, y, Math.max(r.w * ppm, 0.6), Math.max(r.h * ppm, 0.6));
  }

  // Human-readable text
  const fontPx = g.text.length > 0 ? g.text[0].fontSizeModules * ppm : 0;
  if (fontPx > 0) {
    ctx.fillStyle = state.options.fgColor;
    ctx.font = `${fontPx}px Arial, Helvetica, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    for (const t of g.text) {
      ctx.textAlign = t.align === 'center' ? 'center' : t.align === 'right' ? 'right' : 'left';
      ctx.fillText(t.text, ox(t.x), oy(t.y));
    }
  }

  // Quiet-zone guides: dashed rectangle at the symbol boundary.
  const symX = (g.originXModules - g.originXModules + g.quietLeft) * ppm;
  const symY = (g.originYModules - g.originYModules + g.quietTop) * ppm;
  const symW = (g.totalWidthModules - g.quietLeft - g.quietRight) * ppm;
  const symH = (g.totalHeightModules - g.quietTop - g.quietBottom) * ppm;
  ctx.strokeStyle = 'rgba(29, 78, 216, 0.55)';
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1;
  ctx.strokeRect(symX - 0.5, symY - 0.5, symW + 1, symH + 1);
  ctx.setLineDash([]);

  $('zoom-label').textContent = `${ppm}×`;
}

function renderPreviewMeta(): void {
  const meta = $('preview-meta');
  meta.textContent = '';
  const g = state.geometry;
  if (!g) return;
  const size = physicalSizeMm(g);
  const items = [
    `${SYMBOLOGIES[g.symbology].name}${state.validation?.addon ? ` + EAN-${state.validation.addon.length}` : ''}`,
    t('center.modules', { w: Math.round(g.symbolWidthModules), h: Math.round(g.symbolHeightModules) }),
    t('center.artwork', { w: fmtNumber(size.widthMm), h: fmtNumber(size.heightMm) }),
    t('center.quiet', { l: Math.round(g.quietLeft), r: Math.round(g.quietRight), t: g.quietTop, b: g.quietBottom }),
  ];
  if (EAN_UPC.includes(g.symbology)) {
    items.splice(1, 0, `X ${state.options.moduleWidthMm.toFixed(3)} mm · ${t('center.magnification', { pct: Math.round((state.options.moduleWidthMm / GS1_X_TARGET) * 100) })}`);
  }
  for (const txt of items) {
    const s = document.createElement('span');
    s.dir = 'auto';
    s.textContent = txt;
    meta.appendChild(s);
  }
}

/* ---------------------------------------------------------------- */
/* Properties panel                                                  */
/* ---------------------------------------------------------------- */

function renderProperties(): void {
  const box = $('properties');
  box.textContent = '';
  const o = state.options;
  const info = SYMBOLOGIES[state.symbology];
  const linear = !isMatrix(state.symbology);
  $('standard-size').textContent = info.standardSize;

  const num = (id: string, label: string, value: number, step: number, min: number, max: number, unit: string, onChange: (v: number) => void) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('label');
    lab.htmlFor = id;
    lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'number'; input.id = id; input.step = String(step); input.min = String(min); input.max = String(max); input.value = String(value);
    input.dir = 'ltr';
    input.addEventListener('input', markDirty); // typed but not applied yet still counts as unsaved
    input.addEventListener('change', () => {
      const v = parseFloat(input.value);
      if (!Number.isFinite(v)) { input.value = String(value); return; }
      onChange(Math.min(max, Math.max(min, v)));
    });
    const u = document.createElement('span');
    u.className = 'unit'; u.textContent = unit;
    row.append(lab, input, u);
    box.appendChild(row);
  };

  const check = (id: string, label: string, value: boolean, onChange: (v: boolean) => void) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox'; input.id = id; input.checked = value;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(input, lab);
    box.appendChild(row);
  };

  const selectProp = (id: string, label: string, value: string, opts: Array<[string, string]>, onChange: (v: string) => void) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = label;
    const sel = document.createElement('select');
    sel.id = id;
    for (const [v, t] of opts) {
      const opt = document.createElement('option');
      opt.value = v; opt.textContent = t;
      if (v === value) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    row.append(lab, sel);
    box.appendChild(row);
  };

  const color = (id: string, label: string, value: string, onChange: (v: string) => void) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'color'; input.id = id; input.value = value;
    input.addEventListener('input', () => onChange(input.value));
    row.append(lab, input);
    box.appendChild(row);
  };

  const ean = EAN_UPC.includes(state.symbology);
  if (ean) {
    // GS1 R26 leads with X in mm; magnification % is a secondary convenience
    // that scales X, bar height and HRI size together (GSCN 23-112).
    const pct = Math.round((o.moduleWidthMm / GS1_X_TARGET) * 100);
    num('prop-mag', t('prop.magnification'), pct, 1, 50, 300, '%', (v) => {
      const d = defaultOptionsFor(state.symbology);
      const f = v / 100;
      o.moduleWidthMm = +(GS1_X_TARGET * f).toFixed(4);
      o.heightMm = +(d.heightMm * f).toFixed(2);
      o.textHeightMm = +(d.textHeightMm * f).toFixed(2);
      markDirty(); renderProperties(); recompute();
    });
  }
  num('prop-module', t('prop.module'), o.moduleWidthMm, 0.005, 0.1, 10, 'mm', (v) => { o.moduleWidthMm = v; markDirty(); renderProperties(); recompute(); });

  if (linear && info.supportsText) {
    num('prop-height', t('prop.height'), o.heightMm, 0.5, 3, 120, 'mm', (v) => { o.heightMm = v; markDirty(); recompute(); });
  }

  if (ean) {
    num('prop-quiet', t('prop.quietLeft'), o.quietZoneModules, 1, 0, 40, t('prop.unitMod'), (v) => { o.quietZoneModules = Math.round(v); markDirty(); recompute(); });
    const rq = o.quietZoneRightModules ?? (state.validation?.addon ? 5 : (state.symbology === 'upca' ? 9 : 7));
    num('prop-quiet-r', t('prop.quietRight'), rq, 1, 0, 40, t('prop.unitMod'), (v) => { o.quietZoneRightModules = Math.round(v); markDirty(); recompute(); });
  } else {
    num('prop-quiet', t('prop.quietLR'), o.quietZoneModules, 1, 0, 40, t('prop.unitMod'), (v) => { o.quietZoneModules = Math.round(v); markDirty(); recompute(); });
  }
  num('prop-quiet-tb', t('prop.quietTB'), o.quietZoneTopBottomModules, 1, 0, 40, t('prop.unitMod'), (v) => { o.quietZoneTopBottomModules = Math.round(v); markDirty(); recompute(); });

  if (linear && info.supportsText) {
    check('prop-text', t('prop.showText'), o.showText, (v) => { o.showText = v; markDirty(); recompute(); });
    num('prop-text-size', t('prop.textSize'), o.textHeightMm, 0.25, 1.5, 12, 'mm', (v) => { o.textHeightMm = v; markDirty(); recompute(); });
  }
  if (ean) {
    check('prop-lmi', t('prop.lightMargin'), !!o.lightMarginIndicator, (v) => { o.lightMarginIndicator = v; markDirty(); recompute(); });
    num('prop-bwr', t('prop.bwr'), Math.round((o.barWidthReductionMm ?? 0) * 1000), 1, 0, 100, 'µm', (v) => { o.barWidthReductionMm = Math.round(v) / 1000; markDirty(); recompute(); });
  }

  if (state.symbology === 'qrcode') {
    selectProp('prop-ec', t('prop.ec'), o.ecLevel ?? 'M', [['L', 'L — 7%'], ['M', 'M — 15%'], ['Q', 'Q — 25%'], ['H', 'H — 30%']], (v) => { o.ecLevel = v as BarcodeOptions['ecLevel']; markDirty(); recompute(); });
  }
  if (state.symbology === 'pdf417') {
    num('prop-ec417', t('prop.ec417'), o.ecLevelPdf417 ?? 5, 1, 0, 8, '', (v) => { o.ecLevelPdf417 = Math.round(v); markDirty(); recompute(); });
    num('prop-cols', t('prop.cols'), o.pdf417Columns ?? 0, 1, 0, 30, '', (v) => { o.pdf417Columns = Math.round(v); markDirty(); recompute(); });
  }
  if (state.symbology === 'aztec') {
    num('prop-ec-aztec', t('prop.ecAztec'), o.aztecEcPercent ?? 25, 5, 10, 90, '%', (v) => { o.aztecEcPercent = Math.round(v); markDirty(); recompute(); });
  }
  if (state.symbology === 'code39') {
    check('prop-c39', t('prop.c39'), !!o.code39Check, (v) => { o.code39Check = v; markDirty(); recompute(); });
  }
  if (['code11', 'inter2of5', 'code25', 'matrix2of5', 'msi'].includes(state.symbology)) {
    check('prop-optcheck', t('prop.optCheck'), !!o.optionalCheckDigit, (v) => { o.optionalCheckDigit = v; markDirty(); recompute(); });
  }
  check('prop-strict', t('prop.strict'), o.validateCheckDigit, (v) => { o.validateCheckDigit = v; markDirty(); recompute(); });

  const rowColors = document.createElement('div');
  rowColors.className = 'prop prop-inline';
  const mkColor = (id: string, label: string, value: string, onChange: (v: string) => void) => {
    const r = document.createElement('div');
    r.className = 'prop';
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'color'; input.id = id; input.value = value;
    input.addEventListener('input', () => onChange(input.value));
    r.append(lab, input);
    return r;
  };
  rowColors.append(
    mkColor('prop-fg', t('prop.bars'), o.fgColor, (v) => { o.fgColor = v; markDirty(); recompute(); }),
    mkColor('prop-bg', t('prop.background'), o.bgColor, (v) => { o.bgColor = v; markDirty(); recompute(); }),
  );
  box.appendChild(rowColors);
}

/** Re-applies the standard size profile for the current symbology.
 *  Colours and strict-check preferences are user preferences and are kept;
 *  custom sizes remain available at any time and saved projects are untouched. */
function restoreDefaultSizes(): void {
  const defaults = defaultOptionsFor(state.symbology);
  state.options.moduleWidthMm = defaults.moduleWidthMm;
  state.options.heightMm = defaults.heightMm;
  state.options.quietZoneModules = defaults.quietZoneModules;
  state.options.quietZoneTopBottomModules = defaults.quietZoneTopBottomModules;
  state.options.textHeightMm = defaults.textHeightMm;
  state.options.showText = defaults.showText;
  state.options.ecLevel = defaults.ecLevel;
  state.options.ecLevelPdf417 = defaults.ecLevelPdf417;
  state.options.aztecEcPercent = defaults.aztecEcPercent;
  state.options.pdf417Columns = defaults.pdf417Columns;
  state.options.pdf417Rows = defaults.pdf417Rows;
  state.options.quietZoneRightModules = undefined;
  state.options.barWidthReductionMm = 0;
  markDirty();
  renderProperties();
  recompute();
  toast(t('toast.restored', { type: SYMBOLOGIES[state.symbology].name }));
}

/* ---------------------------------------------------------------- */
/* Symbology selector, presets, data input                           */
/* ---------------------------------------------------------------- */

function applySymbology(id: SymbologyId, keepOptions = false): void {
  state.symbology = id;
  const prev = state.options;
  state.options = { ...defaultOptionsFor(id), ...(keepOptions ? {} : {}) };
  // Carry over generic choices when switching.
  state.options.fgColor = prev.fgColor;
  state.options.bgColor = prev.bgColor;
  state.options.validateCheckDigit = prev.validateCheckDigit;

  const info = SYMBOLOGIES[id];
  const sel = $('symbology') as HTMLSelectElement;
  sel.value = id;
  $('symbology-desc').textContent = info.description;
  $('data-hint').textContent = info.hint;
  const dataEl = $('data') as HTMLTextAreaElement;
  dataEl.value = state.data = info.example;
  dataEl.placeholder = info.example;
  syncAddonRow();
  markDirty();
  renderProperties();
  recompute();
}

/** Populate the symbology select grouped by category (like the generator menu). */
function fillSymbologySelect(): void {
  const sel = $('symbology') as HTMLSelectElement;
  sel.textContent = '';
  for (const cat of SYMBOLOGY_CATEGORIES) {
    const ids = Object.values(SYMBOLOGIES).filter((s) => s.category === cat.id).map((s) => s.id);
    if (ids.length === 0) continue;
    const group = document.createElement('optgroup');
    group.label = cat.label;
    for (const id of ids) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = SYMBOLOGIES[id].name;
      group.appendChild(opt);
    }
    sel.appendChild(group);
  }
}

/** Add-on field: visible for EAN-13 / ISBN / ISSN / UPC-A / UPC-E. */
function syncAddonRow(): void {
  const row = $('addon-row');
  row.hidden = !ADDON_TYPES.includes(state.symbology);
  ($('addon') as HTMLInputElement).value = state.options.addon ?? '';
}

function renderPresets(): void {
  const box = $('presets');
  box.textContent = '';
  for (const p of PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset-chip';
    b.textContent = p.name;
    b.title = p.description;
    b.setAttribute('role', 'option');
    b.addEventListener('click', () => {
      state.options = { ...defaultOptionsFor(p.symbology), ...p.options };
      state.symbology = p.symbology;
      state.data = p.data;
      ($('symbology') as HTMLSelectElement).value = p.symbology;
      $('symbology-desc').textContent = SYMBOLOGIES[p.symbology].description;
      $('data-hint').textContent = SYMBOLOGIES[p.symbology].hint;
      ($('data') as HTMLTextAreaElement).value = p.data;
      syncAddonRow();
      renderProperties();
      markDirty();
      recompute();
      toast(t('toast.preset', { name: p.name }));
    });
    box.appendChild(b);
  }
}

/* ---------------------------------------------------------------- */
/* Projects                                                          */
/* ---------------------------------------------------------------- */

function markDirty(): void {
  state.dirty = true;
  updateProjectStatus();
}

function updateProjectStatus(): void {
  const el = $('project-status');
  const name = state.projectPath ? state.projectPath.split(/[\\/]/).pop() : t('project.untitled');
  el.textContent = `${name}${state.dirty ? ' •' : ''}`;
  el.title = state.projectPath ?? '';
  $('status-save').textContent = state.dirty ? `● ${t('app.unsaved')}` : `✓ ${t('app.saved')}`;
  api?.setUnsaved(state.dirty, {
    message: t('close.message'),
    detail: t('close.detail', { name: lang().dir === 'rtl' ? isolate(name ?? '') : name ?? '' }),
    save: t('toolbar.save'),
    discard: t('close.discard'),
    cancel: t('settings.cancel'),
  });
}

/** Resolves true only when the project was written to disk. */
async function saveProject(saveAs: boolean): Promise<boolean> {
  if (!api) return false;
  // A number still being typed is applied on blur; apply it before saving.
  const active = document.activeElement;
  if (active instanceof HTMLInputElement && active.type === 'number') active.blur();
  let target = state.projectPath;
  if (!target || saveAs) {
    const suggested = (state.data.replace(/[^\w.-]+/g, '-').slice(0, 40) || 'barcode') + PROJECT_EXTENSION;
    target = await api.saveProjectDialog(suggested);
    if (!target) return false;
  }
  const project: ProjectFileV1 = newProject(state.symbology, state.data, state.options, {});
  const bytes = new TextEncoder().encode(serializeProject(project));
  const res = await api.writeFile(target, bytes);
  if (!res.ok) {
    toast(t('toast.saveFailed', { error: res.error ?? 'unknown error' }));
    return false;
  }
  state.projectPath = target;
  state.dirty = false;
  updateProjectStatus();
  await api.addRecent(target);
  toast(t('toast.saved'));
  return true;
}

/** "Save before closing?" for New, Open and Recent: true when the current project may be replaced. */
async function mayReplaceProject(): Promise<boolean> {
  if (!state.dirty || !api) return true;
  const choice = await api.askUnsaved();
  return choice === 'save' ? saveProject(false) : choice === 'discard';
}

async function openProjectJson(path: string, json: string): Promise<void> {
  const parsed = parseProject(json);
  if (!parsed.ok) {
    toast(parsed.error);
    return;
  }
  const p = parsed.project;
  state.symbology = p.symbology;
  state.data = p.data;
  state.options = p.options;
  state.projectPath = path;
  ($('symbology') as HTMLSelectElement).value = p.symbology;
  ($('data') as HTMLTextAreaElement).value = p.data;
  $('symbology-desc').textContent = SYMBOLOGIES[p.symbology].description;
  $('data-hint').textContent = SYMBOLOGIES[p.symbology].hint;
  syncAddonRow();
  renderProperties();
  recompute();
  state.dirty = false; // after rendering: replacing a field still being typed in marks a change
  updateProjectStatus();
  await api?.addRecent(path);
  toast(t('toast.opened'));
}

async function openProjectDialog(): Promise<void> {
  if (!api || !(await mayReplaceProject())) return;
  const res = await api.openProjectDialog();
  if (res) await openProjectJson(res.path, res.json);
}

async function openRecent(path: string): Promise<void> {
  if (!api || !(await mayReplaceProject())) return;
  const res = await api.openProjectAt(path);
  if (res) await openProjectJson(res.path, res.json);
  else await refreshRecents();
}

async function newProjectAction(): Promise<void> {
  if (!(await mayReplaceProject())) return;
  state.projectPath = null;
  applySymbology('ean13');
  state.dirty = false; // a new, untouched project has nothing to save
  updateProjectStatus();
  toast(t('toast.new'));
}

async function refreshRecents(): Promise<void> {
  const list = $('recents');
  list.textContent = '';
  if (!api) return;
  const recents = await api.getRecents();
  if (recents.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = t('right.noRecents');
    list.appendChild(li);
    return;
  }
  for (const p of recents) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.textContent = p.split(/[\\/]/).pop() ?? p;
    b.title = p;
    b.addEventListener('click', () => openRecent(p));
    li.appendChild(b);
    list.appendChild(li);
  }
}

/* ---------------------------------------------------------------- */
/* Export dialog                                                     */
/* ---------------------------------------------------------------- */

const FORMAT_META: Array<{ id: ExportFormatId; name: string; readonly desc: string }> = (
  [['ai', 'Adobe Illustrator (.ai)'], ['pdf', 'PDF'], ['svg', 'SVG'], ['eps', 'EPS'], ['dxf', 'DXF (R12)'], ['png', 'PNG'], ['jpeg', 'JPEG'], ['tiff', 'TIFF'], ['bmp', 'BMP']] as Array<[ExportFormatId, string]>
).map(([id, name]) => ({ id, name, get desc() { return t(`fmt.${id}`); } }));

function renderFormatList(): void {
  const box = $('format-list');
  box.textContent = '';
  for (const f of FORMAT_META) {
    const item = document.createElement('label');
    item.className = 'format-item' + (state.exportFormat === f.id ? ' selected' : '');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'format';
    radio.value = f.id;
    radio.checked = state.exportFormat === f.id;
    radio.addEventListener('change', () => {
      state.exportFormat = f.id;
      renderFormatList();
      renderFormatOptions();
      updateExportSummary();
      renderScanWarnings();
      ($('export-filename') as HTMLInputElement).value = defaultFileName();
    });
    const text = document.createElement('span');
    const n = document.createElement('div');
    n.className = 'fname';
    n.textContent = f.name;
    const d = document.createElement('div');
    d.className = 'fdesc';
    d.textContent = f.desc;
    text.append(n, d);
    item.append(radio, text);
    box.appendChild(item);
  }
}

function renderFormatOptions(): void {
  const box = $('format-options');
  box.textContent = '';
  const f = state.exportFormat;
  const isRaster = f === 'png' || f === 'jpeg' || f === 'tiff' || f === 'bmp';

  const propRow = (labelText: string, control: HTMLElement, note?: string) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('label');
    lab.textContent = labelText;
    row.append(lab, control);
    box.appendChild(row);
    if (note) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = note;
      box.appendChild(p);
    }
  };

  if (isRaster) {
    const dpi = document.createElement('input');
    dpi.type = 'number'; dpi.min = '72'; dpi.max = '2400'; dpi.step = '1';
    dpi.value = String(state.lastDpi);
    dpi.style.width = '92px';
    dpi.id = 'exp-dpi';
    dpi.setAttribute('aria-label', 'Resolution in DPI');
    dpi.addEventListener('change', () => {
      const v = parseInt(dpi.value, 10);
      state.lastDpi = Number.isFinite(v) ? Math.min(2400, Math.max(72, v)) : 300;
      dpi.value = String(state.lastDpi);
      updateExportSummary();
      renderScanWarnings();
    });
    propRow(t('export.dpi'), dpi, state.lastDpi < 300 ? t('export.dpiLow') : undefined);

    if (f !== 'jpeg') {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!state.lastTransparent;
      cb.id = 'exp-transparent';
      cb.addEventListener('change', () => { state.lastTransparent = cb.checked; updateExportSummary(); });
      propRow(t('export.transparent'), cb);
    } else {
      const q = document.createElement('input');
      q.type = 'number'; q.min = '10'; q.max = '100';
      q.value = String(state.lastJpegQuality);
      q.style.width = '92px';
      q.id = 'exp-quality';
      q.setAttribute('aria-label', 'JPEG quality');
      q.addEventListener('change', () => {
        const v = parseInt(q.value, 10);
        state.lastJpegQuality = Number.isFinite(v) ? Math.min(100, Math.max(10, v)) : 90;
        q.value = String(state.lastJpegQuality);
        updateExportSummary();
      });
      propRow(t('export.jpegQuality'), q, t('export.jpegWarn'));
      state.lastTransparent = false;
    }
  } else {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!state.lastTransparent;
    cb.id = 'exp-transparent';
    cb.addEventListener('change', () => { state.lastTransparent = cb.checked; updateExportSummary(); });
    propRow(t('export.omitBg'), cb, f === 'dxf' ? t('export.dxfNote') : undefined);
    if (f === 'pdf' || f === 'ai' || f === 'eps') renderCmykOptions(box);
  }
}

/** v1.2: CMYK (DeviceCMYK) colour for vector print files — parity with the reference generator. */
function renderCmykOptions(box: HTMLElement): void {
  const row = document.createElement('div');
  row.className = 'prop';
  const lab = document.createElement('label');
  lab.htmlFor = 'exp-cmyk';
  lab.textContent = t('export.cmyk');
  const cb = document.createElement('input');
  cb.type = 'checkbox'; cb.id = 'exp-cmyk'; cb.checked = state.lastCmyk;
  row.append(cb, lab);
  box.appendChild(row);
  if (!state.lastCmyk) {
    cb.addEventListener('change', () => { state.lastCmyk = cb.checked; renderFormatOptions(); updateExportSummary(); });
    return;
  }
  cb.addEventListener('change', () => { state.lastCmyk = cb.checked; renderFormatOptions(); updateExportSummary(); });
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = t('export.cmykNote');
  box.appendChild(note);
  const mk = (label: string, vals: [number, number, number, number]) => {
    const r = document.createElement('div');
    r.className = 'cmyk-row';
    r.dir = 'ltr';
    const l = document.createElement('span');
    l.textContent = label;
    r.appendChild(l);
    ['C', 'M', 'Y', 'K'].forEach((ch, i) => {
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '100'; inp.step = '1'; inp.value = String(vals[i]);
      inp.setAttribute('aria-label', `${label} ${ch} %`);
      inp.title = `${ch} %`;
      inp.addEventListener('change', () => {
        const v = Math.min(100, Math.max(0, Math.round(Number(inp.value) || 0)));
        vals[i] = v; inp.value = String(v); updateExportSummary();
      });
      r.appendChild(inp);
    });
    box.appendChild(r);
  };
  mk(t('prop.bars'), state.cmykFg);
  mk(t('prop.background'), state.cmykBg);
}

function openExportDialog(): void {
  if (!state.validation?.ok || !state.geometry) {
    toast(t('export.fixFirst'));
    return;
  }
  clearExportResult();
  ($('export-filename') as HTMLInputElement).value = defaultFileName();
  state.exportPath = null;
  $('export-dest').textContent = t('export.noDest');
  renderFormatList();
  renderFormatOptions();
  updateExportSummary();
  renderLinkCheck();
  ($('export-dialog') as HTMLDialogElement).showModal();
}

/* ---- Barcode and product details from a GS1 link ---- */

let madeFrom = '';
let details: { product: ProductDetails; link: string; at: Date; used: boolean } | null = null;

function linkStatus(kind: 'ok' | 'bad' | '', text: string): void {
  $('gs1link-status').textContent = text;
  $('gs1link-status').className = `link-status ${kind}`;
}

/** Makes the barcode from the link in the box. Leaving the box does it once per link, so later edits of the data stay; pasting always does it. */
function createFromLink(pasted = false): void {
  const link = ($('gs1link') as HTMLInputElement).value.trim();
  if (link === madeFrom && !pasted) return;
  madeFrom = link;
  setDetails(null);
  const p = link ? parseGs1Link(link) : null;
  ($('btn-gs1link-get') as HTMLButtonElement).disabled = !p?.ok;
  if (!p) { linkStatus('', ''); return; }
  if (!p.ok) { linkStatus('bad', p.reason); return; }
  const made = linkBarcode(p, state.symbology);
  if (made.symbology !== state.symbology) applySymbology(made.symbology);
  state.options.addon = '';
  syncAddonRow();
  ($('data') as HTMLTextAreaElement).value = state.data = made.data;
  markDirty();
  renderProperties();
  recompute();
  linkStatus('ok', t('gs1link.made', { type: SYMBOLOGIES[made.symbology].name, number: lookupNumber(p.gtin) }));
}

const productName = (p: ProductDetails) => p.name || p.nameAr;

function setDetails(next: typeof details): void {
  if (details?.used) for (const id of ['link-url', 'link-source', 'link-result', 'link-shown']) linkField(id).value = '';
  details = next;
  renderDetails();
}

/** Details belong to one product number. */
function dropOldDetails(): void {
  const g = state.geometry;
  if (details && (!g || barcodeGtin(g.symbology, g.encodedData) !== details.product.gtin)) { setDetails(null); linkStatus('', ''); }
}

async function getDetails(): Promise<void> {
  const link = madeFrom;
  const p = parseGs1Link(link);
  if (!p.ok || !api?.productDetails) return;
  const btn = $('btn-gs1link-get') as HTMLButtonElement;
  btn.disabled = true;
  linkStatus('', t('gs1link.wait'));
  const answer = await api.productDetails(p.gtin).catch((): ProductAnswer => ({ ok: false, reason: 'offline' }));
  if (link !== madeFrom) return; // another link was entered meanwhile
  btn.disabled = false;
  const g = state.geometry;
  if (!g || barcodeGtin(g.symbology, g.encodedData) !== p.gtin) { linkStatus('bad', t('gs1link.other')); return; }
  if (!answer.ok) { setDetails(null); linkStatus('bad', t(`gs1link.${answer.reason}`)); return; }
  linkStatus('', '');
  setDetails({ product: answer.product, link, at: new Date(), used: false });
}

function renderDetails(): void {
  const box = $('gs1link-details');
  box.replaceChildren();
  box.hidden = !details;
  if (!details) return;
  const { product, at, used } = details;
  const dl = document.createElement('dl');
  for (const [key, value] of [['name', product.name], ['nameAr', product.nameAr], ['brand', product.brand], ['company', product.company], ['size', product.size]]) {
    if (!value) continue;
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = t(`gs1link.${key}`);
    dd.textContent = value;
    dd.dir = 'auto';
    dl.append(dt, dd);
  }
  const use = document.createElement('button');
  use.type = 'button';
  use.id = 'btn-gs1link-use';
  use.className = 'btn';
  use.disabled = used;
  use.textContent = t('gs1link.use');
  use.addEventListener('click', () => { if (details) { details.used = true; fillReportFromDetails(); renderDetails(); } });
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = t(used ? 'gs1link.used' : 'gs1link.check', { date: fmtDate(at, true) });
  box.append(dl, use, note);
}

const shownText = (p: ProductDetails) => [productName(p), p.brand, p.company].filter(Boolean).join(' · ').slice(0, 200);

/** The reviewer still records the registry result; the app never confirms it. */
function fillReportFromDetails(): void {
  if (!details?.used) return;
  renderLinkCheck(); // the lists are empty until the export dialog was opened once
  linkField('link-url').value = details.link;
  linkField('link-source').value = 'gs1sa';
  linkField('link-shown').value = shownText(details.product);
}

/* ---- Second-level check: GS1 link and registry lookup ---- */

const linkField = (id: string) => $(id) as HTMLInputElement | HTMLSelectElement;
function linkInput(): LinkCheckInput {
  const input = { link: linkField('link-url').value.trim(), source: linkField('link-source').value, result: linkField('link-result').value, shown: linkField('link-shown').value.trim() };
  return { ...input, fetched: !!details?.used && input.source === 'gs1sa' && input.shown === shownText(details.product) };
}

function renderLinkCheck(): void {
  const fill = (id: string, options: Array<[string, string]>) => {
    const sel = $(id) as HTMLSelectElement;
    const value = sel.value;
    sel.replaceChildren(...options.map(([v, label]) => new Option(label, v)));
    sel.value = value;
  };
  fill('link-source', [['', '—'], ...LOOKUP_SOURCES.map((s): [string, string] => [s.id, s.name ?? t('export.linkSourceLink')])]);
  fill('link-result', [['', t('report.link.r.none')], ...LOOKUP_RESULTS.map((r): [string, string] => [r, t(`report.link.r.${r}`)])]);
  updateLinkStatus();
}

function updateLinkStatus(): void {
  const { link, source } = linkInput();
  const box = $('link-status');
  const r = state.geometry ? compareLink(state.geometry.symbology, state.geometry.encodedData, 'no-decode', link) : null;
  box.textContent = r && link ? r.reason : '';
  box.className = `link-status ${r?.status === 'match' ? 'ok' : 'bad'}`;
  ($('btn-link-open') as HTMLButtonElement).disabled = !lookupUrl(source, link);
}

/** What the reviewer recorded belongs to one link and one source only. */
function resetLookup(): void {
  linkField('link-result').value = '';
  linkField('link-shown').value = '';
  updateLinkStatus();
}

async function openLookup(): Promise<void> {
  const g = state.geometry;
  if (!api || !g) return;
  const { link, source } = linkInput();
  const gtin = barcodeGtin(g.symbology, g.encodedData);
  if (!gtin && source !== 'link') { toast(t('export.linkNoGtin')); return; }
  if (!(await api.openLookup(source, link, gtin ?? ''))) toast(t('export.linkFailed'));
}

/** <App>_<CODE>_<doc-id>_<yyyymmdd> — doc-id = symbology + encoded data (+ add-on). */
function defaultFileName(): string {
  const data = state.validation?.encodedData || state.data;
  const addon = state.validation?.addon ? `-${state.validation.addon}` : '';
  return exportFileName(`${state.symbology}-${data}${addon}`);
}

function updateExportSummary(): void {
  const box = $('export-summary');
  const g = state.geometry;
  if (!g) { box.textContent = ''; return; }
  const size = physicalSizeMm(g);
  const v = state.validation!;
  const rows: Array<[string, string]> = [
    [t('sum.barcode'), SYMBOLOGIES[g.symbology].name + (v.addon ? ` + EAN-${v.addon.length}` : '')],
    [t('sum.encoded'), g.encodedData + (v.addon ? ` ${v.addon}` : '') + (v.addedCheckDigit ? ` ${t('sum.checkAdded', { digit: v.addedCheckDigit })}` : '')],
    [t('sum.module'), `${state.options.moduleWidthMm.toFixed(3)} mm`],
    [t('sum.size'), t('sum.sizeVal', { w: fmtNumber(size.widthMm), h: fmtNumber(size.heightMm) })],
  ];
  if (isRasterFormat(state.exportFormat)) {
    rows.push([t('sum.resolution'), `${state.lastDpi} DPI`]);
    if (state.exportFormat === 'jpeg') {
      rows.push([t('sum.jpegQuality'), `${state.lastJpegQuality}/100`]);
      rows.push([t('sum.note'), t('sum.lossy')]);
    }
    rows.push([t('sum.background'), state.exportFormat === 'jpeg' ? t('sum.bgSolid') : state.lastTransparent ? t('sum.bgTransparent') : state.options.bgColor]);
  } else {
    rows.push([t('sum.background'), state.lastTransparent ? t('sum.bgOmitted') : state.options.bgColor]);
    if (state.lastCmyk && state.exportFormat !== 'svg' && state.exportFormat !== 'dxf') {
      rows.push(['CMYK', `${t('prop.bars')} ${state.cmykFg.join('/')} · ${t('prop.background')} ${state.cmykBg.join('/')}`]);
    }
  }
  const table = document.createElement('table');
  for (const [k, val] of rows) {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    td1.textContent = k;
    const td2 = document.createElement('td');
    td2.textContent = val;
    tr.append(td1, td2);
    table.appendChild(tr);
  }
  box.textContent = '';
  box.appendChild(table);
}

async function chooseDestination(): Promise<void> {
  if (!api) return;
  const p = await api.saveExportDialog(defaultFileName(), state.exportFormat);
  if (p) {
    state.exportPath = p;
    const slash = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
    ($('export-filename') as HTMLInputElement).value = p.slice(slash + 1);
    $('export-dest').textContent = p;
  }
}

async function runExport(): Promise<void> {
  if (!api) { toast(t('export.desktopOnly')); return; }
  const g = state.geometry;
  const v = state.validation;
  if (!g || !v?.ok) { toast(t('export.fixFirst')); return; }

  const fileName = ($('export-filename') as HTMLInputElement).value.trim() || defaultFileName();
  // Phone and browser hand the finished file over, so there is no folder to choose first.
  if (!state.exportPath && document.documentElement.dataset.files === 'deliver') state.exportPath = await api.saveExportDialog(fileName, state.exportFormat);
  const directory = state.exportPath ? state.exportPath.slice(0, Math.max(state.exportPath.lastIndexOf('\\'), state.exportPath.lastIndexOf('/'))) : '';
  if (!directory) {
    toast(t('export.chooseFirst'));
    return;
  }

  const settings: ExportSettings = {
    format: state.exportFormat,
    fileName,
    directory,
    dpi: state.lastDpi,
    jpegQuality: state.lastJpegQuality,
    transparentBackground: state.lastTransparent,
    cmyk: state.lastCmyk && ['pdf', 'ai', 'eps'].includes(state.exportFormat),
    cmykFg: [...state.cmykFg] as [number, number, number, number],
    cmykBg: [...state.cmykBg] as [number, number, number, number],
  };

  const exporting = barcodeKey();
  const btn = $('btn-export-run') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = t('export.running');
  try {
    const res = await api.runExport({
      symbology: state.symbology,
      encodedData: v.encodedData,
      options: geomOptions(v),
      gs1Elements: v.gs1Elements,
      hrtPrefix: hrtPrefixFor(state.symbology, state.data),
      settings,
      verify: true,
    });
    const box = $('export-result');
    box.textContent = '';
    if (!res.ok || !res.result) {
      box.appendChild(msgEl('error', t('export.failed', { error: res.error ?? 'unknown error' })));
      return;
    }
    // The barcode may have changed while the file was being written: no report then.
    const current = exporting === barcodeKey();
    state.lastResult = current ? res.result : null;
    state.lastVerification = current ? res.verification ?? null : null;
    state.exportedKey = current ? exporting : null;

    box.appendChild(msgEl('ok', t('export.saved', { path: res.result.path, kb: (res.result.bytes / 1024).toFixed(1) })));
    for (const n of res.result.notes) box.appendChild(msgEl('info', n));
    if (res.verification) {
      box.appendChild(msgEl(res.verification.ok ? 'ok' : 'warning', t('export.verification', { message: res.verification.message })));
      if (v.addon) box.appendChild(msgEl('info', t('export.addonStructural', { len: v.addon.length, addon: v.addon })));
      if (res.verification.details) {
        for (const d of res.verification.details) box.appendChild(msgEl('info', d));
      }
    }
    ($('btn-report') as HTMLButtonElement).disabled = !current;
  } finally {
    btn.disabled = false;
    btn.textContent = t('export.run');
  }
}

/* ---------------------------------------------------------------- */
/* Verification report                                               */
/* ---------------------------------------------------------------- */

/** Report language: Tier-1 only (English / Arabic) unless more are approved. */
function reportLang(): string { return lang().code === 'ar' ? 'ar' : 'en'; }

const REPORT_CSS = `
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; max-width: 820px; margin: 28px auto; color: #111827; padding: 0 16px; }
  h2 { font-size: 15px; margin-top: 26px; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  td, th { border: 1px solid #d1d5db; padding: 6px 10px; text-align: start; font-size: 13px; vertical-align: top; }
  th { background: #f3f4f6; }
  .svgbox { text-align: center; padding: 18px; border: 1px solid #d1d5db; border-radius: 8px; }
  .note { background: #fef3c7; border: 1px solid #fde68a; padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-top: 18px; }
  .ok { color: #166534; font-weight: 600; } .bad { color: #b91c1c; font-weight: 600; }
  .pending { color: #92400e; font-weight: 600; }
  table.appr th, table.signoff th { width: 38%; } table.signoff td { height: 26px; } table.signoff { break-inside: avoid; }
  .meta { color: #5B6B82; font-size: 12px; } code { font-family: Consolas, monospace; }
  table.gs1 td, table.gs1 th { font-size: 12px; padding: 4px 8px; }
  @media print { .svgbox { break-inside: avoid; } tr { break-inside: avoid; } }`;

function reportDocId(kind: 'VR' | 'BVR'): string {
  const c = FEATURE_CUSTOMER_DETAILS ? `${getIdentity().customer.code}-` : '';
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  return `BS-${c}${kind}-${stamp}`;
}

function buildReportHtml(): string {
  const g = state.geometry!;
  const v = state.validation!;
  const info = SYMBOLOGIES[g.symbology];
  const size = physicalSizeMm(g);
  const svg = exportSvg(g, { format: 'svg', fileName: 'report', directory: '', transparentBackground: false } as ExportSettings);
  const ver = state.lastVerification;
  const field = (id: string) => ($(id) as HTMLInputElement | HTMLTextAreaElement).value.trim();
  const approval = { product: field('appr-product'), approved: field('appr-number'), source: field('appr-source') };
  const decode = ver && !ver.ok ? 'decode-failed' : ver && ver.decoded !== null ? 'decoded-ok' : 'no-decode';
  const approvalResult = compareApproved(g.symbology, g.encodedData, decode, approval.approved);
  const link = linkInput();
  const linkResult = compareLink(g.symbology, g.encodedData, decode, link.link);
  const rl = reportLang();
  return withLang(rl, () => {
    const docId = reportDocId('VR');
    const ch = reportChrome(docId, t('report.title'));
    const gs1Table = gs1ReportTable(v.gs1Elements);
    return `<!DOCTYPE html>
<html lang="${rl}" dir="${rl === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escH(exportFileName(docId))}</title>
<style>${REPORT_CSS}${ch.css}</style></head><body>
${ch.header}
<p class="meta" dir="ltr">${escH(creatorString())}</p>

<h2>${escH(t('report.symbol'))}</h2>
<div class="svgbox" dir="ltr">${svg.data}</div>

<h2>${escH(t('report.input'))}</h2>
<table>
<tr><th>${escH(t('report.type'))}</th><td dir="ltr">${escH(info.name)}${v.addon ? ` + EAN-${v.addon.length}` : ''}</td></tr>
<tr><th>${escH(t('report.entered'))}</th><td dir="ltr"><code>${escH(state.data)}</code></td></tr>
<tr><th>${escH(t('report.encoded'))}</th><td dir="ltr"><code>${escH(g.encodedData)}</code>${v.addon ? ` <code>${escH(v.addon)}</code>` : ''}</td></tr>
<tr><th>${escH(t('report.checkStatus'))}</th><td dir="ltr">${escH(v.checkDigitNote ?? 'n/a')}</td></tr>
${v.prefixInfo ? `<tr><th>${escH(t('left.prefix'))}</th><td dir="ltr">${escH(v.prefixInfo.label)}</td></tr>` : ''}
<tr><th>${escH(t('report.module'))}</th><td dir="ltr">${state.options.moduleWidthMm.toFixed(3)} mm${EAN_UPC.includes(g.symbology) ? ` (${Math.round((state.options.moduleWidthMm / GS1_X_TARGET) * 100)}%)` : ''}</td></tr>
<tr><th>${escH(t('report.artwork'))}</th><td dir="ltr">${size.widthMm.toFixed(2)} × ${size.heightMm.toFixed(2)} mm (${Math.round(g.quietLeft)}/${Math.round(g.quietRight)} modules)</td></tr>
</table>

${gs1Table ? `<h2>${escH(t('report.gs1'))}</h2>${gs1Table}` : ''}

<h2>${escH(t('report.decode'))}</h2>
${ver
    ? `<p class="${ver.ok ? 'ok' : 'bad'}" dir="ltr">${escH(ver.message)}</p>
       <table>
       <tr><th>${escH(t('report.expected'))}</th><td dir="ltr"><code>${escH(ver.expected)}</code></td></tr>
       <tr><th>${escH(t('report.decoded'))}</th><td dir="ltr"><code>${escH(ver.decoded ?? '(no decode)')}</code> ${ver.decodedFormat ? `(${escH(ver.decodedFormat)})` : ''}</td></tr>
       </table>
       ${ver.details ? `<ul dir="ltr">${ver.details.map((d) => `<li>${escH(d)}</li>`).join('')}</ul>` : ''}`
    : `<p>${escH(t('report.noVerify'))}</p>`}

${approvalSectionHtml(approval, approvalResult, t)}
${linkCheckHtml(link, linkResult, t)}
${signOffHtml(t)}

<div class="note">${escH(t('report.important'))}</div>
${ch.footer}
</body></html>`;
  });
}

/* ---------------------------------------------------------------- */
/* Batch generation (1–20 barcodes at once)                          */
/* ---------------------------------------------------------------- */

interface BatchEntry {
  line: string;
  validation: ValidationResult;
  geometry: BarcodeGeometry | null;
}

let batchEntries: BatchEntry[] = [];
let batchDirectory: string | null = null;
let batchMode: 'multipage-pdf' | 'individual' = 'multipage-pdf';
let batchFormat: ExportFormatId = 'png';
let batchResults: BatchItemResult[] | null = null;

/** v1.2: 50 per run (parity with the reference generator); lines or commas. */
const BATCH_MAX = 50;

function allBatchValues(): string[] {
  const raw = ($('batch-lines') as HTMLTextAreaElement).value;
  return raw.split(/\r?\n|,/).map((l) => l.trim()).filter((l) => l.length > 0);
}
function batchLines(): string[] { return allBatchValues().slice(0, BATCH_MAX); }

function updateBatchCount(): void {
  const all = allBatchValues().length;
  const n = Math.min(all, BATCH_MAX);
  $('batch-count').textContent = t('left.batchCount', { n, max: BATCH_MAX }) + (all > BATCH_MAX ? ` — ${all - BATCH_MAX} ✕` : '');
  $('batch-count').title = all > BATCH_MAX ? t('batch.ignored', { n: all - BATCH_MAX, max: BATCH_MAX }) : '';
  ($('btn-batch') as HTMLButtonElement).disabled = n === 0;
  $('batch-hint').textContent = t('left.batchHint', { max: BATCH_MAX });
  ($('batch-lines') as HTMLTextAreaElement).setAttribute('aria-label', t('left.batchAria', { max: BATCH_MAX }));
}

function prepareBatch(): BatchEntry[] {
  const lines = batchLines();
  return lines.map((line) => {
    const validation = validate(state.symbology, line, state.options);
    let geometry: BarcodeGeometry | null = null;
    if (validation.ok) {
      try {
        geometry = computeGeometry({
          symbology: state.symbology,
          encodedData: validation.encodedData,
          options: geomOptions(validation),
          gs1Elements: validation.gs1Elements,
          hrtPrefix: hrtPrefixFor(state.symbology, line),
          rawFn: rawFnBrowser,
        });
      } catch (err) {
        validation.ok = false;
        validation.errors.push({ code: 'ENCODE_FAIL', message: t('msg.encodeFail', { error: cleanEncoderError(err instanceof Error ? err.message : String(err)) }) });
      }
    }
    return { line, validation, geometry };
  });
}

function drawBatchCard(canvas: HTMLCanvasElement, g: BarcodeGeometry): void {
  const ppm = Math.max(1, Math.min(2, Math.floor(190 / Math.max(g.totalWidthModules, 1))));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(g.totalWidthModules * ppm * dpr);
  canvas.height = Math.round(g.totalHeightModules * ppm * dpr);
  canvas.style.width = `${g.totalWidthModules * ppm}px`;
  canvas.style.height = `${g.totalHeightModules * ppm}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = g.options.bgColor;
  ctx.fillRect(0, 0, g.totalWidthModules * ppm, g.totalHeightModules * ppm);
  const ox = (m: number) => (m - g.originXModules + g.quietLeft) * ppm;
  const oy = (m: number) => (m - g.originYModules + g.quietTop) * ppm;
  ctx.fillStyle = g.options.fgColor;
  for (const r of g.dark) ctx.fillRect(ox(r.x), oy(r.y), Math.max(r.w * ppm, 0.6), Math.max(r.h * ppm, 0.6));
  const fontPx = g.text.length > 0 ? g.text[0].fontSizeModules * ppm : 0;
  if (fontPx > 0) {
    ctx.font = `${fontPx}px Arial, Helvetica, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    for (const t of g.text) {
      ctx.textAlign = t.align === 'center' ? 'center' : t.align === 'right' ? 'right' : 'left';
      ctx.fillText(t.text, ox(t.x), oy(t.y));
    }
  }
}

function openBatchDialog(): void {
  batchEntries = prepareBatch();
  batchResults = null;
  batchDirectory = null;
  ($('btn-batch-run') as HTMLButtonElement).disabled = false;
  ($('btn-batch-report') as HTMLButtonElement).disabled = true;
  $('batch-result').textContent = '';
  $('batch-dest').textContent = t('batch.noFolder');
  ($('batch-base-name') as HTMLInputElement).value = exportFileName(`batch-${state.symbology}`);
  renderBatchPreview();
  renderBatchModes();
  renderBatchOptions();
  ($('batch-dialog') as HTMLDialogElement).showModal();
}

function renderBatchPreview(): void {
  const box = $('batch-preview');
  box.textContent = '';
  const okCount = batchEntries.filter((e) => e.validation.ok).length;
  const ignored = allBatchValues().length - batchEntries.length;
  $('batch-summary').textContent = t('batch.summary', { n: batchEntries.length, type: SYMBOLOGIES[state.symbology].name, ok: okCount, bad: batchEntries.length - okCount })
    + (ignored > 0 ? ` ${t('batch.ignored', { n: ignored, max: BATCH_MAX })}` : '');
  for (const entry of batchEntries) {
    const card = document.createElement('div');
    card.className = 'batch-card' + (entry.validation.ok ? '' : ' err');
    if (entry.geometry) {
      const canvas = document.createElement('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Barcode for ${entry.line}`);
      drawBatchCard(canvas, entry.geometry);
      card.appendChild(canvas);
    }
    const data = document.createElement('div');
    data.className = 'batch-data';
    data.textContent = entry.validation.ok ? entry.validation.encodedData : entry.line;
    data.title = entry.line;
    card.appendChild(data);
    if (!entry.validation.ok) {
      card.appendChild(msgEl('error', entry.validation.errors[0]?.message ?? t('batch.invalid')));
    } else if (entry.validation.addedCheckDigit) {
      card.appendChild(msgEl('info', t('batch.checkAdded', { digit: entry.validation.addedCheckDigit })));
    }
    box.appendChild(card);
  }
}

function renderBatchModes(): void {
  const box = $('batch-mode-list');
  box.textContent = '';
  const modes: Array<[string, string, string]> = [
    ['multipage-pdf', t('batch.pdf'), t('batch.pdfDesc')],
    ['individual', t('batch.individual'), t('batch.individualDesc')],
  ];
  for (const [id, name, desc] of modes) {
    const item = document.createElement('label');
    item.className = 'format-item' + (batchMode === id ? ' selected' : '');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'batch-mode';
    radio.value = id;
    radio.checked = batchMode === id;
    radio.addEventListener('change', () => {
      batchMode = id as typeof batchMode;
      renderBatchModes();
      renderBatchOptions();
    });
    const text = document.createElement('span');
    const n = document.createElement('div');
    n.className = 'fname';
    n.textContent = name;
    const d = document.createElement('div');
    d.className = 'fdesc';
    d.textContent = desc;
    text.append(n, d);
    item.append(radio, text);
    box.appendChild(item);
  }
}

function renderBatchOptions(): void {
  const box = $('batch-options');
  box.textContent = '';
  if (batchMode === 'individual') {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('label');
    lab.htmlFor = 'batch-format';
    lab.textContent = t('batch.fileFormat');
    const sel = document.createElement('select');
    sel.id = 'batch-format';
    for (const f of FORMAT_META) {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = f.name;
      if (f.id === batchFormat) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => { batchFormat = sel.value as ExportFormatId; renderBatchOptions(); });
    row.append(lab, sel);
    box.appendChild(row);
    if (batchFormat === 'png' || batchFormat === 'jpeg' || batchFormat === 'tiff') {
      const dpiRow = document.createElement('div');
      dpiRow.className = 'prop';
      const dpiLab = document.createElement('label');
      dpiLab.htmlFor = 'batch-dpi';
      dpiLab.textContent = t('export.dpi');
      const dpi = document.createElement('input');
      dpi.type = 'number'; dpi.min = '72'; dpi.max = '2400'; dpi.value = String(state.lastDpi);
      dpi.id = 'batch-dpi';
      dpi.addEventListener('change', () => {
        const v = parseInt(dpi.value, 10);
        state.lastDpi = Number.isFinite(v) ? Math.min(2400, Math.max(72, v)) : 300;
      });
      dpiRow.append(dpiLab, dpi);
      box.appendChild(dpiRow);
    }
  } else {
    box.appendChild(msgEl('info', t('batch.pdfInfo')));
  }
}

async function chooseBatchDirectory(): Promise<void> {
  if (!api) return;
  const dir = await api.batchDirDialog(($('batch-base-name') as HTMLInputElement).value || 'batch');
  if (dir) {
    batchDirectory = dir;
    $('batch-dest').textContent = dir;
  }
}

async function runBatchExport(): Promise<void> {
  if (!api) { toast(t('export.desktopOnly')); return; }
  if (!batchDirectory) { toast(t('batch.chooseFirst')); return; }
  const okEntries = batchEntries.filter((e) => e.validation.ok && e.geometry);
  if (okEntries.length === 0) { toast(t('batch.noneValid')); return; }
  const items: BatchItem[] = okEntries.map((e) => ({
    symbology: state.symbology,
    encodedData: e.validation.encodedData,
    options: geomOptions(e.validation),
    gs1Elements: e.validation.gs1Elements,
    hrtPrefix: hrtPrefixFor(state.symbology, e.line),
    sourceLine: e.line,
  }));
  const baseName = (($('batch-base-name') as HTMLInputElement).value.trim() || `batch-${state.symbology}`).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60);
  const btn = $('btn-batch-run') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = t('export.running');
  try {
    const res = await api.exportBatch({
      items,
      mode: batchMode,
      format: batchFormat,
      directory: batchDirectory,
      baseName,
      dpi: state.lastDpi,
      jpegQuality: state.lastJpegQuality,
      transparentBackground: state.lastTransparent,
      verify: true,
      cmyk: state.lastCmyk && (batchMode === 'multipage-pdf' || ['pdf', 'ai', 'eps'].includes(batchFormat)),
      cmykFg: [...state.cmykFg],
      cmykBg: [...state.cmykBg],
    });
    const box = $('batch-result');
    box.textContent = '';
    if (!res.ok || !res.results) {
      box.appendChild(msgEl('error', t('batch.failed', { error: res.error ?? 'unknown error' })));
      return;
    }
    batchResults = res.results;
    const passCount = res.results.filter((r) => r.ok && (r.verification ? r.verification.ok : true)).length;
    box.appendChild(msgEl('ok', t('batch.exported', { ok: res.results.filter((r) => r.ok).length, n: items.length, dir: batchDirectory })));
    box.appendChild(msgEl(res.results.every((r) => r.ok) ? 'ok' : 'warning', t('batch.verified', { pass: passCount, n: res.results.length })));
    for (const r of res.results) {
      const entry = okEntries[r.index];
      const label = entry ? entry.line : `#${r.index + 1}`;
      if (!r.ok) box.appendChild(msgEl('error', `${label}: ${r.error ?? 'failed'}`));
      else if (r.verification && !r.verification.ok) box.appendChild(msgEl('warning', `${label}: ${r.verification.message}`));
      else box.appendChild(msgEl('info', `${label} → ${r.path?.split(/[\\/]/).pop()}`));
    }
    ($('btn-batch-report') as HTMLButtonElement).disabled = false;
    ($('btn-batch-run') as HTMLButtonElement).disabled = false;
  } finally {
    btn.disabled = false;
    btn.textContent = t('batch.run');
  }
}

function buildBatchReportHtml(): string {
  const okEntries = batchEntries.filter((e) => e.validation.ok && e.geometry);
  const rl = reportLang();
  return withLang(rl, () => {
    const docId = reportDocId('BVR');
    const ch = reportChrome(docId, t('report.batchTitle', { type: SYMBOLOGIES[state.symbology].name }));
    const rows = (batchResults ?? []).map((r) => {
      const entry = okEntries[r.index];
      const svg = entry?.geometry ? exportSvg(entry.geometry, { format: 'svg', fileName: 'report', directory: '', transparentBackground: false } as ExportSettings).data : '';
      const ver = r.verification;
      return `<tr><td style="width:280px" dir="ltr">${svg}</td><td dir="ltr"><code>${escH(entry?.line ?? '')}</code><br><small>${escH(entry?.validation.encodedData ?? '')}</small>${gs1ReportTable(entry?.validation.gs1Elements)}</td>
      <td dir="ltr">${r.ok ? `<span class="ok">${escH(t('report.savedOk'))}</span>` : `<span class="bad">${escH(t('report.error'))}: ${escH(r.error ?? '')}</span>`}<br>
      ${ver ? (ver.ok ? `<span class="ok">${escH(ver.message)}</span>` : `<span class="bad">${escH(ver.message)}</span>`) : ''}</td><td style="min-width:110px"></td></tr>`;
    }).join('');
    return `<!DOCTYPE html>
<html lang="${rl}" dir="${rl === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escH(exportFileName(docId))}</title>
<style>${REPORT_CSS}${ch.css}</style></head><body>
${ch.header}
<p class="meta" dir="ltr">${escH(creatorString())}</p>
<table><tr><th>${escH(t('report.symbol'))}</th><th>${escH(t('report.data'))}</th><th>${escH(t('report.result'))}</th><th>${escH(t('report.appr.approved'))}</th></tr>${rows}</table>
<p class="meta">${escH(t('report.appr.note'))}</p>
${signOffHtml(t)}
<div class="note">${escH(t('report.important'))}</div>
${ch.footer}
</body></html>`;
  });
}

/* ---------------------------------------------------------------- */
/* Toast + misc                                                      */
/* ---------------------------------------------------------------- */

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(message: string): void {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

/* ---------------------------------------------------------------- */
/* Wiring                                                            */
/* ---------------------------------------------------------------- */

/** Re-render everything that carries translated text (language switch). */
function rerenderAll(): void {
  renderDetails();
  renderPresets();
  renderProperties();
  renderFormatList();
  if (($('export-dialog') as HTMLDialogElement).open) renderFormatOptions();
  recompute();
  updateBatchCount();
  updateProjectStatus();
  void refreshRecents();
  renderContext();
}

function isTyping(e: KeyboardEvent): boolean {
  return /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');
}

/** Keyboard shortcuts (v1.2: the native English menu is gone; the shell owns them). */
function onKeys(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const k = e.key.toLowerCase();
  if (k === 'n') { e.preventDefault(); void newProjectAction(); }
  else if (k === 'o') { e.preventDefault(); void openProjectDialog(); }
  else if (k === 's') { e.preventDefault(); void saveProject(e.shiftKey); }
  else if (k === 'e' && e.shiftKey) { e.preventDefault(); openBem(); }
  else if (k === 'e') { e.preventDefault(); openExportDialog(); }
  else if (k === 'b') { e.preventDefault(); openBatchDialog(); }
  else if ((k === '+' || k === '=') && !isTyping(e)) { e.preventDefault(); state.zoom = Math.min(20, (state.zoom ?? fitZoom()) + 1); renderPreview(); }
  else if (k === '-' && !isTyping(e)) { e.preventDefault(); state.zoom = Math.max(1, (state.zoom ?? fitZoom()) - 1); renderPreview(); }
  else if (k === '0' && !isTyping(e)) { e.preventDefault(); state.zoom = null; renderPreview(); }
}

async function init(): Promise<void> {
  exposeTestHooks();
  if (api?.productDetails) {
    document.documentElement.dataset.lookup = 'ask';
    document.querySelector<HTMLElement>('.status-offline [data-i18n]')!.dataset.i18n = 'app.offlineAsk';
    $('btn-gs1link-get').hidden = false;
  }
  $('gs1link-hint').dataset.i18n = api?.productDetails ? 'gs1link.hintAsk' : 'gs1link.hint';
  await initShell({
    api: api ?? {},
    toast,
    onBatch: () => { ($('batch-lines') as HTMLElement).focus(); if (batchLines().length > 0) openBatchDialog(); },
    commands: [
      { id: 'new', label: () => t('toolbar.newTitle'), keys: 'Ctrl N', run: () => { void newProjectAction(); } },
      { id: 'open', label: () => t('toolbar.openTitle'), keys: 'Ctrl O', run: () => { void openProjectDialog(); } },
      { id: 'save', label: () => t('toolbar.saveTitle'), keys: 'Ctrl S', run: () => { void saveProject(false); } },
      { id: 'export', label: () => t('toolbar.exportTitle'), keys: 'Ctrl E', run: openExportDialog },
      { id: 'batch', label: () => t('left.batchButtonTitle'), keys: 'Ctrl B', run: openBatchDialog },
      { id: 'bem', label: () => t('bem.title') || 'Batch Export Manager', keys: 'Ctrl Shift E', run: openBem },
      ...(FEATURE_CUSTOMER_DETAILS ? [{ id: 'customer', label: () => t('palette.switchCustomer'), run: () => openPalette('customers') }] : []),
      { id: 'settings', label: () => t('nav.settings'), run: () => openSettings() },
      ...(LANG_CHOICE ? [{ id: 'language', label: () => t('app.language'), run: () => openSettings('appearance') }] : []),
      { id: 'theme', label: () => t('app.theme'), run: () => ($('btn-theme') as HTMLElement).click() },
      { id: 'about', label: () => t('nav.about'), keys: 'F1', run: openAbout },
      { id: 'shortcuts', label: () => t('nav.shortcuts'), keys: '?', run: openShortcuts },
      { id: 'contact', label: () => t('app.contact'), run: () => { void api?.openContact?.(); } },
    ],
  });
  initEditor();
  initBatchManager({ toast });
  onLangChange(rerenderAll);
  onIdentityChange(() => {
    renderPreview();
    if (state.lastResult) ($('btn-report') as HTMLButtonElement).disabled = false;
    if (FEATURE_CUSTOMER_DETAILS) toast(t('toast.customerSwitched', { customer: isolate(getIdentity().customer.legalName) }));
  });
  document.addEventListener('keydown', onKeys);
}

/** v1.3: opens the Batch Export Manager with the current barcode (or the batch list). */
function openBem(fromBatchList = false): void {
  void openBatchManager({
    symbology: state.symbology,
    data: state.data,
    addon: state.options.addon,
    product: details?.used ? productName(details.product) : undefined,
    lines: fromBatchList === true ? allBatchValues() : undefined,
  });
}

/** Hooks used only by the headless acceptance runner (RSL_STEPS_FILE). */
function exposeTestHooks(): void {
  (window as unknown as Record<string, unknown>).__rslTest = {
    state: () => ({ symbology: state.symbology, data: state.data, valid: !!state.validation?.ok, addon: state.validation?.addon ?? null, warnings: state.validation?.warnings.map((w) => w.code) ?? [] }),
    setData: (sym: SymbologyId, data: string) => { applySymbology(sym); ($('data') as HTMLTextAreaElement).value = state.data = data; recompute(); },
    setOption: (k: keyof BarcodeOptions, v: unknown) => { (state.options as unknown as Record<string, unknown>)[k] = v; renderProperties(); recompute(); },
    reportHtml: () => (state.geometry ? buildReportHtml() : ''),
    fileName: () => defaultFileName(),
    announce,
    identity: () => getIdentity(),
    setCustomer: (c: Record<string, string>) => setCustomer(c),
    exportIdentity: () => exportIdentityJson(),
    importIdentity: (j: string) => importIdentityJson(j),
    storage: () => getStorageKind(),
    setLang: (c: string) => setLang(c),
    setPrefs: (p: Record<string, unknown>) => setPrefs(p),
    langs: () => LANGS.map((l) => ({ code: l.code, status: catalogStatus(l.code).status, missing: catalogStatus(l.code).missing })),
    batchReportHtml: () => buildBatchReportHtml(),
    bemOpen: () => openBem(),
    bemState: () => bemTestState(),
    bemSet: (p: Parameters<typeof bemTestSet>[0]) => bemTestSet(p),
    splash: () => { try { sessionStorage.removeItem('rsl-splash'); } catch { /* */ } return showSplash(); },
  };
}

function initEditor(): void {
  fillSymbologySelect();
  const sel = $('symbology') as HTMLSelectElement;
  sel.value = state.symbology;
  $('symbology-desc').textContent = SYMBOLOGIES[state.symbology].description;
  $('data-hint').textContent = SYMBOLOGIES[state.symbology].hint;
  ($('data') as HTMLTextAreaElement).value = state.data;
  syncAddonRow();
  const addonEl = $('addon') as HTMLInputElement;
  addonEl.addEventListener('input', () => {
    addonEl.value = addonEl.value.replace(/\D+/g, '').slice(0, 5);
    state.options.addon = addonEl.value;
    markDirty();
    recompute();
    renderProperties();
  });

  renderPresets();
  renderProperties();
  renderFormatList();
  recompute();
  refreshRecents();
  updateBatchCount();

  sel.addEventListener('change', () => applySymbology(sel.value as SymbologyId));
  const dataEl = $('data') as HTMLTextAreaElement;
  dataEl.addEventListener('input', () => {
    state.data = dataEl.value;
    markDirty();
    recompute();
  });

  $('gs1link').addEventListener('input', (e) => { if (/^insertFrom(Paste|Drop)/.test((e as InputEvent).inputType)) createFromLink(true); });
  $('gs1link').addEventListener('change', () => createFromLink());
  $('btn-gs1link-get').addEventListener('click', () => { void getDetails(); });

  $('btn-new').addEventListener('click', newProjectAction);
  $('btn-open').addEventListener('click', openProjectDialog);
  $('btn-save').addEventListener('click', () => saveProject(false));
  $('btn-export').addEventListener('click', openExportDialog);
  $('btn-bem').addEventListener('click', () => openBem());
  $('nav-bem').addEventListener('click', () => openBem());
  $('btn-batch-bem').addEventListener('click', () => { ($('batch-dialog') as HTMLDialogElement).close(); openBem(true); });
  $('btn-export-run').addEventListener('click', runExport);
  $('btn-export-cancel').addEventListener('click', () => ($('export-dialog') as HTMLDialogElement).close());
  $('btn-browse').addEventListener('click', chooseDestination);
  $('btn-report').addEventListener('click', () => {
    if (api && state.lastResult) api.openReport(buildReportHtml());
  });
  $('link-url').addEventListener('input', () => {
    // A pasted link is normally looked up on its own site.
    const { link, source } = linkInput();
    if (link && !source) linkField('link-source').value = 'link';
    if (!link && source === 'link') linkField('link-source').value = '';
    resetLookup();
  });
  $('link-source').addEventListener('change', resetLookup);
  $('btn-link-open').addEventListener('click', () => { void openLookup(); });
  $('btn-restore-defaults').addEventListener('click', restoreDefaultSizes);

  // Batch generation (1–20 at once).
  const batchEl = $('batch-lines') as HTMLTextAreaElement;
  batchEl.addEventListener('input', updateBatchCount);
  $('btn-batch').addEventListener('click', openBatchDialog);
  $('btn-batch-browse').addEventListener('click', chooseBatchDirectory);
  $('btn-batch-run').addEventListener('click', () => { void runBatchExport(); });
  $('btn-batch-close').addEventListener('click', () => ($('batch-dialog') as HTMLDialogElement).close());
  $('btn-batch-report').addEventListener('click', () => {
    if (api && batchResults) api.openReport(buildBatchReportHtml());
  });

  $('zoom-in').addEventListener('click', () => { state.zoom = Math.min(20, (state.zoom ?? fitZoom()) + 1); renderPreview(); });
  $('zoom-out').addEventListener('click', () => { state.zoom = Math.max(1, (state.zoom ?? fitZoom()) - 1); renderPreview(); });
  $('zoom-fit').addEventListener('click', () => { state.zoom = null; renderPreview(); });
  $('preview-wrap').addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); openExportDialog(); }
  });
  window.addEventListener('resize', () => { if (state.zoom === null) renderPreview(); });

  updateProjectStatus();
  if (api) {
    api.onAction((action, arg) => {
      switch (action) {
        case 'new': void newProjectAction(); break;
        case 'open': openProjectDialog(); break;
        case 'save': saveProject(false); break;
        case 'save-as': saveProject(true); break;
        case 'export': openExportDialog(); break;
        case 'batch': openBatchDialog(); break;
        case 'open-recent': if (arg) openRecent(arg); break;
        case 'zoom-in': state.zoom = Math.min(20, (state.zoom ?? fitZoom()) + 1); renderPreview(); break;
        case 'zoom-out': state.zoom = Math.max(1, (state.zoom ?? fitZoom()) - 1); renderPreview(); break;
        case 'zoom-reset': state.zoom = null; renderPreview(); break;
      }
    });
    api.onRecentsChanged(() => refreshRecents());
    api.onSaveBeforeClose(() => saveProject(false));
  } else {
    toast(t('toast.outside'));
  }
}

document.addEventListener('DOMContentLoaded', () => { void init(); });
