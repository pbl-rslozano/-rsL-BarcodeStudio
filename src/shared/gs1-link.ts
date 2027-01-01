/**
 * Second-level check: a GS1 link (GS1 Digital Link URI) pasted by the reviewer
 * is compared with the barcode, and the reviewer records what a registry shows.
 *
 * Nothing in this file goes online (see product-lookup.ts for that). The app opens the page in the default browser
 * only when the reviewer asks, and it cannot confirm what the page showed.
 *
 * No Node modules here: the renderer imports this file.
 */
import type { SymbologyId } from './types';
import { encodedGtin14, type ApprovalResult, type ApprovalStatus, type DecodeState } from './approval';
import { escH, type Translate } from './approval-report';
import { lookupAi } from './gs1-ais';
import { gtinCheckDigit } from './check-digits';

/** GS1 offices whose sites we have identified. Any other site is shown as "not on the list". */
const GS1_SITES = ['gs1.org', 'gs1.org.sa', 'gs1us.org', 'gs1uk.org', 'gs1au.org', 'gs1nz.org', 'gs1eg.org', 'gs1.org.sg', 'gs1.se', 'gs1.eu'];

export type ParsedLink =
  | { ok: true; url: string; host: string; gs1Site: boolean; gtin: string; others: Array<{ ai: string; value: string }> }
  | { ok: false; reason: string };

const NOT_A_LINK = 'This is not a web link. Paste the full address, starting with https://.';

export function parseGs1Link(text: string): ParsedLink {
  const fail = (reason: string): ParsedLink => ({ ok: false, reason });
  let url: URL;
  let seg: string[];
  try {
    url = new URL(text.trim());
    seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch { return fail(NOT_A_LINK); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return fail(NOT_A_LINK);
  if (url.username || url.password) return fail('The link holds a user name or password. Paste the plain product link.');

  // GTIN-8/12/13 without leading zeros were allowed by early versions of the standard.
  const at = seg.flatMap((s, i) => (s === '01' && /^(\d{8}|\d{12,14})$/.test(seg[i + 1] ?? '') ? [i] : []));
  if (at.length === 0) return fail('The link has no GTIN. A GS1 link has /01/ followed by the 14-digit number.');
  if (at.length > 1) return fail('The link has more than one GTIN, so it cannot be compared.');
  const digits = seg[at[0] + 1];
  if (gtinCheckDigit(digits.slice(0, -1)) !== Number(digits.slice(-1))) return fail('The GTIN in the link has a wrong check digit.');

  const others: Array<{ ai: string; value: string }> = [];
  for (let i = at[0] + 2; i + 1 < seg.length; i += 2) if (lookupAi(seg[i])) others.push({ ai: seg[i], value: seg[i + 1] });
  url.searchParams.forEach((value, ai) => { if (lookupAi(ai)) others.push({ ai, value }); });
  const host = url.hostname;
  return { ok: true, url: url.href, host, gs1Site: GS1_SITES.some((d) => host === d || host.endsWith(`.${d}`)), gtin: digits.padStart(14, '0'), others };
}

/**
 * Barcode to make from a link. A GS1 type that is already chosen is kept and also gets the
 * batch, dates and so on; otherwise the length of the number decides the type.
 */
export function linkBarcode(link: Extract<ParsedLink, { ok: true }>, current: SymbologyId): { symbology: SymbologyId; data: string } {
  if (current === 'gs1-128' || current === 'gs1datamatrix') {
    return { symbology: current, data: [{ ai: '01', value: link.gtin }, ...link.others].map((o) => `(${o.ai})${o.value}`).join('') };
  }
  const data = lookupNumber(link.gtin);
  const byLength: Record<number, SymbologyId> = { 8: 'ean8', 12: 'upca', 13: 'ean13', 14: 'itf14' };
  return { symbology: byLength[data.length], data };
}

/** GTIN in the barcode; a 2D code or Code 128 may hold a GS1 link itself. */
export function barcodeGtin(symbology: SymbologyId, encodedData: string): string | null {
  const direct = encodedGtin14(symbology, encodedData);
  if (direct) return direct;
  const p = parseGs1Link(encodedData);
  return p.ok ? p.gtin : null;
}

/** approvedKey = GTIN in the link, actualKey = GTIN in the barcode. */
export function compareLink(symbology: SymbologyId, encodedData: string, decode: DecodeState, link: string | undefined): ApprovalResult {
  const basis = decode === 'decoded-ok' ? 'decoded' : 'encoded';
  const have = decode === 'decode-failed' ? null : barcodeGtin(symbology, encodedData);
  const res = (status: ApprovalStatus, reason: string, want: string | null = null): ApprovalResult => ({ status, basis, approvedKey: want, actualKey: have, reason });
  if (!(link ?? '').trim()) return res('not-checked', 'No GS1 link was given.');
  const p = parseGs1Link(link!);
  if (!p.ok) return res('cannot-compare', p.reason);
  if (decode === 'decode-failed') return res('cannot-compare', 'The barcode did not decode correctly, so the link was not compared.', p.gtin);
  if (!have) return res('cannot-compare', 'The barcode holds no GTIN to compare with the link.', p.gtin);
  return p.gtin === have
    ? res('match', 'The link and the barcode carry the same number.', p.gtin)
    : res('mismatch', `The link and the barcode carry different numbers (barcode ${have}, link ${p.gtin}).`, p.gtin);
}

/** Where the reviewer looked. GS1 registries can confirm a number; the others only support it. */
export const LOOKUP_SOURCES = [
  { id: 'link', name: null, url: null, gs1: false },
  { id: 'gs1sa', name: 'GS1 Saudi Arabia', url: 'https://npc.gs1.org.sa/catalog', gs1: true },
  { id: 'vbg', name: 'Verified by GS1', url: 'https://www.gs1.org/services/verified-by-gs1', gs1: true },
  { id: 'gs1us', name: 'GS1 US database', url: 'https://www.gs1us.org/tools/gs1-company-database-gepir', gs1: true },
  { id: 'upcitemdb', name: 'UPCitemdb', url: 'https://www.upcitemdb.com/', gs1: false },
  { id: 'off', name: 'Open Food Facts', url: 'https://world.openfoodfacts.org/', gs1: false },
] as const;
export const LOOKUP_RESULTS = ['same', 'different', 'notfound'] as const;

/** Address to open for a source, or null. The main process calls this too, so the page cannot open anything else. */
export function lookupUrl(source: string, link: string): string | null {
  if (source === 'link') { const p = parseGs1Link(link); return p.ok ? p.url : null; }
  return LOOKUP_SOURCES.find((s) => s.id === source)?.url ?? null;
}

/** GTIN-14 without its filler zeros, as printed under the barcode. */
export function lookupNumber(gtin14: string): string {
  return gtin14.replace(/^0{6}(?=\d{8}$)|^00(?=\d{12}$)|^0(?=\d{13}$)/, '');
}

export interface LinkCheckInput {
  link: string;
  /** Id from LOOKUP_SOURCES, or ''. */
  source: string;
  /** One of LOOKUP_RESULTS, or '' when nobody looked it up. */
  result: string;
  /** Product and company as the page showed them. */
  shown: string;
  /** True when the app itself fetched `shown` and nobody changed it since. */
  fetched?: boolean;
}
export type LevelTwo = 'confirmed' | 'failed' | 'incomplete' | 'not-checked';

function sourceInfo(input: LinkCheckInput): { name: string; gs1: boolean } | null {
  if (input.source === 'link') { const p = parseGs1Link(input.link); return p.ok ? { name: p.host, gs1: p.gs1Site } : null; }
  const s = LOOKUP_SOURCES.find((x) => x.id === input.source);
  return s?.name ? { name: s.name, gs1: s.gs1 } : null;
}

export function levelTwo(input: LinkCheckInput, cmp: ApprovalResult): LevelTwo {
  if (cmp.status === 'mismatch' || input.result === 'different') return 'failed';
  if (cmp.status === 'not-checked' && !input.result) return 'not-checked';
  return input.result === 'same' && sourceInfo(input)?.gs1 && cmp.actualKey !== null && cmp.status !== 'cannot-compare' ? 'confirmed' : 'incomplete';
}

const CMP: Record<ApprovalStatus, [string, string]> = {
  match: ['ok', 'report.appr.match'], mismatch: ['bad', 'report.appr.mismatch'],
  'not-checked': ['pending', 'report.appr.notChecked'], 'cannot-compare': ['bad', 'report.appr.cannotCompare'],
};
const LEVEL: Record<LevelTwo, [string, string]> = {
  confirmed: ['ok', 'report.link.confirmed'], failed: ['bad', 'report.link.failed'],
  incomplete: ['pending', 'report.link.incomplete'], 'not-checked': ['pending', 'report.appr.notChecked'],
};

export function linkCheckHtml(input: LinkCheckInput, cmp: ApprovalResult, t: Translate): string {
  const row = (key: string, cell: string) => `<tr><th>${escH(t(key))}</th><td${cell}</td></tr>`;
  const tag = ([cls, key]: [string, string]) => `<span class="${cls}">${escH(t(key))}</span>`;
  const small = (s: string, dir = '') => `<br><small${dir}>${escH(s)}</small>`;
  const link = input.link.trim();
  const p = parseGs1Link(link);
  const src = sourceInfo(input);
  const level = levelTwo(input, cmp);
  const rows = [row('report.link.level', `>${tag(LEVEL[level])}`)];
  if (link) {
    rows.push(row('report.link.link', ` dir="ltr" style="word-break:break-all"><code>${escH(link)}</code>`));
    rows.push(row('report.link.compared', ` dir="ltr">${tag(CMP[cmp.status])}${cmp.approvedKey && cmp.actualKey
      ? `<br><code>${escH(cmp.approvedKey)}</code> ${cmp.status === 'match' ? '=' : '≠'} <code>${escH(cmp.actualKey)}</code>` : ''}${
      cmp.status === 'cannot-compare' ? small(cmp.reason) : ''}${cmp.status === 'match' && cmp.basis === 'encoded' ? small(t('report.appr.encodedOnly')) : ''}`));
    if (p.ok && p.others.length) rows.push(row('report.link.others', ` dir="ltr"><code>${escH(p.others.map((o) => `(${o.ai})${o.value}`).join(' '))}</code>`));
  }
  if (level !== 'not-checked') {
    if (!link && cmp.actualKey) rows.push(row('report.link.number', ` dir="ltr"><code>${escH(lookupNumber(cmp.actualKey))}</code>`));
    rows.push(row('report.link.source', `><bdi>${escH(src && input.result ? src.name : '—')}</bdi>${src && input.result && !src.gs1 ? small(t('report.link.notGs1')) : ''}`));
    rows.push(row('report.link.result', `>${escH(t(input.result ? `report.link.r.${input.result}` : 'report.link.r.none'))}`));
    if (input.shown.trim()) rows.push(row('report.link.shown', ` dir="auto">${escH(input.shown.trim())}`));
    rows.push(row('report.link.by', '>'));
  }
  return `<h2>${escH(t('report.link.title'))}</h2>
<table class="appr linkcheck">
${rows.join('\n')}
</table>
${level === 'not-checked' ? '' : `<p class="meta">${escH(t(input.fetched ? 'report.link.fetched' : 'report.link.entered'))}</p>`}`;
}
