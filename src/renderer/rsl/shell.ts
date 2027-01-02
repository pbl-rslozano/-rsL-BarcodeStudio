/**
 * rsL shell: app bar, Customer Name Recall surfaces, language menu, theme,
 * navigation rail, splash, first-run wizard, settings, About, command palette,
 * shortcut sheet and the status line.
 *
 * Free build (v1.3-free): there is no license system. Customer details are
 * gated by FEATURE_CUSTOMER_DETAILS (src/shared/edition.ts).
 */
import { APP_NAME, DISPLAY_VERSION, BUILD_ID, poweredBy, buildStamp } from '../../shared/branding';
import { FEATURE_CUSTOMER_DETAILS } from '../../shared/edition';
import { DEFAULT_LOGO_IS_OFFICIAL } from '../../generated/default-logo';
import { brandBlockHtml } from './brand';
import { wireLogo } from './logo-motion';
import { FLAGS } from './flags';
import { LANGS, LANG_CHOICE, t, setLang, lang, onLangChange, isolate, catalogStatus, proposedLang, fmtDate, langByCode } from './i18n';
import {
  getIdentity, loadIdentity, onIdentityChange, setCustomer, setOperator, setPrefs, forgetCustomer, getStorageKind,
  validateCustomer, logoFromFile, initials, codeColor, exportIdentityJson, importIdentityJson, SITES, DEFAULT_CUSTOMER, type Customer,
} from './identity';
import { mountMono3D, type Mono3D } from './mono3d';

export interface ShellApi {
  openContact?(): Promise<void>;
  openNotices?(): Promise<void>;
  saveJsonDialog?(name: string, json: string): Promise<boolean>;
  openJsonDialog?(): Promise<string | null>;
}
export interface ShellCommand { id: string; label: () => string; keys?: string; run: () => void }

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

let api: ShellApi = {};
let commands: ShellCommand[] = [];
let toastFn: (m: string) => void = () => {};
let pageName = () => t('page.editor');
const mono: Record<string, Mono3D | undefined> = {};

/* ------------------------------------------------------------------ */
/* Motion + theme                                                      */
/* ------------------------------------------------------------------ */

const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');

export function reducedMotion(): boolean {
  const p = getIdentity().prefs.reduceMotion;
  return p === 'on' || (p === 'system' && mqReduce.matches);
}

function applyMotion(): void {
  document.documentElement.classList.toggle('rsl-reduced', reducedMotion());
}

function effectiveTheme(): 'light' | 'dark' {
  const p = getIdentity().prefs.theme;
  return p === 'system' ? (mqDark.matches ? 'dark' : 'light') : p;
}

function applyTheme(): void {
  document.documentElement.dataset.theme = effectiveTheme();
  $('btn-theme').title = `${t('app.theme')}: ${t(effectiveTheme() === 'dark' ? 'app.theme.dark' : 'app.theme.light')}`;
}

/* ------------------------------------------------------------------ */
/* Recall surfaces                                                     */
/* ------------------------------------------------------------------ */

export function announce(msg: string): void {
  const a = $('announcer');
  a.textContent = '';
  setTimeout(() => { a.textContent = msg; }, 30);
}

function avatar(el: HTMLElement, c: Customer): void {
  el.textContent = initials(c.shortName || c.legalName);
  el.style.background = codeColor(c.code);
}

/** True when the customer-details feature is on in this build. */
export function customerDetailsOn(): boolean { return FEATURE_CUSTOMER_DETAILS; }

export function renderRecall(): void {
  const id = getIdentity();
  const c = id.customer;
  document.documentElement.classList.toggle('no-customer', !FEATURE_CUSTOMER_DETAILS);
  $('status-powered').textContent = poweredBy();
  renderContext();
  if (!FEATURE_CUSTOMER_DETAILS) return;
  // App bar chip.
  avatar($('chip-avatar'), c);
  const name = $('chip-name');
  name.textContent = c.shortName;
  $('chip-site').textContent = c.site;
  const chip = $('customer-chip');
  chip.title = `${c.legalName}${c.site ? ' · ' + c.site : ''} — ${t('palette.switchCustomer')}`;
  chip.setAttribute('aria-label', `${c.legalName}${c.site ? ', ' + c.site : ''}. ${t('palette.switchCustomer')}`);
  // Company Logo slot.
  const img = $('company-logo-img') as HTMLImageElement;
  img.src = c.logo;
  img.alt = c.legalName;
}

export function renderContext(): void {
  const ctx = $('page-context');
  if (!FEATURE_CUSTOMER_DETAILS) {
    ctx.textContent = pageName();
    ctx.title = pageName();
    document.title = `${pageName()} — ${APP_NAME} ${DISPLAY_VERSION} · build ${BUILD_ID}`;
    return;
  }
  const c = getIdentity().customer;
  const parts = [isolate(c.shortName), c.site, pageName()].filter(Boolean);
  ctx.textContent = parts.join(' · ');
  ctx.title = `${c.legalName}${c.site ? ' · ' + c.site : ''}`;
  document.title = `${pageName()} · ${c.shortName} — ${APP_NAME} ${DISPLAY_VERSION} · build ${BUILD_ID}`;
}

/* ------------------------------------------------------------------ */
/* Language menu                                                       */
/* ------------------------------------------------------------------ */

function langLabel(code: string): string {
  const l = langByCode(code)!;
  return l.native === l.english ? l.native : `${l.native} — ${l.english}`;
}

function renderLangButton(): void {
  const l = lang();
  $('lang-flag').innerHTML = FLAGS[l.flag] ?? '';
  $('lang-code').textContent = l.code.toUpperCase();
  $('btn-lang').title = `${t('app.language')}: ${langLabel(l.code)}`;
}

function openLangMenu(): void {
  const menu = $('lang-menu');
  const btn = $('btn-lang');
  const search = $('lang-search') as HTMLInputElement;
  const list = $('lang-list');
  let active = Math.max(0, LANGS.findIndex((l) => l.code === lang().code));
  let shown = LANGS;
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    shown = LANGS.filter((l) => !q || l.native.toLowerCase().includes(q) || l.english.toLowerCase().includes(q) || l.code.startsWith(q));
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.innerHTML = shown.map((l, i) => {
      const st = catalogStatus(l.code).status;
      return `<li role="option" id="lang-opt-${l.code}" data-code="${l.code}" aria-selected="${l.code === lang().code}" class="${i === active ? 'active' : ''}" lang="${l.code}">` +
        `<span class="flag">${FLAGS[l.flag]}</span><span>${esc(l.native)}</span><span class="l-en" lang="en">${esc(l.english)}</span>` +
        (st !== 'APPROVED' ? `<span class="l-status" lang="en">${st}</span>` : '') + `</li>`;
    }).join('');
    list.setAttribute('aria-activedescendant', shown[active] ? `lang-opt-${shown[active].code}` : '');
  };
  const close = () => {
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    btn.focus();
  };
  const choose = (code: string) => { close(); void chooseLang(code); };
  const outside = (e: Event) => { if (!menu.contains(e.target as Node) && e.target !== btn && !btn.contains(e.target as Node)) close(); };
  search.value = '';
  draw();
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  search.focus();
  search.oninput = draw;
  search.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(shown.length - 1, active + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && shown[active]) { choose(shown[active].code); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); e.preventDefault(); e.stopPropagation(); }
  };
  list.onclick = (e) => {
    const li = (e.target as HTMLElement).closest('li');
    if (li?.dataset.code) choose(li.dataset.code);
  };
  document.addEventListener('pointerdown', outside, true);
}

export async function chooseLang(code: string): Promise<void> {
  setLang(code);
  await setOperator({ preferredLang: lang().code });
  toastFn(t('toast.langChanged', { lang: langLabel(lang().code) }));
}

/* ------------------------------------------------------------------ */
/* Dialog helpers                                                      */
/* ------------------------------------------------------------------ */

function dlgHead(titleId: string, title: string): string {
  return `<div class="dlg-head"><h2 id="${titleId}">${esc(title)}</h2><button type="button" class="btn small dlg-close" data-close aria-label="${esc(t('export.close'))}">✕</button></div>`;
}
function wireClose(d: HTMLDialogElement, onClose?: () => void): void {
  d.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => { b.onclick = () => d.close(); });
  d.onclose = () => { onClose?.(); };
}

/* ------------------------------------------------------------------ */
/* Customer form (wizard step 2 + settings)                            */
/* ------------------------------------------------------------------ */

interface CustomerForm { el: HTMLElement; read(): Customer | null }

function customerForm(initial: Customer): CustomerForm {
  const el = document.createElement('div');
  let logo = initial.logo;
  el.innerHTML = `
    <div class="field"><label for="cf-legal">${esc(t('id.legalName'))}<span class="req">${esc(t('id.required'))}</span></label>
      <input id="cf-legal" type="text" maxlength="120" value="${esc(initial.legalName)}" dir="auto" /><span class="err" id="cf-legal-err" hidden>${esc(t('id.errLegal'))}</span></div>
    <div class="field-row">
      <div class="field"><label for="cf-short">${esc(t('id.shortName'))}<span class="req">${esc(t('id.required'))}</span></label>
        <input id="cf-short" type="text" maxlength="24" value="${esc(initial.shortName)}" dir="auto" /><span class="err" id="cf-short-err" hidden>${esc(t('id.errShort'))}</span></div>
      <div class="field"><label for="cf-code">${esc(t('id.code'))}<span class="req">${esc(t('id.required'))}</span></label>
        <input id="cf-code" type="text" maxlength="6" value="${esc(initial.code)}" dir="ltr" style="text-transform:uppercase" /><span class="err" id="cf-code-err" hidden>${esc(t('id.errCode'))}</span></div>
    </div>
    <div class="field"><label for="cf-site">${esc(t('id.site'))}</label>
      <select id="cf-site" dir="ltr"><option value="">—</option>${SITES.map((s) => `<option${s === initial.site ? ' selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label>${esc(t('id.logo'))}</label>
      <div class="dropzone" id="cf-drop" tabindex="0" role="button" aria-label="${esc(t('id.logoDrop'))}">
        <span class="company-tile"><img id="cf-logo" alt="" /></span><span>${esc(t('id.logoDrop'))}</span>
        <input type="file" id="cf-file" accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg" hidden />
      </div>
      <span class="err" id="cf-logo-err" hidden>${esc(t('id.errLogo'))}</span>
      <div><button type="button" class="btn small" id="cf-logo-reset" style="margin-top:6px">${esc(t('id.logoReset'))}</button></div>
    </div>
    <div class="id-card" aria-live="polite"><span class="chip-avatar" id="cf-av"></span><div><div style="font-weight:600"><bdi id="cf-pv-name"></bdi></div><div class="hint" id="cf-pv-sub" dir="ltr"></div></div></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector(s) as T;
  const preview = () => {
    const c = { legalName: q<HTMLInputElement>('#cf-legal').value, shortName: q<HTMLInputElement>('#cf-short').value, code: q<HTMLInputElement>('#cf-code').value.toUpperCase(), logo, site: q<HTMLSelectElement>('#cf-site').value };
    q<HTMLImageElement>('#cf-logo').src = logo;
    q('#cf-pv-name').textContent = c.legalName || '—';
    q('#cf-pv-sub').textContent = [c.shortName, c.code, c.site].filter(Boolean).join(' · ');
    const av = q('#cf-av');
    av.textContent = initials(c.shortName || c.legalName || '?');
    av.style.background = codeColor(c.code || 'XX');
  };
  el.addEventListener('input', preview);
  el.addEventListener('change', preview);
  const drop = q('#cf-drop');
  const file = q<HTMLInputElement>('#cf-file');
  const take = async (f: File | undefined) => {
    if (!f) return;
    const uri = await logoFromFile(f);
    q('#cf-logo-err').hidden = !!uri;
    if (uri) { logo = uri; preview(); }
  };
  drop.onclick = () => file.click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } };
  file.onchange = () => take(file.files?.[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); void take(e.dataTransfer?.files?.[0]); };
  q('#cf-logo-reset').onclick = () => { logo = DEFAULT_CUSTOMER.logo; preview(); };
  preview();
  return {
    el,
    read() {
      const c: Customer = {
        legalName: q<HTMLInputElement>('#cf-legal').value, shortName: q<HTMLInputElement>('#cf-short').value,
        code: q<HTMLInputElement>('#cf-code').value.trim().toUpperCase(), logo, site: q<HTMLSelectElement>('#cf-site').value,
      };
      const e = validateCustomer(c);
      q('#cf-legal-err').hidden = !e.legalName;
      q('#cf-short-err').hidden = !e.shortName;
      q('#cf-code-err').hidden = !e.code;
      return Object.keys(e).length ? null : c;
    },
  };
}

/* ------------------------------------------------------------------ */
/* First-run wizard (skippable, 3 steps)                               */
/* ------------------------------------------------------------------ */

export function openWizard(): Promise<void> {
  return new Promise((resolve) => {
    const d = $('wizard-dialog') as HTMLDialogElement;
    // Steps: 1 language (only when there is a choice) · 2 customer (only with customer details on) · 3 operator.
    const steps = [...(LANG_CHOICE ? [1] : []), ...(FEATURE_CUSTOMER_DETAILS ? [2] : []), 3];
    let idx = 0;
    let step = steps[idx];
    let chosenLang = getIdentity().operator.preferredLang && getIdentity().prefs.firstRunDone ? getIdentity().operator.preferredLang : proposedLang();
    setLang(chosenLang);
    let form: CustomerForm | null = null;
    let pendingCustomer: Customer | null = null;
    const draw = () => {
      const body = step === 1
        ? `<p class="hint">${esc(t('wizard.lang'))}</p><div class="lang-grid">${LANGS.map((l) => `<button type="button" data-code="${l.code}" aria-pressed="${l.code === chosenLang}" lang="${l.code}"><span class="flag">${FLAGS[l.flag]}</span>${esc(l.native)}</button>`).join('')}</div>`
        : step === 2 ? `<p class="hint">${esc(t('wizard.customer'))}</p><div id="wz-form"></div>`
          : `<p class="hint">${esc(t('wizard.operator'))}</p><div class="field"><label for="wz-op">${esc(t('id.operator'))}</label><input id="wz-op" type="text" maxlength="60" dir="auto" value="${esc(getIdentity().operator.displayName)}" /></div>
             <div class="field"><label for="wz-role">${esc(t('id.role'))}</label><input id="wz-role" type="text" maxlength="40" dir="auto" value="${esc(getIdentity().operator.role)}" /></div>`;
      d.innerHTML = `${dlgHead('wizard-title', t('wizard.title'))}
        <div class="dlg-body">${steps.length > 1 ? `<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px"><div class="wizard-steps">${steps.map((_n, i) => `<span class="${i <= idx ? 'on' : ''}"></span>`).join('')}</div><span class="hint" style="margin:0">${esc(t('wizard.step', { n: idx + 1, total: steps.length }))}</span></div>` : ''}${body}</div>
        <div class="dlg-foot"><button type="button" class="btn" id="wz-skip">${esc(t('wizard.skip'))}</button><span class="spacer"></span>
          ${idx > 0 ? `<button type="button" class="btn" id="wz-back">${esc(t('wizard.back'))}</button>` : ''}
          <button type="button" class="btn primary" id="wz-next">${esc(step === 3 ? t('wizard.finish') : t('wizard.next'))}</button></div>`;
      wireClose(d);
      if (step === 1) {
        d.querySelectorAll<HTMLButtonElement>('.lang-grid button').forEach((b) => {
          b.onclick = () => { chosenLang = b.dataset.code!; setLang(chosenLang); draw(); (d.querySelector(`[data-code="${chosenLang}"]`) as HTMLElement)?.focus(); };
        });
      }
      if (step === 2) {
        form = customerForm(pendingCustomer ?? getIdentity().customer);
        d.querySelector('#wz-form')!.appendChild(form.el);
      }
      (d.querySelector('#wz-skip') as HTMLElement).onclick = () => d.close();
      const back = d.querySelector('#wz-back') as HTMLElement | null;
      if (back) back.onclick = () => { if (step === 2 && form) pendingCustomer = form.read() ?? pendingCustomer; idx--; step = steps[idx]; draw(); };
      (d.querySelector('#wz-next') as HTMLElement).onclick = async () => {
        if (step === 2) {
          const c = form?.read();
          if (!c) return;
          pendingCustomer = c;
        }
        if (step === 3) {
          await setOperator({ displayName: (d.querySelector('#wz-op') as HTMLInputElement).value, role: (d.querySelector('#wz-role') as HTMLInputElement).value || 'QC/QA', preferredLang: chosenLang });
          if (FEATURE_CUSTOMER_DETAILS && pendingCustomer) await setCustomer(pendingCustomer);
          d.close();
          return;
        }
        idx++;
        step = steps[idx];
        draw();
      };
    };
    d.onclose = null;
    draw();
    d.addEventListener('close', async () => {
      await setPrefs({ firstRunDone: true });
      if (!getIdentity().operator.preferredLang) await setOperator({ preferredLang: chosenLang });
      resolve();
    }, { once: true });
    d.showModal();
  });
}

/* ------------------------------------------------------------------ */
/* Splash: greeting + decode reveal (once per session)                 */
/* ------------------------------------------------------------------ */

export function showSplash(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    try { if (sessionStorage.getItem('rsl-splash')) { resolve(); return; } sessionStorage.setItem('rsl-splash', '1'); } catch { /* session-only */ }
    const id = getIdentity();
    const el = $('splash');
    const h = new Date().getHours();
    const name = id.operator.displayName;
    const greet = name ? t(h < 12 ? 'splash.morning' : h < 18 ? 'splash.afternoon' : 'splash.evening', { name: isolate(name) }) : t('splash.welcome');
    el.innerHTML = `<div class="splash-inner"><div class="splash-3d" id="splash-3d"></div>
      <p class="splash-greet">${esc(greet)}</p>${FEATURE_CUSTOMER_DETAILS ? `<p class="splash-for">${esc(t('splash.preparing'))}</p>` : ''}
      <div class="splash-customer" dir="auto" aria-live="polite"><bdi id="splash-name"></bdi></div>
      <button type="button" class="splash-skip" id="splash-skip">${esc(t('splash.skip'))}</button></div>`;
    el.hidden = false;
    const reduce = reducedMotion();
    mono.splash = mountMono3D($('splash-3d'), { reducedMotion: reduce, play: 'to-bars' });
    const target = FEATURE_CUSTOMER_DETAILS ? id.customer.legalName : `${APP_NAME}`;
    const nameEl = $('splash-name');
    const finish = () => {
      if (done) return;
      done = true;
      el.classList.add('out');
      setTimeout(() => { el.hidden = true; el.classList.remove('out'); mono.splash?.dispose(); mono.splash = undefined; el.textContent = ''; resolve(); }, reduce ? 0 : 400);
    };
    $('splash-skip').onclick = finish;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { document.removeEventListener('keydown', onKey); finish(); } };
    document.addEventListener('keydown', onKey);
    if (reduce) {
      nameEl.textContent = target;
      setTimeout(finish, 1200);
      return;
    }
    // Decode reveal ≤ 900 ms: glyph noise resolving to the name.
    const glyphs = '01#%&*+=<>/\\|░▒▓ABCDEFGHJKLMNPQRSTUVWXYZ';
    const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(target), (s) => s.segment);
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 880);
      const settled = Math.floor(p * graphemes.length);
      nameEl.textContent = graphemes.map((g, i) => (i < settled || g.trim() === '' ? g : glyphs[(Math.random() * glyphs.length) | 0])).join('');
      if (p < 1) requestAnimationFrame(tick);
      else { nameEl.textContent = target; setTimeout(finish, 650); }
    };
    requestAnimationFrame(tick);
  });
}

/* ------------------------------------------------------------------ */
/* About                                                               */
/* ------------------------------------------------------------------ */

export function openAbout(): void {
  const d = $('about-dialog') as HTMLDialogElement;
  const rows = LANGS.map((l) => {
    const st = catalogStatus(l.code);
    return `<tr><td><span class="flag">${FLAGS[l.flag]}</span></td><td lang="${l.code}">${esc(l.native)}</td><td lang="en">${esc(l.english)}</td><td class="${st.status === 'APPROVED' ? 'st-approved' : 'st-draft'}">${esc(t(`about.status.${st.status === 'APPROVED' ? 'APPROVED' : 'DRAFT'}`))}</td></tr>`;
  }).join('');
  d.innerHTML = `${dlgHead('about-title', t('about.title'))}
    <div class="about-hero"><div class="about-3d" id="about-3d"></div>
      <div>${brandBlockHtml(effectiveTheme() === 'light')}
        <div class="about-stamp" dir="ltr">${esc(APP_NAME)} · ${esc(buildStamp())}</div></div></div>
    <div class="dlg-body">
      <p>${esc(t(document.documentElement.dataset.lookup ? 'about.offlineAsk' : 'about.offline'))}</p>
      <p class="hint">${esc(t('about.verifyNote'))}</p>
      ${DEFAULT_LOGO_IS_OFFICIAL || !FEATURE_CUSTOMER_DETAILS ? '' : '<p class="hint" lang="en">Company Logo: the default slot shows a text tile — the official company SVG is not bundled in this build. Add it in Settings → Identity, or place it at assets/customer/default-logo.svg before building.</p>'}
      <h3 style="font-size:13px;margin:16px 0 6px">${esc(t('about.languages'))}</h3>
      <table class="lang-table">${rows}</table>
      <p class="credit" dir="ltr">${esc(poweredBy())}</p>
    </div>
    <div class="dlg-foot"><button type="button" class="btn" id="about-notices">${esc(t('about.thirdParty'))}</button>
      <button type="button" class="btn" id="about-contact">${esc(t('app.contact'))}</button><span class="spacer"></span>
      <button type="button" class="btn primary" data-close>${esc(t('export.close'))}</button></div>`;
  ($('about-notices') as HTMLElement).onclick = () => { void api.openNotices?.(); };
  ($('about-contact') as HTMLElement).onclick = () => { void api.openContact?.(); };
  if (!d.open) d.showModal();
  // Dispose any previous instance first; each close handler disposes only its own instance.
  mono.about?.dispose();
  const inst = mountMono3D($('about-3d'), { reducedMotion: reducedMotion(), play: 'once' });
  mono.about = inst;
  wireClose(d, () => { inst.dispose(); if (mono.about === inst) mono.about = undefined; });
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export function openSettings(tab: 'identity' | 'appearance' | 'data' = 'identity'): void {
  const d = $('settings-dialog') as HTMLDialogElement;
  const tabs: Array<[typeof tab, string]> = [['identity', 'settings.identity'], ['appearance', 'settings.appearance'], ['data', 'settings.data']];
  let form: CustomerForm | null = null;
  const draw = () => {
    d.innerHTML = `${dlgHead('settings-title', t('settings.title'))}
      <div class="tabs" role="tablist">${tabs.map(([id, key]) => `<button type="button" role="tab" class="tab" data-tab="${id}" aria-selected="${id === tab}">${esc(t(key))}</button>`).join('')}</div>
      <div class="dlg-body" id="st-body" role="tabpanel"></div>
      <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn" data-close>${esc(t('settings.cancel'))}</button>
        ${tab === 'identity' ? `<button type="button" class="btn primary" id="st-save">${esc(t('settings.save'))}</button>` : ''}</div>`;
    wireClose(d);
    d.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab as typeof tab; draw(); }; });
    const body = d.querySelector('#st-body') as HTMLElement;
    const id = getIdentity();
    if (tab === 'identity') {
      form = FEATURE_CUSTOMER_DETAILS ? customerForm(id.customer) : null;
      if (form) body.appendChild(form.el);
      const op = document.createElement('div');
      op.innerHTML = `<div class="field-row"${form ? ' style="margin-top:12px"' : ''}><div class="field"><label for="st-op">${esc(t('id.operator'))}</label><input id="st-op" type="text" maxlength="60" dir="auto" value="${esc(id.operator.displayName)}"/></div>
        <div class="field"><label for="st-role">${esc(t('id.role'))}</label><input id="st-role" type="text" maxlength="40" dir="auto" value="${esc(id.operator.role)}"/></div></div>`;
      body.appendChild(op);
      (d.querySelector('#st-save') as HTMLElement).onclick = async () => {
        const c = form ? form.read() : null;
        if (form && !c) return;
        await setOperator({ displayName: (d.querySelector('#st-op') as HTMLInputElement).value, role: (d.querySelector('#st-role') as HTMLInputElement).value });
        if (c) await setCustomer(c);
        d.close();
      };
    } else if (tab === 'appearance') {
      body.innerHTML = `
        ${LANG_CHOICE ? `<div class="field"><label for="st-lang">${esc(t('app.language'))}</label><select id="st-lang">${LANGS.map((l) => `<option value="${l.code}"${l.code === lang().code ? ' selected' : ''}>${esc(langLabel(l.code))}</option>`).join('')}</select></div>` : ''}
        <div class="field"><label for="st-theme">${esc(t('app.theme'))}</label><select id="st-theme">
          <option value="system"${id.prefs.theme === 'system' ? ' selected' : ''}>System · ${esc(t('app.theme.light'))} / ${esc(t('app.theme.dark'))}</option>
          <option value="light"${id.prefs.theme === 'light' ? ' selected' : ''}>${esc(t('app.theme.light'))}</option>
          <option value="dark"${id.prefs.theme === 'dark' ? ' selected' : ''}>${esc(t('app.theme.dark'))}</option></select></div>
        <div class="field"><label for="st-motion">${esc(t('settings.motion'))}</label><select id="st-motion">
          <option value="system"${id.prefs.reduceMotion === 'system' ? ' selected' : ''}>${esc(t('settings.motionHint'))}</option>
          <option value="on"${id.prefs.reduceMotion === 'on' ? ' selected' : ''}>✓ ${esc(t('settings.motion'))}</option>
          <option value="off"${id.prefs.reduceMotion === 'off' ? ' selected' : ''}>✕ ${esc(t('settings.motion'))}</option></select></div>`;
      if (LANG_CHOICE) (body.querySelector('#st-lang') as HTMLSelectElement).onchange = (e) => { void chooseLang((e.target as HTMLSelectElement).value).then(draw); };
      (body.querySelector('#st-theme') as HTMLSelectElement).onchange = async (e) => { await setPrefs({ theme: (e.target as HTMLSelectElement).value as 'light' | 'dark' | 'system' }); applyTheme(); };
      (body.querySelector('#st-motion') as HTMLSelectElement).onchange = async (e) => { await setPrefs({ reduceMotion: (e.target as HTMLSelectElement).value as 'system' | 'on' | 'off' }); applyMotion(); };
    } else {
      const recent = id.recent;
      body.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn" id="st-export">${esc(t('settings.export'))}</button>
        <button type="button" class="btn" id="st-import">${esc(t('settings.import'))}</button></div>
        <p class="hint" id="st-data-msg" aria-live="polite"></p>
        ${FEATURE_CUSTOMER_DETAILS ? `<h3 style="font-size:13px;margin:16px 0 6px">${esc(t('palette.recentCustomers'))}</h3>
        <ul style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px">${recent.map((c, i) => `<li class="id-card" style="margin:0"><span class="chip-avatar" style="background:${codeColor(c.code)}">${esc(initials(c.shortName))}</span><div style="min-width:0;flex:1"><bdi style="font-weight:600">${esc(c.legalName)}</bdi><div class="hint" dir="ltr" style="margin:0">${esc([c.code, c.site].filter(Boolean).join(' · '))}</div></div><button type="button" class="btn small" data-forget="${i}">${esc(t('settings.forget'))}</button></li>`).join('')}</ul>` : ''}
        <p class="hint">Storage: <span class="mono">${getStorageKind()}</span></p>`;
      const msg = body.querySelector('#st-data-msg') as HTMLElement;
      (body.querySelector('#st-export') as HTMLElement).onclick = async () => {
        const json = await exportIdentityJson();
        await api.saveJsonDialog?.(FEATURE_CUSTOMER_DETAILS ? `BarcodeStudio_${getIdentity().customer.code}_identity.json` : 'BarcodeStudio_settings.json', json);
      };
      (body.querySelector('#st-import') as HTMLElement).onclick = async () => {
        const text = await api.openJsonDialog?.();
        if (!text) return;
        try { await importIdentityJson(text); setLang(getIdentity().operator.preferredLang); msg.textContent = t('settings.imported'); draw(); }
        catch (e) { msg.textContent = t('settings.importFailed', { error: e instanceof Error ? e.message : String(e) }); }
      };
      body.querySelectorAll<HTMLElement>('[data-forget]').forEach((b) => {
        b.onclick = async () => {
          const c = recent[Number(b.dataset.forget)];
          if (!c || !confirmForget(c)) return;
          await forgetCustomer(c.code, c.legalName);
          draw();
        };
      });
    }
  };
  draw();
  if (!d.open) d.showModal();
}

function confirmForget(c: Customer): boolean {
  // Synchronous confirm is acceptable for a destructive, rare action in a desktop app.
  return window.confirm(t('settings.forgetConfirm', { customer: c.legalName }));
}

/* ------------------------------------------------------------------ */
/* Command palette (Ctrl/⌘+K)                                          */
/* ------------------------------------------------------------------ */

export function openPalette(mode: 'all' | 'customers' = 'all'): void {
  const d = $('palette-dialog') as HTMLDialogElement;
  d.innerHTML = `<input id="pal-q" type="search" autocomplete="off" placeholder="${esc(t('palette.placeholder'))}" aria-controls="pal-list" role="combobox" aria-expanded="true" /><ul id="pal-list" class="palette-list" role="listbox"></ul>`;
  const q = d.querySelector('#pal-q') as HTMLInputElement;
  const list = d.querySelector('#pal-list') as HTMLElement;
  let active = 0;
  type Item = { kind: 'cmd' | 'cust'; label: string; keys?: string; run: () => void; cust?: Customer };
  let items: Item[] = [];
  const build = () => {
    const s = q.value.trim().toLowerCase();
    const cust: Item[] = !FEATURE_CUSTOMER_DETAILS ? [] : getIdentity().recent.map((c) => ({ kind: 'cust' as const, label: c.legalName, cust: c, run: () => { void switchCustomer(c); } }));
    const cmds: Item[] = mode === 'customers' && FEATURE_CUSTOMER_DETAILS ? [] : commands.map((c) => ({ kind: 'cmd' as const, label: c.label(), keys: c.keys, run: c.run }));
    items = [...cust, ...cmds].filter((i) => !s || i.label.toLowerCase().includes(s) || (i.cust && i.cust.code.toLowerCase().includes(s)));
    active = Math.min(active, Math.max(0, items.length - 1));
    if (items.length === 0) { list.innerHTML = `<li class="grp">${esc(t('palette.noResults'))}</li>`; return; }
    let html = '';
    let lastKind = '';
    items.forEach((it, i) => {
      if (it.kind !== lastKind) { html += `<li class="grp" role="presentation">${esc(t(it.kind === 'cust' ? 'palette.recentCustomers' : 'palette.commands'))}</li>`; lastKind = it.kind; }
      const av = it.cust ? `<span class="chip-avatar" style="background:${codeColor(it.cust.code)}">${esc(initials(it.cust.shortName))}</span>` : '';
      const sub = it.cust ? ` <span class="hint-k">${esc([it.cust.code, it.cust.site].filter(Boolean).join(' · '))}</span>` : it.keys ? ` <span class="hint-k">${esc(it.keys)}</span>` : '';
      html += `<li class="opt${i === active ? ' active' : ''}" role="option" id="pal-${i}" data-i="${i}" aria-selected="${i === active}">${av}<bdi>${esc(it.label)}</bdi>${sub}</li>`;
    });
    list.innerHTML = html;
    q.setAttribute('aria-activedescendant', `pal-${active}`);
    (list.querySelector('.opt.active') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
  };
  const runAt = (i: number) => { const it = items[i]; if (!it) return; d.close(); it.run(); };
  q.oninput = () => { active = 0; build(); };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); build(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); build(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); runAt(active); }
  };
  list.onclick = (e) => { const li = (e.target as HTMLElement).closest('.opt') as HTMLElement | null; if (li) runAt(Number(li.dataset.i)); };
  build();
  d.showModal();
  q.focus();
}

export async function switchCustomer(c: Customer): Promise<void> {
  await setCustomer(c);
}

/* ------------------------------------------------------------------ */
/* Shortcuts sheet                                                     */
/* ------------------------------------------------------------------ */

export function openShortcuts(): void {
  const d = $('shortcuts-dialog') as HTMLDialogElement;
  const rows: Array<[string, string]> = [
    ['Ctrl K', t('shortcuts.palette')], ['?', t('shortcuts.help')], ['Esc', t('shortcuts.close')],
    ['Ctrl N', t('toolbar.newTitle')], ['Ctrl O', t('toolbar.openTitle')], ['Ctrl S', t('toolbar.saveTitle')],
    ['Ctrl E', t('toolbar.exportTitle')], ['Ctrl B', t('left.batchButtonTitle')], ['Ctrl +', t('center.zoomIn')],
    ['Ctrl -', t('center.zoomOut')], ['Ctrl 0', t('center.fitTitle')], ['F1', t('nav.about')],
  ];
  d.innerHTML = `${dlgHead('shortcuts-title', t('shortcuts.title'))}<div class="dlg-body"><table class="shortcut-table">${rows.map(([k, v]) => `<tr><td style="width:110px" dir="ltr"><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('')}</table></div>`;
  wireClose(d);
  d.showModal();
}

/* ------------------------------------------------------------------ */
/* Report chrome (customer header / rsL footer / watermark)            */
/* ------------------------------------------------------------------ */

export function reportChrome(docId: string, title: string): { css: string; header: string; footer: string } {
  const c = getIdentity().customer;
  const op = getIdentity().operator.displayName;
  const printed = new Date();
  const css = `
  @page { size: A4; margin: 14mm 14mm 18mm; @bottom-center { content: "${t('report.page', { x: '" counter(page) "', y: '" counter(pages) "' }).replace(/"/g, '\\"')}"; font: 9pt 'Segoe UI', Arial, sans-serif; color: #5B6B82; } }
  .rh { display:flex; align-items:center; gap:16px; border-bottom:2px solid #0B1B33; padding-bottom:10px; margin-bottom:18px; }
  .rh img { height:44px; max-width:120px; object-fit:contain; }
  .rh .rt { flex:1; } .rh h1 { margin:0; font-size:19px; } .rh .cn { font-size:12.5px; color:#334155; }
  .rh table { border-collapse:collapse; width:auto; font-size:11px; margin:0; } .rh td { border:0; padding:1px 0 1px 10px; text-align:end; }
  .rf { margin-top:26px; border-top:1px solid #cbd5e1; padding-top:8px; font-size:10.5px; color:#5B6B82; display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
  .credit { margin-top:6px; font-size:10.5px; color:#5B6B82; }`;
  const who = FEATURE_CUSTOMER_DETAILS
    ? `${esc(t('report.customer'))}: <bdi>${esc(c.legalName)}</bdi>${c.site ? ` · ${esc(t('report.site'))}: ${esc(c.site)}` : ''}${op ? ` · ${esc(t('report.operator'))}: <bdi>${esc(op)}</bdi>` : ''}`
    : (op ? `${esc(t('report.operator'))}: <bdi>${esc(op)}</bdi>` : '');
  const logo = FEATURE_CUSTOMER_DETAILS ? `<img src="${c.logo}" alt="${esc(c.legalName)}">` : '';
  const header = `<div class="rh">${logo}<div class="rt"><h1>${esc(title)}</h1><div class="cn">${who}</div></div>
    <table><tr><td>${esc(t('report.docId'))}</td><td dir="ltr"><b>${esc(docId)}</b></td></tr><tr><td>${esc(t('report.revision'))}</td><td dir="ltr">00</td></tr><tr><td>${esc(t('report.printed'))}</td><td>${esc(fmtDate(printed, true))}</td></tr></table></div>`;
  const footer = `<div class="rf"><span dir="ltr">${esc(poweredBy())}</span></div>`;
  return { css, header, footer };
}

/* ------------------------------------------------------------------ */
/* Init                                                                */
/* ------------------------------------------------------------------ */

export interface ShellInit {
  api: ShellApi;
  toast: (m: string) => void;
  commands: ShellCommand[];
  pageName?: () => string;
  onBatch: () => void;
}

export async function initShell(init: ShellInit): Promise<void> {
  api = init.api;
  toastFn = init.toast;
  commands = init.commands;
  if (init.pageName) pageName = init.pageName;

  await loadIdentity();
  const id = getIdentity();
  setLang(id.prefs.firstRunDone ? id.operator.preferredLang : proposedLang());
  applyTheme();
  applyMotion();
  mqDark.addEventListener('change', applyTheme);
  mqReduce.addEventListener('change', applyMotion);

  $('brand-slot').innerHTML = brandBlockHtml();
  wireLogo(reducedMotion);
  $('storage-banner').hidden = getStorageKind() !== 'session';
  // Brand shine pauses when the tab is hidden.
  document.addEventListener('visibilitychange', () => document.documentElement.classList.toggle('rsl-paused', document.hidden));

  renderLangButton();
  renderRecall();

  onIdentityChange(() => {
    renderRecall();
    if (!FEATURE_CUSTOMER_DETAILS) return;
    const c = getIdentity().customer;
    announce(t('toast.customerSwitched', { customer: isolate(c.legalName) }));
  });
  onLangChange(() => { renderLangButton(); renderRecall(); applyTheme(); });

  // App bar wiring.
  if (!LANG_CHOICE) ($('btn-lang').parentElement as HTMLElement).style.display = 'none';
  $('btn-lang').onclick = () => { if ($('lang-menu').hidden) openLangMenu(); };
  $('btn-theme').onclick = async () => { await setPrefs({ theme: effectiveTheme() === 'dark' ? 'light' : 'dark' }); applyTheme(); };
  $('btn-contact').onclick = () => { void api.openContact?.(); };
  if (FEATURE_CUSTOMER_DETAILS) $('customer-chip').onclick = () => openPalette('customers');
  $('btn-command').onclick = () => openPalette();

  // Navigation rail.
  const rail = $('nav-rail');
  rail.classList.toggle('collapsed', id.prefs.navCollapsed);
  $('nav-collapse').onclick = async () => {
    const col = !rail.classList.contains('collapsed');
    rail.classList.toggle('collapsed', col);
    $('nav-collapse').title = t(col ? 'nav.expand' : 'nav.collapse');
    await setPrefs({ navCollapsed: col });
  };
  $('nav-batch').onclick = init.onBatch;
  $('nav-settings').onclick = () => openSettings();
  $('nav-about').onclick = openAbout;
  $('nav-shortcuts').onclick = openShortcuts;
  $('nav-editor').onclick = () => ($('data') as HTMLElement).focus();

  // Global shortcuts: Ctrl/⌘+K palette, ? sheet, F1 about.
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (!mod && e.key === '?' && !typing) { e.preventDefault(); openShortcuts(); }
    else if (e.key === 'F1') { e.preventDefault(); openAbout(); }
  });

  // First run → wizard; every session → splash (once).
  if (!id.prefs.firstRunDone) {
    await openWizard();
  }
  await showSplash();
}
