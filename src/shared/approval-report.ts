/**
 * Report section for the approved-number check, and the reviewer's sign-off.
 * The sign-off is always blank: the app compares, a person approves.
 */
import type { ApprovalResult, ApprovalStatus } from './approval';

export interface ApprovalInput { product: string; approved: string; source: string }
export type Translate = (key: string) => string;

export const escH = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

const STATUS_KEY: Record<ApprovalStatus, string> = {
  match: 'report.appr.match', mismatch: 'report.appr.mismatch', 'not-checked': 'report.appr.notChecked', 'cannot-compare': 'report.appr.cannotCompare',
};
const STATUS_CLASS: Record<ApprovalStatus, string> = { match: 'ok', mismatch: 'bad', 'not-checked': 'pending', 'cannot-compare': 'bad' };

export function approvalSectionHtml(input: ApprovalInput, result: ApprovalResult, t: Translate): string {
  const row = (key: string, cell: string) => `<tr><th>${escH(t(key))}</th>${cell}</tr>`;
  const keys = result.approvedKey !== null && result.actualKey !== null
    ? row('report.appr.compared', `<td dir="ltr"><code>${escH(result.approvedKey)}</code> ${result.status === 'match' ? '=' : '≠'} <code>${escH(result.actualKey)}</code></td>`) : '';
  const compared = result.status === 'match' || result.status === 'mismatch';
  return `<h2>${escH(t('report.appr.title'))}</h2>
<table class="appr">
${row('report.appr.product', `<td dir="auto">${escH(input.product)}</td>`)}
${row('report.appr.approved', `<td dir="ltr"><code>${escH(input.approved)}</code></td>`)}
${row('report.appr.source', `<td dir="auto">${escH(input.source)}</td>`)}
${keys}
${row('report.result', `<td><span class="${STATUS_CLASS[result.status]}">${escH(t(STATUS_KEY[result.status]))}</span>${result.status === 'cannot-compare' || (result.status === 'not-checked' && input.approved) ? `<br><small dir="ltr">${escH(result.reason)}</small>` : ''}${compared && result.basis === 'encoded' ? `<br><small>${escH(t('report.appr.encodedOnly'))}</small>` : ''}</td>`)}
</table>
<p class="meta">${escH(t('report.appr.note'))}</p>`;
}

export function signOffHtml(t: Translate): string {
  const line = (key: string) => `<tr><th>${escH(t(key))}</th><td></td></tr>`;
  return `<table class="signoff">
${line('report.appr.finalScan')}
<tr><td colspan="2">${escH(t('report.appr.decision'))}</td></tr>
${line('report.appr.reviewer')}
${line('report.appr.date')}
${line('report.appr.signature')}
</table>`;
}
