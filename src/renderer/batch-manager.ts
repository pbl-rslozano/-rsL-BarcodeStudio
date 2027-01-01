/**
 * v1.3 — Batch Export Manager (renderer).
 *
 * One dialog that exports one or many barcode records to several formats in a
 * single operation: unified naming templates, persistent destination folders,
 * folder organisation rules, duplicate handling, per-format settings, presets,
 * progress / cancel / retry and a read-back integrity report per file.
 *
 * All file-system work runs in the main process (window.barcodeAPI.bem); this
 * module only builds the job and renders state.
 */
import type { SymbologyId } from '../shared/types';
import { SYMBOLOGIES, SYMBOLOGY_CATEGORIES } from '../shared/symbologies';
import { validate } from '../shared/validators';
import { defaultOptionsFor } from '../shared/symbologies';
import { compareApproved, supportsApproval } from '../shared/approval';
import { PLACEHOLDERS, renderName, validateBaseName } from '../shared/batch/naming';
import { parseCsv, rowsToRecords, MAX_RECORDS } from '../shared/batch/records';
import {
  BEM_FORMATS, BEM_LABEL, BEM_DESC, BEM_EXT, BEM_VECTOR, BUILTIN_PRESETS, DPI_CHOICES, FORMAT_CAPS, ORG_RULES,
  defaultSettings, folderSegments, normaliseFormatConfig, normaliseFormatConfigMap,
} from '../shared/batch/defaults';
import type {
  PlannedFile,   BatchJob, BatchRecord, BemFormat, BemSettings, ConflictAction, ConflictPolicy, ExportPreset, FileResult,
  FormatConfig, JobProgress, JobResult, OrgRule, PlanResult,
} from '../shared/batch/types';
import { t, isolate } from './rsl/i18n';

/* ------------------------------------------------------------------ */
/* Bridge                                                              */
/* ------------------------------------------------------------------ */

interface BemApi {
  getSettings(): Promise<{ settings: BemSettings; initialFolder: string }>;
  saveSettings(s: BemSettings): Promise<BemSettings>;
  restoreDefault(): Promise<BemSettings>;
  checkFolder(p: string): Promise<{ ok: boolean; exists: boolean; writable: boolean; message: string }>;
  browseFolder(start: string): Promise<string | null>;
  createFolder(parent: string, name: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  openFolder(p: string): Promise<string>;
  revealFile(p: string): Promise<void>;
  importRecords(fallback: SymbologyId): Promise<{ ok: boolean; file?: string; records?: BatchRecord[]; warnings?: string[]; error?: string } | null>;
  plan(job: BatchJob): Promise<{ ok: boolean; plan?: PlanResult & { template: string; templateNote?: string }; error?: string }>;
  run(job: BatchJob, opts: { setDefault?: boolean }): Promise<{ ok: boolean; result?: JobResult; error?: string }>;
  cancel(): Promise<boolean>;
  exportPreset(p: ExportPreset): Promise<boolean>;
  importPresets(): Promise<{ presets: ExportPreset[]; errors: string[] } | null>;
  onProgress(h: (p: JobProgress) => void): () => void;
}
const bem = (): BemApi | undefined => (window as unknown as { barcodeAPI?: { bem?: BemApi } }).barcodeAPI?.bem;

/** Translated string with an English fallback (keys live in i18n/en.json). */
function tr(key: string, en: string, params?: Record<string, string | number>): string {
  const s = t(key, params);
  if (s) return s;
  return params ? en.replace(/\{(\w+)\}/g, (m, p) => (p in params ? String(params[p]) : m)) : en;
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

interface BemState {
  settings: BemSettings;
  destination: string;
  setDefault: boolean;
  records: BatchRecord[];
  editFormat: BemFormat;
  tab: 'export' | 'records' | 'formats';
  plan: (PlanResult & { template: string; templateNote?: string }) | null;
  folder: { ok: boolean; message: string } | null;
  running: boolean;
  progress: JobProgress | null;
  result: JobResult | null;
  lastJob: BatchJob | null;
  decisions: Record<string, ConflictAction>;
  confirm: null | 'overwrite' | 'ask';
  presetId: string;
  /** Import warnings; kept until the list is cleared. */
  notes: string[];
}

let S: BemState | null = null;
let defaults: { symbology: SymbologyId; data: string; addon?: string } = { symbology: 'ean13', data: '' };
let unsubscribe: (() => void) | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let planTimer: ReturnType<typeof setTimeout> | null = null;
let toastFn: (m: string) => void = () => {};

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;
const dlg = () => document.getElementById('bem-dialog') as HTMLDialogElement;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Array<Node | string | null | undefined | false>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

function persist(): void {
  if (!S) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (S) void bem()?.saveSettings(S.settings); }, 300);
}
/** Fields edited in this dialog that must survive a settings reload from disk. */
const pick = (s: BemSettings) => ({ template: s.template, formats: s.formats, formatConfig: s.formatConfig, organize: s.organize, conflictPolicy: s.conflictPolicy, customPresets: s.customPresets });

function schedulePlan(): void {
  if (planTimer) clearTimeout(planTimer);
  planTimer = setTimeout(() => { void refreshPlan(); }, 250);
}

/* ------------------------------------------------------------------ */
/* Public entry                                                        */
/* ------------------------------------------------------------------ */

export function initBatchManager(opts: { toast: (m: string) => void }): void {
  toastFn = opts.toast;
}

export async function openBatchManager(from: { symbology: SymbologyId; data: string; addon?: string; product?: string; lines?: string[] }): Promise<void> {
  const api = bem();
  defaults = { symbology: from.symbology, data: from.data, addon: from.addon };
  let settings: BemSettings;
  let initialFolder: string;
  if (api) {
    const r = await api.getSettings();
    settings = r.settings;
    initialFolder = r.initialFolder;
  } else {
    settings = defaultSettings('C:\\Users\\you\\Documents');
    initialFolder = settings.defaultDestination;
  }
  const lines = (from.lines ?? []).filter((l) => l.trim());
  const records: BatchRecord[] = lines.length
    ? lines.map((l) => ({ data: l.trim(), symbology: from.symbology, selected: true }))
    : [{ data: from.data.trim(), symbology: from.symbology, addon: from.addon || undefined, ...(from.product ? { product: from.product } : {}), selected: true }];
  S = {
    settings, destination: initialFolder, setDefault: false, records, editFormat: settings.formats[0] ?? 'svg',
    tab: 'export', plan: null, folder: null, running: false, progress: null, result: null, lastJob: null,
    decisions: {}, confirm: null, notes: [], presetId: settings.activePresetId ?? '',
  };
  unsubscribe?.();
  unsubscribe = api?.onProgress((p) => onProgress(p)) ?? null;
  const d = dlg();
  render();
  if (!d.open) d.showModal();
  // Click on the dimmed area outside the manager closes it (not while an export runs).
  d.onclick = (e) => { if (e.target === d && !S?.running) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } };
  d.onclose = () => { unsubscribe?.(); unsubscribe = null; if (S?.running) void bem()?.cancel(); };
  void checkFolder();
  void refreshPlan();
}

/* ------------------------------------------------------------------ */
/* Job                                                                 */
/* ------------------------------------------------------------------ */

function buildJob(extra: Partial<BatchJob> = {}): BatchJob {
  const s = S!.settings;
  return {
    records: S!.records,
    formats: s.formats,
    formatConfig: s.formatConfig,
    template: s.template,
    destination: S!.destination,
    organize: s.organize,
    conflictPolicy: s.conflictPolicy,
    decisions: S!.decisions,
    validate: s.validate,
    verifyFiles: s.verifyFiles,
    zip: s.zip,
    summary: s.summary,
    overrides: s.overrides,
    projectName: s.projectName,
    ...extra,
  };
}

async function refreshPlan(): Promise<void> {
  const api = bem();
  if (!S || !api) return;
  const r = await api.plan(buildJob());
  if (!S) return;
  S.plan = r.ok ? r.plan! : null;
  renderSummary();
  renderNamePreview();
  renderRecordStatus();
}

async function checkFolder(): Promise<void> {
  const api = bem();
  if (!S || !api) return;
  const r = await api.checkFolder(S.destination);
  if (!S) return;
  S.folder = r;
  renderFolderStatus();
}

function onProgress(p: JobProgress): void {
  if (!S) return;
  S.progress = p;
  renderProgress();
}

let pendingExtra: Partial<BatchJob> = {};
/** Existing files the pending export would touch (all planned files, or only the retried ones). */
function conflictFiles(): PlannedFile[] {
  if (!S?.plan) return [];
  const only = pendingExtra.only ? new Set(pendingExtra.only) : null;
  return S.plan.files.filter((f) => f.exists && (!only || only.has(f.key)));
}

async function startExport(confirmed = false, extra: Partial<BatchJob> = {}): Promise<void> {
  const api = bem();
  if (!S || !api || S.running) return;
  await refreshPlan();
  const plan = S.plan;
  if (!plan) return;
  const fatal = plan.nameIssues.filter((m) => !m.startsWith('Some records produce'));
  if (fatal.length && !extra.only) { toastFn(fatal[0]); S.tab = 'export'; render(); return; }
  if (S.folder && !S.folder.ok) { toastFn(S.folder.message); return; }
  // Retry ("only") goes through the same confirmation, limited to the retried files.
  pendingExtra = extra;
  const relevant = conflictFiles();
  if (!confirmed && relevant.length > 0) {
    if (S.settings.conflictPolicy === 'overwrite') { S.confirm = 'overwrite'; renderConfirm(); return; }
    if (S.settings.conflictPolicy === 'ask') {
      const undecided = relevant.filter((f) => !S!.decisions[f.path.toLowerCase()]);
      if (undecided.length) { S.confirm = 'ask'; renderConfirm(); return; }
    }
  }
  S.confirm = null;
  S.running = true;
  S.result = null;
  S.progress = { done: 0, total: plan.expectedFiles, phase: 'export' };
  const job = buildJob({ at: S.lastJob && extra.only ? S.lastJob.at : new Date().toISOString(), ...extra });
  if (!extra.only) S.lastJob = job;
  render();
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  await api.saveSettings(S.settings);
  const r = await api.run(job, { setDefault: S.setDefault });
  if (!S) return;
  S.running = false;
  if (!r.ok || !r.result) { toastFn(r.error ?? 'Export failed.'); render(); return; }
  if (r.result.error) toastFn(r.result.error);
  // Merge retry results into the previous result set.
  if (extra.only && S.result === null && prevResult) {
    const byKey = new Map(prevResult.files.map((f) => [f.key, f] as const));
    for (const f of r.result.files) byKey.set(f.key, f);
    S.result = { ...r.result, files: Array.from(byKey.values()), summaryPaths: prevResult.summaryPaths, zipPath: prevResult.zipPath };
  } else S.result = r.result;
  prevResult = S.result;
  const fresh = await api.getSettings();
  if (S) { S.settings = { ...fresh.settings, ...pick(S.settings) }; }
  const w = S.result.files.filter((f) => f.status === 'written').length;
  toastFn(r.result.cancelled ? tr('bem.toast.cancelled', 'Export cancelled — {n} files were saved.', { n: w }) : tr('bem.toast.done', 'Batch export finished: {n} files saved.', { n: w }));
  render();
  document.getElementById('bem-results')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  void refreshPlan();
}
let prevResult: JobResult | null = null;

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function render(): void {
  if (!S) return;
  const d = dlg();
  d.textContent = '';
  d.append(
    h('div', { class: 'dlg-head bem-head' },
      h('h2', { id: 'bem-title', text: tr('bem.title', 'Batch Export Manager') }),
      presetBar(),
      h('button', { type: 'button', class: 'btn small dlg-close', 'aria-label': tr('export.close', 'Close'), text: '✕', onclick: () => d.close() }),
    ),
    tabs(),
    h('div', { class: 'dlg-body bem-body', id: 'bem-body' }, S.tab === 'export' ? exportTab() : S.tab === 'records' ? recordsTab() : formatsTab()),
    footer(),
  );
  renderSummary();
  renderNamePreview();
  renderFolderStatus();
  renderProgress();
  renderRecordStatus();
}

function tabs(): HTMLElement {
  const mk = (id: BemState['tab'], label: string) => h('button', {
    type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(S!.tab === id),
    onclick: () => { S!.tab = id; render(); },
  }, label);
  const n = S!.records.filter((r) => r.selected !== false).length;
  return h('div', { class: 'tabs', role: 'tablist' },
    mk('export', tr('bem.tab.export', 'Export')),
    mk('records', tr('bem.tab.records', 'Barcode records ({n})', { n })),
    mk('formats', tr('bem.tab.formats', 'Format settings')),
  );
}

/* ---------------- presets ---------------- */

function allPresets(): ExportPreset[] { return [...BUILTIN_PRESETS, ...S!.settings.customPresets]; }

function presetBar(): HTMLElement {
  const sel = h('select', { id: 'bem-preset', 'aria-label': tr('bem.presets', 'Export presets'), onchange: () => applyPreset(sel.value) }) as HTMLSelectElement;
  sel.append(h('option', { value: '', text: tr('bem.presets.choose', 'Export presets…') }));
  const g1 = h('optgroup', { label: tr('bem.presets.builtin', 'Built-in profiles') });
  for (const p of BUILTIN_PRESETS) g1.append(h('option', { value: p.id, text: p.name }));
  sel.append(g1);
  if (S!.settings.customPresets.length) {
    const g2 = h('optgroup', { label: tr('bem.presets.mine', 'My presets') });
    for (const p of S!.settings.customPresets) g2.append(h('option', { value: p.id, text: p.name }));
    sel.append(g2);
  }
  sel.value = S!.presetId;
  const menu = h('select', { 'aria-label': tr('bem.presets.manage', 'Manage presets'), class: 'bem-preset-menu', onchange: () => { void presetAction(menu.value); menu.value = ''; } }) as HTMLSelectElement;
  const cur = allPresets().find((p) => p.id === S!.presetId);
  menu.append(
    h('option', { value: '', text: tr('bem.presets.manage', 'Manage presets') }),
    h('option', { value: 'save', text: tr('bem.presets.saveNew', 'Save current settings as new preset…') }),
    h('option', { value: 'update', text: tr('bem.presets.update', 'Update selected preset'), disabled: !cur || cur.builtIn }),
    h('option', { value: 'duplicate', text: tr('bem.presets.duplicate', 'Duplicate selected preset'), disabled: !cur }),
    h('option', { value: 'rename', text: tr('bem.presets.rename', 'Rename selected preset…'), disabled: !cur || cur.builtIn }),
    h('option', { value: 'delete', text: tr('bem.presets.delete', 'Delete selected preset'), disabled: !cur || cur.builtIn }),
    h('option', { value: 'import', text: tr('bem.presets.import', 'Import presets…') }),
    h('option', { value: 'export', text: tr('bem.presets.export', 'Export selected preset…'), disabled: !cur }),
  );
  return h('div', { class: 'bem-presets' }, sel, menu);
}

function currentAsPreset(name: string, id?: string): ExportPreset {
  const s = S!.settings;
  return {
    id: id ?? `user-${Date.now().toString(36)}`, name, builtIn: false,
    formats: [...s.formats], formatConfig: JSON.parse(JSON.stringify(s.formatConfig)), template: s.template,
    organize: [...s.organize], conflictPolicy: s.conflictPolicy, zip: s.zip, summary: { ...s.summary },
    validate: s.validate, verifyFiles: s.verifyFiles, overrides: { ...s.overrides },
  };
}

function applyPreset(id: string): void {
  const p = allPresets().find((x) => x.id === id);
  S!.presetId = id;
  if (!p) { render(); return; }
  Object.assign(S!.settings, {
    formats: [...p.formats], formatConfig: normaliseFormatConfigMap(JSON.parse(JSON.stringify(p.formatConfig))), template: p.template,
    organize: [...p.organize], conflictPolicy: p.conflictPolicy, zip: p.zip, summary: { ...p.summary },
    validate: p.validate, verifyFiles: p.verifyFiles, overrides: { ...p.overrides }, activePresetId: id,
  });
  S!.editFormat = p.formats[0] ?? S!.editFormat;
  persist();
  toastFn(tr('bem.presets.applied', 'Preset applied: {name}', { name: p.name }));
  render();
  schedulePlan();
}

function promptName(label: string, value: string): Promise<string | null> {
  // Inline prompt (window.prompt is not available in sandboxed Electron renderers).
  return new Promise((resolve) => {
    const box = h('div', { class: 'bem-prompt', role: 'dialog', 'aria-label': label });
    const input = h('input', { type: 'text', value, maxlength: '80', 'aria-label': label }) as HTMLInputElement;
    const done = (v: string | null) => { box.remove(); resolve(v && v.trim() ? v.trim() : null); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(input.value); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } });
    box.append(h('label', { text: label }), input,
      h('div', { class: 'bem-row' },
        h('button', { type: 'button', class: 'btn', text: tr('bem.cancel', 'Cancel'), onclick: () => done(null) }),
        h('button', { type: 'button', class: 'btn primary', text: tr('bem.ok', 'OK'), onclick: () => done(input.value) })));
    dlg().append(box);
    input.focus();
    input.select();
  });
}

async function presetAction(a: string): Promise<void> {
  const s = S!.settings;
  const cur = allPresets().find((p) => p.id === S!.presetId);
  if (a === 'save') {
    const name = await promptName(tr('bem.presets.namePrompt', 'Preset name'), tr('bem.presets.defaultName', 'My export preset'));
    if (!name) return;
    const p = currentAsPreset(name);
    s.customPresets = [...s.customPresets, p];
    S!.presetId = p.id; s.activePresetId = p.id;
  } else if (a === 'update' && cur && !cur.builtIn) {
    s.customPresets = s.customPresets.map((p) => (p.id === cur.id ? currentAsPreset(p.name, p.id) : p));
    toastFn(tr('bem.presets.updated', 'Preset updated.'));
  } else if (a === 'duplicate' && cur) {
    const p = { ...JSON.parse(JSON.stringify(cur)), id: `user-${Date.now().toString(36)}`, name: `${cur.name} (copy)`, builtIn: false } as ExportPreset;
    s.customPresets = [...s.customPresets, p];
    S!.presetId = p.id;
  } else if (a === 'rename' && cur && !cur.builtIn) {
    const name = await promptName(tr('bem.presets.namePrompt', 'Preset name'), cur.name);
    if (!name) return;
    s.customPresets = s.customPresets.map((p) => (p.id === cur.id ? { ...p, name } : p));
  } else if (a === 'delete' && cur && !cur.builtIn) {
    s.customPresets = s.customPresets.filter((p) => p.id !== cur.id);
    S!.presetId = ''; s.activePresetId = null;
    toastFn(tr('bem.presets.deleted', 'Preset deleted.'));
  } else if (a === 'import') {
    const r = await bem()?.importPresets();
    if (!r) return;
    s.customPresets = [...s.customPresets, ...r.presets];
    toastFn(r.errors.length ? r.errors.join(' · ') : tr('bem.presets.imported', '{n} preset(s) imported.', { n: r.presets.length }));
  } else if (a === 'export' && cur) {
    if (await bem()?.exportPreset(cur)) toastFn(tr('bem.presets.exported', 'Preset exported.'));
    return;
  }
  persist();
  render();
}

/* ---------------- export tab (main panel, mirrors the spec mock-up) ---------------- */

function section(title: string, ...kids: Array<Node | null | false>): HTMLElement {
  return h('section', { class: 'bem-sec' }, h('h3', { text: title }), ...kids);
}

function check(label: string, checked: boolean, on: (v: boolean) => void, id?: string, hint?: string): HTMLElement {
  const cb = h('input', { type: 'checkbox', id, checked, onchange: () => on(cb.checked) }) as HTMLInputElement;
  return h('label', { class: 'bem-check', title: hint }, cb, h('span', { text: label }));
}

function exportTab(): HTMLElement {
  const s = S!.settings;
  const wrap = h('div', { class: 'bem-grid' });
  const left = h('div', { class: 'bem-col' });
  const right = h('div', { class: 'bem-col' });

  // Base filename / template
  const name = h('input', { type: 'text', id: 'bem-template', value: s.template, spellcheck: false, dir: 'ltr', 'aria-describedby': 'bem-name-msg bem-name-preview' }) as HTMLInputElement;
  name.addEventListener('input', () => { s.template = name.value; renderNameMessages(); persist(); schedulePlan(); });
  const chips = h('div', { class: 'bem-chips', role: 'group', 'aria-label': tr('bem.placeholders', 'Insert placeholder') });
  for (const p of PLACEHOLDERS) {
    chips.append(h('button', {
      type: 'button', class: 'preset-chip', text: `{${p}}`, title: placeholderHelp(p),
      onclick: () => {
        const at = name.selectionStart ?? name.value.length;
        name.value = name.value.slice(0, at) + `{${p}}` + name.value.slice(name.selectionEnd ?? at);
        name.dispatchEvent(new Event('input'));
        name.focus();
      },
    }));
  }
  left.append(section(tr('bem.baseName', 'Base filename / naming template'),
    h('label', { class: 'sr-only', for: 'bem-template', text: tr('bem.baseName', 'Base filename / naming template') }),
    name, chips,
    h('div', { id: 'bem-name-msg', class: 'bem-msgs', 'aria-live': 'polite' }),
    h('div', { id: 'bem-name-preview', class: 'bem-preview', dir: 'ltr' }),
  ));

  // Formats
  const fmtGrid = h('div', { class: 'bem-formats', role: 'group', 'aria-label': tr('bem.formats', 'Export formats') });
  for (const f of BEM_FORMATS) {
    const cb = h('input', { type: 'checkbox', id: `bem-fmt-${f}`, checked: s.formats.includes(f), onchange: () => {
      s.formats = BEM_FORMATS.filter((x) => (x === f ? cb.checked : s.formats.includes(x)));
      S!.presetId = ''; persist(); schedulePlan(); renderSummary();
    } }) as HTMLInputElement;
    fmtGrid.append(h('label', { class: 'bem-fmt', title: BEM_DESC[f] }, cb, h('b', { text: BEM_LABEL[f] }), h('small', { text: BEM_EXT[f] }),
      h('button', { type: 'button', class: 'bem-gear', 'aria-label': tr('bem.formatSettingsFor', '{f} settings', { f: BEM_LABEL[f] }), title: tr('bem.formatSettingsFor', '{f} settings', { f: BEM_LABEL[f] }), text: '⚙',
        onclick: (e: Event) => { e.preventDefault(); S!.editFormat = f; S!.tab = 'formats'; render(); } })));
  }
  const setAll = (on: boolean) => { s.formats = on ? [...BEM_FORMATS] : []; S!.presetId = ''; persist(); render(); schedulePlan(); };
  left.append(section(tr('bem.formats', 'Export formats'), fmtGrid,
    h('div', { class: 'bem-row' },
      h('button', { type: 'button', class: 'btn small', id: 'bem-select-all', text: tr('bem.selectAll', 'Select All'), onclick: () => setAll(true) }),
      h('button', { type: 'button', class: 'btn small', id: 'bem-deselect-all', text: tr('bem.deselectAll', 'Deselect All'), onclick: () => setAll(false) }),
      h('span', { class: 'hint', text: tr('bem.formatsRemembered', 'Your selection is remembered as the default formats.') }),
    )));

  // Destination
  const dest = h('input', { type: 'text', id: 'bem-dest', value: S!.destination, dir: 'ltr', spellcheck: false, 'aria-describedby': 'bem-folder-status bem-fullpath' }) as HTMLInputElement;
  dest.addEventListener('change', () => { S!.destination = dest.value.trim(); void checkFolder(); schedulePlan(); });
  const recent = h('select', { 'aria-label': tr('bem.recent', 'Recently used folders'), class: 'bem-recent', onchange: () => {
    if (recent.value) { S!.destination = recent.value; render(); void checkFolder(); schedulePlan(); }
  } }) as HTMLSelectElement;
  recent.append(h('option', { value: '', text: tr('bem.recent', 'Recently used folders') }));
  for (const f of [s.defaultDestination, ...s.recentFolders.filter((x) => x !== s.defaultDestination)]) recent.append(h('option', { value: f, text: f === s.defaultDestination ? `${f}  (${tr('bem.default', 'default')})` : f }));
  right.append(section(tr('bem.destination', 'Destination folder'),
    h('label', { class: 'sr-only', for: 'bem-dest', text: tr('bem.destination', 'Destination folder') }),
    h('div', { class: 'dest-row' }, dest,
      h('button', { type: 'button', class: 'btn', id: 'bem-browse', text: tr('bem.browse', 'Browse…'), onclick: async () => {
        const p = await bem()?.browseFolder(S!.destination);
        if (p) { S!.destination = p; render(); void checkFolder(); schedulePlan(); }
      } })),
    h('div', { class: 'bem-row' }, recent,
      h('button', { type: 'button', class: 'btn small', id: 'bem-newfolder', text: tr('bem.newFolder', 'New folder…'), onclick: async () => {
        const n = await promptName(tr('bem.newFolderPrompt', 'New folder name (created inside the destination)'), tr('bem.newFolderDefault', 'New Barcode Folder'));
        if (!n) return;
        const r = await bem()?.createFolder(S!.destination, n);
        if (r?.ok && r.path) { S!.destination = r.path; render(); void checkFolder(); schedulePlan(); toastFn(tr('bem.folderCreated', 'Folder created.')); }
        else toastFn(r?.error ?? 'Could not create the folder.');
      } }),
      h('button', { type: 'button', class: 'btn small', id: 'bem-make-default', text: tr('bem.makeDefault', 'Make default'), onclick: async () => {
        s.defaultDestination = S!.destination; persist(); toastFn(tr('bem.defaultSaved', 'Default destination saved.')); render();
      } }),
      h('button', { type: 'button', class: 'btn small', id: 'bem-restore-default', text: tr('bem.restoreDefault', 'Restore original default'), onclick: async () => {
        const r = await bem()?.restoreDefault();
        if (r) { S!.settings = r; S!.destination = r.defaultDestination; render(); void checkFolder(); schedulePlan(); }
      } }),
    ),
    h('div', { id: 'bem-folder-status', class: 'bem-msgs', 'aria-live': 'polite' }),
    h('p', { id: 'bem-fullpath', class: 'hint mono', dir: 'ltr' }),
    check(tr('bem.setDefault', 'Set as default destination'), S!.setDefault, (v) => { S!.setDefault = v; }, 'bem-set-default'),
    check(tr('bem.rememberLast', 'Remember last-used folder'), s.rememberLast, (v) => { s.rememberLast = v; persist(); }, 'bem-remember'),
  ));

  // Organisation
  const org = h('div', { class: 'bem-org' });
  for (const r of ORG_RULES) {
    org.append(check(r.label, s.organize.includes(r.id), (v) => {
      const set = new Set(s.organize);
      if (v) set.add(r.id); else set.delete(r.id);
      s.organize = ORG_RULES.map((x) => x.id).filter((x) => set.has(x)) as OrgRule[];
      persist(); schedulePlan(); renderFolderStatus();
    }, `bem-org-${r.id}`));
  }
  const proj = h('input', { type: 'text', id: 'bem-project', value: s.projectName, placeholder: tr('bem.projectName', 'Project name (for the Project folder rule)'), 'aria-label': tr('bem.projectName', 'Project name (for the Project folder rule)') }) as HTMLInputElement;
  proj.addEventListener('input', () => { s.projectName = proj.value; persist(); schedulePlan(); renderFolderStatus(); });
  right.append(section(tr('bem.organize', 'Organize into sub-folders (in this order)'), org, proj));

  // Options
  const pol = h('select', { id: 'bem-conflict', onchange: () => { s.conflictPolicy = pol.value as ConflictPolicy; S!.decisions = {}; persist(); renderSummary(); } }) as HTMLSelectElement;
  const pols: Array<[ConflictPolicy, string]> = [
    ['revision', tr('bem.dup.revision', 'Automatically create revision (_Rev01, _Rev02 …)')],
    ['rename', tr('bem.dup.rename', 'Automatically rename (name (2), name (3) …)')],
    ['skip', tr('bem.dup.skip', 'Skip existing files')],
    ['ask', tr('bem.dup.ask', 'Ask me for each conflicting file')],
    ['overwrite', tr('bem.dup.overwrite', 'Overwrite existing files (asks to confirm)')],
  ];
  for (const [v, l] of pols) pol.append(h('option', { value: v, text: l }));
  pol.value = s.conflictPolicy;
  right.append(section(tr('bem.options', 'Options'),
    check(tr('bem.validate', 'Validate barcodes before export'), s.validate, (v) => { s.validate = v; persist(); schedulePlan(); }, 'bem-validate'),
    check(tr('bem.verify', 'Verify every saved file (read back and decode)'), s.verifyFiles, (v) => { s.verifyFiles = v; persist(); }, 'bem-verify', tr('bem.verifyHint', 'Digital check of the file on disk. Physical print quality still needs a barcode verifier.')),
    check(tr('bem.zip', 'Create ZIP archive'), s.zip, (v) => { s.zip = v; persist(); }, 'bem-zip'),
    check(tr('bem.summaryCsv', 'Batch summary report (CSV)'), s.summary.csv, (v) => { s.summary = { ...s.summary, csv: v }; persist(); }, 'bem-sum-csv'),
    check(tr('bem.summaryJson', 'Batch summary report (JSON)'), s.summary.json, (v) => { s.summary = { ...s.summary, json: v }; persist(); }, 'bem-sum-json'),
    h('label', { class: 'bem-label', for: 'bem-conflict', text: tr('bem.duplicates', 'Duplicate file handling') }), pol,
  ));

  wrap.append(left, right);
  const out = h('div', {}, wrap, h('div', { id: 'bem-confirm' }), h('div', { id: 'bem-results' }));
  queueMicrotask(() => { renderNameMessages(); renderResults(); renderConfirm(); });
  return out;
}

function placeholderHelp(p: string): string {
  return ({
    GTIN: tr('bem.ph.GTIN', 'Barcode number / data'), PRODUCT: tr('bem.ph.PRODUCT', 'Product name'), SKU: tr('bem.ph.SKU', 'Stock keeping unit'),
    SYMBOL: tr('bem.ph.SYMBOL', 'Barcode symbology, e.g. EAN-13'), DATE: tr('bem.ph.DATE', 'Generation date (YYYYMMDD)'), TIME: tr('bem.ph.TIME', 'Generation time (HHMMSS)'),
    REV: tr('bem.ph.REV', 'Revision (from the record, default Rev01)'), SEQ: tr('bem.ph.SEQ', 'Sequential number (001, 002 …)'),
  } as Record<string, string>)[p] ?? p;
}

function renderNameMessages(): void {
  const box = document.getElementById('bem-name-msg');
  if (!box || !S) return;
  box.textContent = '';
  const v = validateBaseName(S.settings.template);
  for (const m of v.messages) box.append(h('div', { class: `msg ${v.ok ? 'warning' : 'error'}`, text: m }));
}

function renderNamePreview(): void {
  const box = document.getElementById('bem-name-preview');
  if (!box || !S) return;
  box.textContent = '';
  const p = S.plan;
  if (!p) return;
  if (p.templateNote) box.append(h('div', { class: 'msg info', text: p.templateNote }));
  const files = p.files.slice(0, 12);
  if (files.length === 0) { box.append(h('div', { class: 'hint', text: tr('bem.noFiles', 'No files will be created with the current selection.') })); return; }
  const list = h('ul', { class: 'bem-files', 'aria-label': tr('bem.filePreview', 'File name preview') , tabindex: '0' });
  for (const f of files) list.append(h('li', { class: f.exists ? 'exists' : '' }, h('span', { class: 'mono', text: relPath(f.path) }), f.exists ? h('em', { text: ` — ${tr('bem.exists', 'exists')}` }) : null, f.dupInBatch ? h('em', { text: ` — ${tr('bem.dupInBatch', 'duplicate name in batch')}` }) : null));
  box.append(list);
  if (p.files.length > files.length) box.append(h('div', { class: 'hint', text: tr('bem.moreFiles', '… and {n} more', { n: p.files.length - files.length }) }));
}

function relPath(p: string): string {
  const d = S!.destination.replace(/[\\/]+$/, '');
  return p.toLowerCase().startsWith(d.toLowerCase()) ? `…${p.slice(d.length)}` : p;
}

function renderFolderStatus(): void {
  const box = document.getElementById('bem-folder-status');
  const full = document.getElementById('bem-fullpath');
  if (!S) return;
  if (box) {
    box.textContent = '';
    if (S.folder) {
      const msg = h('div', { class: `msg ${S.folder.ok ? 'ok' : 'error'}`, text: S.folder.message });
      if (!S.folder.ok) {
        msg.append(' ', h('button', { type: 'button', class: 'btn small', text: tr('bem.chooseAnother', 'Choose another folder…'), onclick: () => $<HTMLButtonElement>('#bem-browse').click() }),
          ' ', h('button', { type: 'button', class: 'btn small', text: tr('bem.useDefault', 'Use the default folder'), onclick: () => { S!.destination = S!.settings.defaultDestination; render(); void checkFolder(); schedulePlan(); } }));
      }
      box.append(msg);
    }
  }
  if (full) {
    const rec = S.records.find((r) => r.selected !== false) ?? { data: 'GTIN', symbology: 'ean13' as SymbologyId };
    const name = renderName(S.plan?.template ?? S.settings.template, { record: rec, seq: 1, total: 1, at: new Date() }).name || 'name';
    const segs = folderSegments(S.settings.organize, { record: rec, format: S.settings.formats[0] ?? 'svg', baseName: name, at: new Date(), projectName: S.settings.projectName });
    const sep = S.destination.includes('/') && !S.destination.includes('\\') ? '/' : '\\';
    full.textContent = `${tr('bem.fullPath', 'Full path')}: ${[S.destination.replace(/[\\/]+$/, ''), ...segs, name + BEM_EXT[S.settings.formats[0] ?? 'svg']].join(sep)}`;
  }
}

/* ---------------- footer: summary, progress, actions ---------------- */

function footer(): HTMLElement {
  const running = !!S!.running;
  return h('div', { class: 'dlg-foot bem-foot' },
    h('div', { id: 'bem-summary', class: 'bem-summary', 'aria-live': 'polite' }),
    h('div', { class: 'bem-progress-wrap' },
      h('div', { id: 'bem-progress', class: 'bem-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-label': tr('bem.progress', 'Export progress') }, h('span', {})),
      h('div', { id: 'bem-progress-text', class: 'hint', 'aria-live': 'polite' })),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'btn', id: 'bem-open-folder', text: tr('bem.openFolder', 'Open Destination Folder'), onclick: async () => {
      const err = await bem()?.openFolder(S!.result?.destination ?? S!.destination);
      if (err) toastFn(err);
    } }),
    h('button', { type: 'button', class: 'btn', id: 'bem-preview-btn', text: tr('bem.previewFiles', 'Preview Files'), disabled: running, onclick: async () => {
      S!.tab = 'export'; await refreshPlan(); render(); const el = document.getElementById('bem-name-preview'); el?.scrollIntoView({ block: 'nearest' });
      showPreviewAll();
    } }),
    h('button', { type: 'button', class: 'btn', id: 'bem-cancel', text: tr('bem.cancel', 'Cancel'), disabled: !running, onclick: async () => { await bem()?.cancel(); toastFn(tr('bem.cancelling', 'Cancelling after the current file…')); } }),
    h('button', { type: 'button', class: 'btn primary', id: 'bem-export', text: tr('bem.exportAll', 'Export All'), disabled: running, onclick: () => { void startExport(); } }),
  );
}

function showPreviewAll(): void {
  const box = document.getElementById('bem-results');
  if (!box || !S?.plan) return;
  box.textContent = '';
  const p = S.plan;
  const list = h('ul', { class: 'bem-files bem-files-all' , tabindex: '0' });
  for (const f of p.files) list.append(h('li', { class: f.exists ? 'exists' : '' }, h('span', { class: 'mono', text: f.path }), f.exists ? h('em', { text: ` — ${tr('bem.exists', 'exists')} → ${policyLabel(S.settings.conflictPolicy)}` }) : null));
  const issues = p.recordIssues.filter((r) => r.errors.length);
  box.append(section(tr('bem.previewTitle', 'Files that will be created ({n})', { n: p.files.length }),
    ...p.nameIssues.map((m) => h('div', { class: 'msg warning', text: m })),
    issues.length ? h('div', { class: 'msg error', text: tr('bem.invalidRecords', '{n} record(s) are invalid and will not be exported — see the Barcode records tab.', { n: issues.length }) }) : null,
    list));
}

function policyLabel(p: ConflictPolicy): string {
  return ({ revision: tr('bem.pl.revision', 'new revision'), rename: tr('bem.pl.rename', 'renamed copy'), skip: tr('bem.pl.skip', 'skipped'), ask: tr('bem.pl.ask', 'you decide'), overwrite: tr('bem.pl.overwrite', 'overwritten') } as Record<string, string>)[p];
}

function renderSummary(): void {
  const box = document.getElementById('bem-summary');
  if (!box || !S) return;
  const sel = S.records.filter((r) => r.selected !== false).length;
  const nf = S.settings.formats.length;
  const p = S.plan;
  // Shown on every tab once approved numbers are in play, so a gap is never hidden.
  const usesApproval = S.records.some((r) => r.approved?.trim()) || S.notes.some((n) => n.includes('NOT checked'));
  const unchecked = usesApproval ? S.records.filter((r) => r.selected !== false && !(r.approved?.trim() && supportsApproval(r.symbology))).length : 0;
  const invalid = p ? p.recordIssues.filter((r) => r.errors.length).length : 0;
  box.textContent = '';
  box.append(...[
    h('span', {}, tr('bem.sum.records', 'Barcode records'), ': ', h('b', { id: 'bem-sum-records', text: String(sel) })),
    h('span', {}, tr('bem.sum.formats', 'Selected formats'), ': ', h('b', { id: 'bem-sum-formats', text: String(nf) })),
    h('span', {}, tr('bem.sum.files', 'Expected files'), ': ', h('b', { id: 'bem-sum-files', text: String(p ? p.expectedFiles : sel * nf) })),
    invalid ? h('span', { class: 'bad' }, tr('bem.sum.invalid', 'Invalid records'), ': ', h('b', { text: String(invalid) })) : null,
    unchecked ? h('span', { class: 'warn', id: 'bem-sum-unchecked' }, tr('bem.sum.unchecked', 'Not checked against approved number'), ': ', h('b', { text: String(unchecked) })) : null,
    p && p.conflicts ? h('span', { class: 'warn' }, tr('bem.sum.conflicts', 'Existing files'), ': ', h('b', { id: 'bem-sum-conflicts', text: String(p.conflicts) })) : null,
  ].filter((x): x is HTMLSpanElement => !!x));
}

function renderProgress(): void {
  const bar = document.getElementById('bem-progress');
  const txt = document.getElementById('bem-progress-text');
  if (!bar || !txt || !S) return;
  const p = S.progress;
  const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
  bar.setAttribute('aria-valuenow', String(pct));
  (bar.firstElementChild as HTMLElement).style.inlineSize = `${pct}%`;
  bar.hidden = !p;
  if (!p) { txt.textContent = ''; return; }
  const phase = p.phase === 'zip' ? tr('bem.ph.zip', 'Creating ZIP archive…') : p.phase === 'summary' ? tr('bem.ph.summary', 'Writing summary…') : p.phase === 'done' ? tr('bem.ph.done', 'Done') : p.phase === 'cancelled' ? tr('bem.ph.cancelled', 'Cancelled') : '';
  txt.textContent = `${p.done} / ${p.total} (${pct} %)${p.current && p.phase === 'export' ? ` — ${p.current}` : ''}${phase ? ` — ${phase}` : ''}`;
  if (p.file) appendLiveRow(p.file);
}

function appendLiveRow(f: FileResult): void {
  const box = document.getElementById('bem-live');
  if (!box) {
    const res = document.getElementById('bem-results');
    if (!res || !S?.running) return;
    res.textContent = '';
    res.append(section(tr('bem.status', 'File export status'), h('ul', { id: 'bem-live', class: 'bem-files bem-status' , tabindex: '0' })));
    return appendLiveRow(f);
  }
  box.append(fileRow(f));
  if (box.children.length > 400) box.firstElementChild?.remove();
}

function statusIcon(f: FileResult): string {
  return ({ written: '✓', skipped: '↷', failed: '✕', invalid: '!', cancelled: '–', pending: '…' } as Record<string, string>)[f.status];
}

function fileRow(f: FileResult): HTMLElement {
  const rec = S!.records[f.recordIndex];
  const label = f.path ?? `${rec?.data ?? ''} · ${BEM_LABEL[f.format]}`;
  const li = h('li', { class: `st-${f.status}` },
    h('span', { class: 'ico', 'aria-hidden': 'true', text: statusIcon(f) }),
    h('span', { class: 'sr-only', text: f.status }),
    h('span', { class: 'mono', text: f.path ? relPath(f.path) : label }),
    f.integrity ? h('span', { class: `chip ${f.integrity.ok ? 'ok' : 'bad'}`, title: f.integrity.checks.map((c) => `${c.ok ? '✓' : '✕'} ${c.name}: ${c.detail}`).join('\n'), text: f.integrity.ok ? (f.integrity.decodeAvailable ? tr('bem.verified', 'verified + decoded') : tr('bem.verifiedNoDecode', 'verified (no decoder)')) : tr('bem.integrityFail', 'integrity failed') }) : (f.status === 'written' ? h('span', { class: 'chip', text: tr('bem.notChecked', 'not checked') }) : null),
    f.action && f.action !== 'new' ? h('span', { class: 'chip', text: f.action }) : null,
    f.error ? h('span', { class: 'err', text: f.error }) : null,
  );
  if (f.path && f.status === 'written') li.append(h('button', { type: 'button', class: 'btn small', text: tr('bem.show', 'Show'), onclick: () => { void bem()?.revealFile(f.path!); } }));
  return li;
}

function renderResults(): void {
  const box = document.getElementById('bem-results');
  if (!box || !S || !S.result) return;
  const r = S.result;
  box.textContent = '';
  const count = (st: string) => r.files.filter((f) => f.status === st).length;
  const failed = r.files.filter((f) => f.status === 'failed' || f.status === 'cancelled');
  const list = h('ul', { class: 'bem-files bem-status', id: 'bem-result-list' , tabindex: '0' });
  const order = { failed: 0, invalid: 1, cancelled: 2, skipped: 3, written: 4, pending: 5 } as Record<string, number>;
  for (const f of [...r.files].sort((a, b) => order[a.status] - order[b.status])) list.append(fileRow(f));
  box.append(section(tr('bem.results', 'Export results'),
    h('div', { class: 'bem-row bem-counts', id: 'bem-counts' },
      h('span', { class: 'chip ok', text: `${tr('bem.c.written', 'Saved')}: ${count('written')}` }),
      h('span', { class: 'chip', text: `${tr('bem.c.skipped', 'Skipped')}: ${count('skipped')}` }),
      h('span', { class: `chip ${count('failed') ? 'bad' : ''}`, text: `${tr('bem.c.failed', 'Failed')}: ${count('failed')}` }),
      h('span', { class: `chip ${count('invalid') ? 'bad' : ''}`, text: `${tr('bem.c.invalid', 'Invalid data')}: ${count('invalid')}` }),
      r.cancelled ? h('span', { class: 'chip', text: `${tr('bem.c.cancelled', 'Cancelled')}: ${count('cancelled')}` }) : null,
      failed.length ? h('button', { type: 'button', class: 'btn small primary', id: 'bem-retry', text: tr('bem.retry', 'Retry failed ({n})', { n: failed.length }), onclick: () => { void startExport(true, { only: failed.map((f) => f.key) }); } }) : null,
    ),
    r.zipPath ? h('p', { class: 'hint mono', dir: 'ltr', text: `ZIP: ${r.zipPath}` }) : null,
    ...r.summaryPaths.map((p) => h('p', { class: 'hint mono', dir: 'ltr', text: `${tr('bem.summaryFile', 'Summary')}: ${p}` })),
    h('p', { class: 'hint', text: tr('bem.digitalOnly', 'Verification is digital: each file was read back from disk and decoded in software. Print a sample and grade it with a barcode verifier (ISO/IEC 15416 / 15415) before release.') }),
    list));
}

function renderConfirm(): void {
  const box = document.getElementById('bem-confirm');
  if (!box || !S) return;
  box.textContent = '';
  if (!S.confirm || !S.plan) return;
  const conflicts = conflictFiles();
  if (S.confirm === 'overwrite') {
    box.append(h('div', { class: 'msg warning bem-confirm', role: 'alertdialog', 'aria-label': tr('bem.confirmOverwrite', 'Confirm overwrite') },
      h('p', { text: tr('bem.overwriteQ', '{n} existing file(s) will be replaced. This cannot be undone.', { n: conflicts.length }) }),
      h('ul', { class: 'bem-files' }, ...conflicts.slice(0, 10).map((f) => h('li', { class: 'mono', text: relPath(f.path) }))),
      h('div', { class: 'bem-row' },
        h('button', { type: 'button', class: 'btn', text: tr('bem.back', 'Back'), onclick: () => { S!.confirm = null; renderConfirm(); } }),
        h('button', { type: 'button', class: 'btn primary', id: 'bem-confirm-overwrite', text: tr('bem.replaceN', 'Replace {n} file(s)', { n: conflicts.length }), onclick: () => { void startExport(true, pendingExtra); } }))));
    box.scrollIntoView({ block: 'center' });
    box.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); // safe default: Back
    return;
  }
  // Ask: one decision per conflicting file + "apply to all".
  const acts: Array<[ConflictAction, string]> = [['revision', tr('bem.a.revision', 'Create new revision')], ['rename', tr('bem.a.rename', 'Rename automatically')], ['skip', tr('bem.a.skip', 'Skip')], ['overwrite', tr('bem.a.overwrite', 'Overwrite')]];
  const mkSel = (val: string, on: (v: ConflictAction) => void, label: string) => {
    const sel = h('select', { 'aria-label': label, onchange: () => on(sel.value as ConflictAction) }) as HTMLSelectElement;
    sel.append(h('option', { value: '', text: tr('bem.choose', 'Choose…') }));
    for (const [v, l] of acts) sel.append(h('option', { value: v, text: l }));
    sel.value = val;
    return sel;
  };
  const rows = conflicts.map((f) => h('li', {}, h('span', { class: 'mono', text: relPath(f.path) }),
    mkSel(S!.decisions[f.path.toLowerCase()] ?? '', (v) => { S!.decisions[f.path.toLowerCase()] = v; }, f.path)));
  box.append(h('div', { class: 'msg info bem-confirm', role: 'alertdialog', 'aria-label': tr('bem.conflictsTitle', 'Existing files found') },
    h('p', { text: tr('bem.conflictsQ', '{n} file(s) already exist. Choose what to do with each one:', { n: conflicts.length }) }),
    h('div', { class: 'bem-row' }, h('label', { text: tr('bem.applyAll', 'Apply to all conflicting files:') }),
      mkSel('', (v) => { for (const f of conflicts) S!.decisions[f.path.toLowerCase()] = v; renderConfirm(); }, tr('bem.applyAll', 'Apply to all conflicting files:'))),
    h('ul', { class: 'bem-files bem-decisions' }, ...rows),
    h('div', { class: 'bem-row' },
      h('button', { type: 'button', class: 'btn', text: tr('bem.back', 'Back'), onclick: () => { S!.confirm = null; renderConfirm(); } }),
      h('button', { type: 'button', class: 'btn primary', id: 'bem-confirm-decisions', text: tr('bem.continue', 'Continue export'), onclick: () => {
        const missing = conflicts.filter((f) => !S!.decisions[f.path.toLowerCase()]).length;
        if (missing) { toastFn(tr('bem.decideAll', 'Choose an action for every file ({n} left).', { n: missing })); return; }
        void startExport(true, pendingExtra);
      } }))));
  revealConfirm(box);
}

/** Bring the confirmation into view and move focus to it (it is below the fold on small windows). */
function revealConfirm(box: HTMLElement): void {
  box.scrollIntoView({ block: 'center' });
  const first = box.querySelector<HTMLElement>('select, button.primary, button');
  first?.focus({ preventScroll: true });
}

/* ---------------- records tab ---------------- */

function symbolSelect(value: SymbologyId, on: (v: SymbologyId) => void, label: string): HTMLSelectElement {
  const sel = h('select', { 'aria-label': label, onchange: () => on(sel.value as SymbologyId) }) as HTMLSelectElement;
  for (const cat of SYMBOLOGY_CATEGORIES) {
    const g = h('optgroup', { label: cat.label });
    for (const s of Object.values(SYMBOLOGIES).filter((x) => x.category === cat.id)) g.append(h('option', { value: s.id, text: s.name }));
    sel.append(g);
  }
  sel.value = value;
  return sel;
}

function recordsTab(): HTMLElement {
  const recs = S!.records;
  const allSel = recs.length > 0 && recs.every((r) => r.selected !== false);
  const head = h('input', { type: 'checkbox', checked: allSel, 'aria-label': tr('bem.selectAllRecords', 'Select all records'), onchange: () => { for (const r of recs) r.selected = head.checked; render(); schedulePlan(); } }) as HTMLInputElement;
  const table = h('table', { class: 'bem-table', id: 'bem-records' });
  table.append(h('thead', {}, h('tr', {}, h('th', {}, head), h('th', { text: '#' }), h('th', { text: tr('bem.col.data', 'Data / GTIN') }), h('th', { text: tr('bem.col.type', 'Type') }), h('th', { text: tr('bem.col.product', 'Product') }), h('th', { text: tr('bem.col.variant', 'Variant') }), h('th', { text: tr('bem.col.sku', 'SKU') }), h('th', { text: tr('bem.col.rev', 'Rev') }), h('th', { text: tr('bem.col.approved', 'Approved number') }), h('th', { text: tr('bem.col.source', 'Record source') }), h('th', { text: tr('bem.col.status', 'Validation') }), h('th', {}))));
  const body = h('tbody', {});
  const show = recs.slice(0, 500);
  show.forEach((r, i) => {
    const upd = (k: keyof BatchRecord) => (e: Event) => { (r as unknown as Record<string, unknown>)[k] = (e.target as HTMLInputElement).value; if (k === 'data') delete r.importError; schedulePlan(); renderOneStatus(i); };
    const cb = h('input', { type: 'checkbox', checked: r.selected !== false, 'aria-label': tr('bem.selectRecord', 'Export record {n}', { n: i + 1 }), onchange: () => { r.selected = cb.checked; schedulePlan(); renderSummary(); } }) as HTMLInputElement;
    body.append(h('tr', { 'data-i': String(i) },
      h('td', {}, cb),
      h('td', { class: 'num', text: String(i + 1) }),
      h('td', {}, h('input', { type: 'text', value: r.data, class: 'num14', dir: 'ltr', spellcheck: false, 'aria-label': tr('bem.col.data', 'Data / GTIN'), oninput: upd('data') })),
      h('td', {}, symbolSelect(r.symbology, (v) => { r.symbology = v; schedulePlan(); renderOneStatus(i); }, tr('bem.col.type', 'Type'))),
      h('td', {}, h('input', { type: 'text', value: r.product ?? '', 'aria-label': tr('bem.col.product', 'Product'), oninput: upd('product') })),
      h('td', {}, h('input', { type: 'text', value: r.variant ?? '', 'aria-label': tr('bem.col.variant', 'Variant'), oninput: upd('variant') })),
      h('td', {}, h('input', { type: 'text', value: r.sku ?? '', 'aria-label': tr('bem.col.sku', 'SKU'), oninput: upd('sku') })),
      h('td', {}, h('input', { type: 'text', value: r.rev ?? '', class: 'narrow', 'aria-label': tr('bem.col.rev', 'Rev'), oninput: upd('rev') })),
      h('td', {}, h('input', { type: 'text', value: r.approved ?? '', class: 'num14', dir: 'ltr', spellcheck: false, title: tr('bem.approvedHint', 'Type the number from the approved product record. Do not copy it from the Data column.'), 'aria-label': tr('bem.col.approved', 'Approved number'), oninput: upd('approved') })),
      h('td', {}, h('input', { type: 'text', value: r.approvalSource ?? '', 'aria-label': tr('bem.col.source', 'Record source'), oninput: upd('approvalSource') })),
      h('td', { class: 'st', id: `bem-rs-${i}` }),
      h('td', {}, h('button', { type: 'button', class: 'btn small', 'aria-label': tr('bem.removeRecord', 'Remove record {n}', { n: i + 1 }), text: '✕', onclick: () => { recs.splice(i, 1); render(); schedulePlan(); } })),
    ));
  });
  table.append(body);
  const paste = h('textarea', { id: 'bem-paste', rows: '4', dir: 'ltr', spellcheck: false, placeholder: tr('bem.pastePh', 'One record per line: data, product, SKU, type — or paste cells copied from Excel'), 'aria-label': tr('bem.paste', 'Manual entry') }) as HTMLTextAreaElement;
  return h('div', {},
    h('div', { class: 'bem-row' },
      h('button', { type: 'button', class: 'btn', id: 'bem-add-current', text: tr('bem.addCurrent', 'Add current barcode'), onclick: () => { recs.push({ data: defaults.data, symbology: defaults.symbology, addon: defaults.addon, selected: true }); render(); schedulePlan(); } }),
      h('button', { type: 'button', class: 'btn', id: 'bem-add-row', text: tr('bem.addRow', 'Add empty row'), onclick: () => { recs.push({ data: '', symbology: defaults.symbology, selected: true }); render(); schedulePlan(); } }),
      h('button', { type: 'button', class: 'btn primary', id: 'bem-import', text: tr('bem.import', 'Import CSV / Excel…'), onclick: async () => {
        const r = await bem()?.importRecords(defaults.symbology);
        if (!r) return;
        if (!r.ok) { toastFn(r.error ?? 'Import failed.'); return; }
        addRecords(r.records ?? [], r.warnings ?? []);
      } }),
      h('button', { type: 'button', class: 'btn', id: 'bem-remove-unselected', text: tr('bem.removeUnselected', 'Remove unselected'), onclick: () => { S!.records = recs.filter((r) => r.selected !== false); render(); schedulePlan(); } }),
      h('button', { type: 'button', class: 'btn', id: 'bem-clear', text: tr('bem.clear', 'Clear all'), onclick: () => { S!.records = []; S!.notes = []; render(); schedulePlan(); } }),
      h('span', { class: 'hint', text: tr('bem.maxRecords', 'Up to {n} records per batch.', { n: MAX_RECORDS }) }),
    ),
    h('div', { id: 'bem-import-msg', class: 'bem-msgs', 'aria-live': 'polite' }, ...S!.notes.map((w) => h('div', { class: 'msg warning', text: w }))),
    recs.length > show.length ? h('div', { class: 'msg info', text: tr('bem.showingFirst', 'Showing the first {n} of {m} records (all are exported).', { n: show.length, m: recs.length }) }) : null,
    h('div', { class: 'bem-table-wrap' }, table),
    section(tr('bem.paste', 'Manual entry'), paste,
      h('div', { class: 'bem-row' }, h('button', { type: 'button', class: 'btn', id: 'bem-paste-add', text: tr('bem.pasteAdd', 'Add these records'), onclick: () => {
        const rows = parseCsv(paste.value);
        const res = rowsToRecords(rows, defaults.symbology);
        addRecords(res.records, res.warnings.filter((w) => !w.startsWith('No header')));
        paste.value = '';
      } }))),
  );
}

function addRecords(list: BatchRecord[], warnings: string[]): void {
  const room = MAX_RECORDS - S!.records.length;
  const take = list.slice(0, Math.max(0, room));
  S!.records.push(...take);
  if (list.length > take.length) warnings = [...warnings, tr('bem.tooMany', '{n} records ignored (limit {max}).', { n: list.length - take.length, max: MAX_RECORDS })];
  S!.notes = Array.from(new Set([...S!.notes, ...warnings]));
  render();
  const box = document.getElementById('bem-import-msg');
  if (box) {
    box.prepend(h('div', { class: 'msg ok', text: tr('bem.imported', '{n} record(s) added.', { n: take.length }) }));
  }
  schedulePlan();
}

function renderOneStatus(i: number): void {
  const cell = document.getElementById(`bem-rs-${i}`);
  const r = S?.records[i];
  if (!cell || !r) return;
  const o = defaultOptionsFor(r.symbology);
  if (r.addon) o.addon = r.addon;
  const v0 = validate(r.symbology, r.data, o);
  const appr = !r.importError && v0.ok && r.approved?.trim() ? compareApproved(r.symbology, v0.encodedData, 'no-decode', r.approved) : null;
  const problem = r.importError ?? (appr && (appr.status === 'mismatch' || appr.status === 'cannot-compare') ? appr.reason : null);
  const v = problem ? { ...v0, ok: false, errors: [{ message: problem } as typeof v0.errors[number]] } : v0;
  cell.textContent = '';
  cell.className = `st ${v.ok ? 'ok' : 'bad'}`;
  cell.append(h('span', { 'aria-hidden': 'true', text: v.ok ? '✓ ' : '✕ ' }), v.ok ? (v.addedCheckDigit ? tr('bem.validCd', 'valid (check digit {d} added)', { d: v.addedCheckDigit }) : tr('bem.valid', 'valid')) : v.errors.map((e) => e.message).join(' '));
  if (appr?.status === 'match') cell.append(` · ${tr('bem.apprMatch', 'matches the approved number')}`);
  if (appr?.status === 'not-checked') cell.append(` · ${tr('bem.apprNotCompared', 'approved number NOT compared (barcode type not supported)')}`);
  if (v.ok && v.warnings.length) cell.title = v.warnings.map((w) => w.message).join('\n');
}

function renderRecordStatus(): void {
  if (!S || S.tab !== 'records') return;
  S.records.slice(0, 500).forEach((_r, i) => renderOneStatus(i));
}

/* ---------------- per-format settings tab ---------------- */

function formatsTab(): HTMLElement {
  const s = S!.settings;
  const f = S!.editFormat;
  const c = normaliseFormatConfig(f, s.formatConfig[f]);
  const caps = FORMAT_CAPS[f];
  const set = (patch: Partial<FormatConfig>) => { s.formatConfig[f] = normaliseFormatConfig(f, { ...s.formatConfig[f], ...patch }); S!.presetId = ''; persist(); render(); };
  const picker = h('div', { class: 'bem-fmtpick', role: 'tablist', 'aria-label': tr('bem.formats', 'Export formats') });
  for (const x of BEM_FORMATS) picker.append(h('button', { type: 'button', role: 'tab', class: `preset-chip${x === f ? ' on' : ''}`, 'aria-selected': String(x === f), text: BEM_LABEL[x] + (s.formats.includes(x) ? ' ✓' : ''), onclick: () => { S!.editFormat = x; render(); } }));
  const row = (label: string, ctl: HTMLElement, note?: string) => {
    if (ctl.id) ctl.setAttribute('aria-label', label);
    return h('div', { class: 'prop' }, h('label', { text: label, ...(ctl.id ? { for: ctl.id } : {}) }), ctl, note ? h('p', { class: 'hint', text: note }) : null);
  };
  const sel = <T extends string | number>(id: string, opts: Array<[T, string]>, val: T, on: (v: T) => void) => {
    const e = h('select', { id, onchange: () => on((typeof val === 'number' ? Number(e.value) : e.value) as T) }) as HTMLSelectElement;
    for (const [v, l] of opts) e.append(h('option', { value: String(v), text: l }));
    e.value = String(val);
    return e;
  };
  const box = h('div', { class: 'bem-fmtcfg properties' });
  box.append(h('p', { class: 'hint', text: `${BEM_LABEL[f]} — ${BEM_DESC[f]}` }));
  if (caps.dpi) {
    const isStd = DPI_CHOICES.includes(c.dpi);
    const dpiSel = sel('bem-cfg-dpi', [...DPI_CHOICES.map((d) => [d, `${d} DPI`] as [number, string]), [0, tr('bem.custom', 'Custom…')]], isStd ? c.dpi : 0, (v) => { if (v) set({ dpi: v }); else { set({ dpi: c.dpi === 600 ? 400 : c.dpi }); } });
    box.append(row(tr('bem.cfg.dpi', 'Resolution'), dpiSel));
    if (!isStd) {
      const custom = h('input', { type: 'number', id: 'bem-cfg-dpi-custom', min: '36', max: '4800', step: '1', value: String(c.dpi), onchange: () => set({ dpi: Number(custom.value) }) }) as HTMLInputElement;
      box.append(row(tr('bem.cfg.dpiCustom', 'Custom DPI (36–4800)'), custom));
    }
  } else {
    box.append(h('p', { class: 'hint', text: tr('bem.cfg.vectorNote', 'Vector format: exact geometry in millimetres, no resolution and no rasterisation.') }));
  }
  const cmLabels: Record<string, string> = { rgb: 'RGB', cmyk: 'CMYK', grayscale: tr('bem.cm.gray', 'Grayscale'), monochrome: tr('bem.cm.mono', 'Monochrome (1-bit black / white)') };
  box.append(row(tr('bem.cfg.color', 'Colour mode'), sel('bem-cfg-color', caps.colorModes.map((m) => [m, cmLabels[m]] as [string, string]), c.colorMode, (v) => set({ colorMode: v as FormatConfig['colorMode'] })),
    f === 'dxf' ? tr('bem.cfg.dxfColor', 'DXF uses CAD colour indices; colour modes do not apply.') : caps.colorModes.includes('cmyk') ? tr('bem.cfg.cmykNote', 'CMYK writes 100 % K bars on 0 % background (DeviceCMYK).') : tr('bem.cfg.noCmyk', 'CMYK is available for AI, PDF and EPS only.')));
  const bgOpts: Array<[string, string]> = [['white', tr('bem.bg.white', 'White')], ...(caps.transparent ? [['transparent', tr('bem.bg.transparent', 'Transparent')] as [string, string]] : []), ['custom', tr('bem.bg.custom', 'Custom colour')]];
  box.append(row(tr('bem.cfg.bg', 'Background'), sel('bem-cfg-bg', bgOpts, c.background, (v) => set({ background: v as FormatConfig['background'] })),
    caps.transparent ? undefined : tr('bem.cfg.noTransparent', '{f} has no transparency — a solid background is always written.', { f: BEM_LABEL[f] })));
  if (c.background === 'custom') {
    const col = h('input', { type: 'color', id: 'bem-cfg-bgcolor', value: c.customBg, onchange: () => set({ customBg: col.value }) }) as HTMLInputElement;
    box.append(row(tr('bem.cfg.bgColor', 'Background colour'), col, tr('bem.cfg.bgWarn', 'Keep a light background with strong contrast to the bars.')));
  }
  box.append(row(tr('bem.cfg.rotation', 'Barcode orientation'), sel('bem-cfg-rot', [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']] as Array<[number, string]>, c.rotation, (v) => set({ rotation: v as FormatConfig['rotation'] }))));
  if (caps.compression === 'jpeg') {
    const q = h('input', { type: 'number', id: 'bem-cfg-jpegq', min: '10', max: '100', value: String(c.jpegQuality), onchange: () => set({ jpegQuality: Number(q.value) }) }) as HTMLInputElement;
    box.append(row(tr('bem.cfg.jpegq', 'JPEG quality (10–100)'), q, tr('bem.cfg.jpegNote', 'JPEG compression softens bar edges — prefer PNG, TIFF or vector for print.')));
  } else if (caps.compression === 'png') {
    box.append(row(tr('bem.cfg.png', 'PNG compression (lossless)'), sel('bem-cfg-png', [[9, tr('bem.png.max', 'Maximum (9)')], [6, tr('bem.png.std', 'Standard (6)')], [1, tr('bem.png.fast', 'Fast (1)')], [0, tr('bem.png.none', 'None (0)')]] as Array<[number, string]>, c.pngCompression, (v) => set({ pngCompression: v }))));
  } else if (caps.compression === 'tiff') {
    box.append(row(tr('bem.cfg.tiff', 'TIFF compression (lossless)'), sel('bem-cfg-tiff', [['packbits', 'PackBits'], ['none', tr('bem.tiff.none', 'None (uncompressed)')]], c.tiffCompression, (v) => set({ tiffCompression: v as FormatConfig['tiffCompression'] }))));
  }
  if (caps.outline) {
    box.append(row(tr('bem.cfg.text', 'Human-readable text'), sel('bem-cfg-text', [['editable', tr('bem.text.editable', 'Editable text')], ['outlined', tr('bem.text.outlined', 'Outlined paths')]], c.outlineText ? 'outlined' : 'editable', (v) => set({ outlineText: v === 'outlined' })),
      tr('bem.cfg.textNote', 'Outlined paths need no font on the receiving computer (artwork / prepress).')));
  }
  box.append(row(tr('bem.cfg.boundary', 'Export boundary'), sel('bem-cfg-boundary', [['barcode', tr('bem.b.barcode', 'Barcode only (incl. quiet zones)')], ['canvas', tr('bem.b.canvas', 'Barcode with surrounding canvas')]], c.boundary, (v) => set({ boundary: v as FormatConfig['boundary'] }))));
  if (c.boundary === 'canvas') {
    const m = h('input', { type: 'number', id: 'bem-cfg-margin', min: '0', max: '100', step: '0.5', value: String(c.canvasMarginMm), onchange: () => set({ canvasMarginMm: Number(m.value) }) }) as HTMLInputElement;
    box.append(row(tr('bem.cfg.margin', 'Canvas margin (mm, outside the quiet zones)'), m));
  }
  const applyAll = h('button', { type: 'button', class: 'btn small', id: 'bem-cfg-apply-all', text: tr('bem.cfg.applyAll', 'Apply these settings to all formats where they apply'), onclick: () => {
    for (const x of BEM_FORMATS) if (x !== f) s.formatConfig[x] = normaliseFormatConfig(x, { ...s.formatConfig[x], colorMode: c.colorMode, background: c.background, customBg: c.customBg, rotation: c.rotation, boundary: c.boundary, canvasMarginMm: c.canvasMarginMm, ...(FORMAT_CAPS[x].dpi && caps.dpi ? { dpi: c.dpi } : {}), ...(FORMAT_CAPS[x].outline && caps.outline ? { outlineText: c.outlineText } : {}) });
    persist(); toastFn(tr('bem.cfg.applied', 'Applied to all formats (unsupported options were adjusted).'));
  } });

  // Symbol-level options (shared by all formats).
  const ov = s.overrides;
  const sym = SYMBOLOGIES[defaults.symbology];
  const setOv = (patch: Partial<typeof ov>) => { s.overrides = { ...s.overrides, ...patch }; persist(); schedulePlan(); };
  const hri = sel('bem-ov-hri', [['auto', tr('bem.hri.auto', 'Type default')], ['show', tr('bem.hri.show', 'Show')], ['hide', tr('bem.hri.hide', 'Hide')]], ov.showText === undefined ? 'auto' : ov.showText ? 'show' : 'hide', (v) => setOv({ showText: v === 'auto' ? undefined : v === 'show' }));
  const mag = h('input', { type: 'number', id: 'bem-ov-mag', min: '80', max: '200', step: '1', value: ov.magnificationPercent ? String(ov.magnificationPercent) : '', placeholder: tr('bem.ov.magPh', 'type default'), onchange: () => setOv({ magnificationPercent: Number(mag.value) || undefined }) }) as HTMLInputElement;
  const qz = h('input', { type: 'number', id: 'bem-ov-qz', min: String(sym.minQuietZoneModules), max: '60', step: '1', value: ov.quietZoneModules !== undefined ? String(ov.quietZoneModules) : '', placeholder: tr('bem.ov.qzPh', 'automatic'), onchange: () => {
    const v = qz.value === '' ? undefined : Number(qz.value);
    if (v !== undefined && v < sym.minQuietZoneModules) { toastFn(tr('bem.ov.qzMin', 'Quiet zone below the {name} minimum ({n} modules) is not allowed — automatic is used.', { name: sym.name, n: sym.minQuietZoneModules })); qz.value = ''; setOv({ quietZoneModules: undefined }); return; }
    setOv({ quietZoneModules: v });
  } }) as HTMLInputElement;
  const bwr = h('input', { type: 'number', id: 'bem-ov-bwr', min: '0', max: '0.1', step: '0.005', value: ov.barWidthReductionMm !== undefined ? String(ov.barWidthReductionMm) : '', placeholder: '0', onchange: () => setOv({ barWidthReductionMm: bwr.value === '' ? undefined : Number(bwr.value) }) }) as HTMLInputElement;
  const symBox = h('div', { class: 'properties' },
    row(tr('bem.ov.hri', 'Human-readable interpretation'), hri, tr('bem.ov.hriNote', 'GS1 retail symbols (EAN/UPC) require the HRI on packaging.')),
    row(tr('bem.ov.mag', 'Magnification % (EAN/UPC: of 0.330 mm; GS1 80–200 %)'), mag),
    row(tr('bem.ov.qz', 'Quiet zone (modules)'), qz, tr('bem.ov.qzNote', 'Automatic uses the symbology standard; custom values below the minimum are rejected.')),
    row(tr('bem.ov.bwr', 'Bar width reduction (mm)'), bwr, tr('bem.ov.bwrNote', 'Print-gain compensation; ask your printer for the value.')),
  );
  return h('div', { class: 'bem-grid' },
    h('div', { class: 'bem-col' }, section(tr('bem.cfg.title', 'Settings for each format'), picker, box, applyAll)),
    h('div', { class: 'bem-col' }, section(tr('bem.ov.title', 'Barcode (all formats)'), symBox,
      h('p', { class: 'hint', text: tr('bem.ov.vectorNote', 'Vector files keep exact geometry: uniform scaling only, never rasterised. Raster files snap modules to whole pixels at the chosen DPI.') }),
      h('p', { class: 'hint', text: `${tr('bem.ov.formats', 'Vector formats')}: ${BEM_VECTOR.map((x) => BEM_LABEL[x]).join(', ')}` }))),
  );
}

/** Test seam for the acceptance runner. */
export function bemTestState(): unknown {
  return S ? { tab: S.tab, records: S.records.length, formats: S.settings.formats, destination: S.destination, plan: S.plan ? { files: S.plan.expectedFiles, conflicts: S.plan.conflicts } : null, running: S.running, result: S.result ? { ok: S.result.ok, written: S.result.files.filter((f) => f.status === 'written').length, failed: S.result.files.filter((f) => f.status === 'failed').length } : null, settings: S.settings } : null;
}
export function bemTestSet(patch: { records?: BatchRecord[]; destination?: string; template?: string; formats?: BemFormat[]; conflictPolicy?: ConflictPolicy; organize?: OrgRule[] }): void {
  if (!S) return;
  if (patch.records) S.records = patch.records;
  if (patch.destination) S.destination = patch.destination;
  if (patch.template !== undefined) S.settings.template = patch.template;
  if (patch.formats) S.settings.formats = patch.formats;
  if (patch.conflictPolicy) S.settings.conflictPolicy = patch.conflictPolicy;
  if (patch.organize) S.settings.organize = patch.organize;
  persist();
  render();
  void checkFolder();
  void refreshPlan();
}
void isolate;
