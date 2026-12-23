/**
 * rsL i18n — 18 languages in rsLozano's established order (do not reorder).
 * English is the APPROVED source catalog; every other catalog is DRAFT until
 * a human reviewer signs it off. Missing keys fall back to English, never to
 * raw keys. Brand strings and customer names are never translated.
 */
import en from '../i18n/en.json';
import ar from '../i18n/ar.json';
import ja from '../i18n/ja.json';
import fil from '../i18n/fil.json';
import bn from '../i18n/bn.json';
import ur from '../i18n/ur.json';
import ru from '../i18n/ru.json';
import hi from '../i18n/hi.json';
import zh from '../i18n/zh.json';
import ko from '../i18n/ko.json';
import id from '../i18n/id.json';
import ms from '../i18n/ms.json';
import tr from '../i18n/tr.json';
import fr from '../i18n/fr.json';
import de from '../i18n/de.json';
import es from '../i18n/es.json';
import pt from '../i18n/pt.json';
import it from '../i18n/it.json';
import { reviewedLangs } from '../../shared/languages';

export interface Lang { code: string; native: string; english: string; dir: 'ltr' | 'rtl'; locale: string; flag: string; tier: 1 | 2 }

const ALL_LANGS: Lang[] = [
  { code: 'en', native: 'English', english: 'English', dir: 'ltr', locale: 'en-GB', flag: 'gb', tier: 1 },
  { code: 'ar', native: 'العربية', english: 'Arabic', dir: 'rtl', locale: 'ar-SA-u-ca-gregory-nu-latn', flag: 'sa', tier: 1 },
  { code: 'ja', native: '日本語', english: 'Japanese', dir: 'ltr', locale: 'ja-JP', flag: 'jp', tier: 2 },
  { code: 'fil', native: 'Filipino', english: 'Filipino', dir: 'ltr', locale: 'fil-PH', flag: 'ph', tier: 2 },
  { code: 'bn', native: 'বাংলা', english: 'Bengali', dir: 'ltr', locale: 'bn-BD-u-ca-gregory-nu-latn', flag: 'bd', tier: 2 },
  { code: 'ur', native: 'اردو', english: 'Urdu', dir: 'rtl', locale: 'ur-PK-u-ca-gregory-nu-latn', flag: 'pk', tier: 2 },
  { code: 'ru', native: 'Русский', english: 'Russian', dir: 'ltr', locale: 'ru-RU', flag: 'ru', tier: 2 },
  { code: 'hi', native: 'हिन्दी', english: 'Hindi', dir: 'ltr', locale: 'hi-IN', flag: 'in', tier: 2 },
  { code: 'zh', native: '中文（简体）', english: 'Chinese (Simplified)', dir: 'ltr', locale: 'zh-CN', flag: 'cn', tier: 2 },
  { code: 'ko', native: '한국어', english: 'Korean', dir: 'ltr', locale: 'ko-KR', flag: 'kr', tier: 2 },
  { code: 'id', native: 'Bahasa Indonesia', english: 'Indonesian', dir: 'ltr', locale: 'id-ID', flag: 'id', tier: 2 },
  { code: 'ms', native: 'Bahasa Melayu', english: 'Malay', dir: 'ltr', locale: 'ms-MY', flag: 'my', tier: 2 },
  { code: 'tr', native: 'Türkçe', english: 'Turkish', dir: 'ltr', locale: 'tr-TR', flag: 'tr', tier: 2 },
  { code: 'fr', native: 'Français', english: 'French', dir: 'ltr', locale: 'fr-FR', flag: 'fr', tier: 2 },
  { code: 'de', native: 'Deutsch', english: 'German', dir: 'ltr', locale: 'de-DE', flag: 'de', tier: 2 },
  { code: 'es', native: 'Español', english: 'Spanish', dir: 'ltr', locale: 'es-ES', flag: 'es', tier: 2 },
  { code: 'pt', native: 'Português', english: 'Portuguese', dir: 'ltr', locale: 'pt-BR', flag: 'br', tier: 2 },
  { code: 'it', native: 'Italiano', english: 'Italian', dir: 'ltr', locale: 'it-IT', flag: 'it', tier: 2 },
];

type Catalog = Record<string, unknown> & { _meta?: { code: string; status: string; reviewer: string | null } };
const CATALOGS: Record<string, Catalog> = { en, ar, ja, fil, bn, ur, ru, hi, zh, ko, id, ms, tr, fr, de, es, pt, it } as Record<string, Catalog>;

/** Languages offered to the user: reviewed ones only. A saved choice that is not offered falls back to English. */
export const LANGS: Lang[] = reviewedLangs(ALL_LANGS, (code) => CATALOGS[code]?._meta?.status ?? 'DRAFT');
/** False while English is the only reviewed language: every language picker is then hidden. */
export const LANG_CHOICE = LANGS.length > 1;

let current: Lang = LANGS[0];
const listeners: Array<(l: Lang) => void> = [];

/** First-strong isolate: keeps customer/brand names intact inside RTL text (text-node <bdi>). */
export const isolate = (s: string): string => `⁨${s}⁩`;

export function lang(): Lang { return current; }

/** Run fn with another catalog active (no DOM side effects) — used for Tier-1 report languages. */
export function withLang<T>(code: string, fn: () => T): T {
  const prev = current;
  current = langByCode(code) ?? prev;
  try { return fn(); } finally { current = prev; }
}
export function langByCode(code: string): Lang | undefined { return LANGS.find((l) => l.code === code); }

export function catalogStatus(code: string): { status: string; reviewer: string | null; missing: number } {
  const c = CATALOGS[code];
  const keys = Object.keys(CATALOGS.en).filter((k) => k !== '_meta');
  const missing = c ? keys.filter((k) => typeof c[k] !== 'string').length : keys.length;
  return { status: c?._meta?.status ?? 'DRAFT', reviewer: c?._meta?.reviewer ?? null, missing };
}

/** Translation from the active catalog only (no English fallback); undefined when absent. */
export function tMaybe(key: string, params?: Record<string, string | number>): string | undefined {
  const v = CATALOGS[current.code]?.[key];
  if (typeof v !== 'string' || !v) return undefined;
  return params ? v.replace(/\{(\w+)\}/g, (m, p) => (p in params ? String(params[p]) : m)) : v;
}

/** Translate a key with {placeholders}; English fallback, never a raw key. */
export function t(key: string, params?: Record<string, string | number>): string {
  const fromCur = CATALOGS[current.code]?.[key];
  const fromEn = CATALOGS.en[key];
  let s = typeof fromCur === 'string' ? fromCur : typeof fromEn === 'string' ? fromEn : '';
  if (!s) { console.warn(`[i18n] missing key ${key}`); return ''; }
  if (params) s = s.replace(/\{(\w+)\}/g, (m, p) => (p in params ? String(params[p]) : m));
  return s;
}

export function fmtNumber(n: number, digits = 2): string {
  return new Intl.NumberFormat(current.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}
export function fmtInt(n: number): string { return new Intl.NumberFormat(current.locale).format(n); }
export function fmtDate(d: Date, withTime = false): string {
  return new Intl.DateTimeFormat(current.locale, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'long' }).format(d);
}

/** Apply translations to static markup: data-i18n / -title / -aria / -placeholder. */
export function translateDom(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n!); });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle!); });
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria!)); });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder!); });
}

export function setLang(code: string): Lang {
  current = langByCode(code) ?? LANGS[0];
  const html = document.documentElement;
  html.lang = current.code;
  html.dir = current.dir;
  html.dataset.script = ['ar', 'ur'].includes(current.code) ? current.code : ['zh', 'ja', 'ko'].includes(current.code) ? 'cjk' : ['hi', 'bn'].includes(current.code) ? 'indic' : 'latin';
  translateDom();
  for (const fn of listeners) fn(current);
  return current;
}

export function onLangChange(fn: (l: Lang) => void): void { listeners.push(fn); }

/** Proposed first-run language: navigator.language if supported, else English. */
export function proposedLang(): string {
  const nav = (navigator.language || 'en').toLowerCase();
  const exact = LANGS.find((l) => nav === l.code || nav.startsWith(l.code + '-'));
  if (exact) return exact.code;
  if (nav.startsWith('tl') && langByCode('fil')) return 'fil';
  return 'en';
}
