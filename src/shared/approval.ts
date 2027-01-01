/**
 * Approved-number check: compares the number in a barcode with the number in
 * the approved product record for that exact variant.
 *
 * A clean decode and a valid check digit do not show that the number belongs
 * to the product, so this result is kept separate from verification. The app
 * cannot know whether the approved number itself is right or independent.
 *
 * No Node modules here: the renderer imports this file.
 */
import type { SymbologyId } from './types';
import type { BatchRecord } from './batch/types';
import { parseGs1Ais } from './gs1-ais';
import { gtinCheckDigit, upceToUpca } from './check-digits';

export type ApprovalStatus = 'match' | 'mismatch' | 'not-checked' | 'cannot-compare';
/** 'decoded-ok' = the decode equals the encoded data (compareDecoded ok). */
export type DecodeState = 'decoded-ok' | 'decode-failed' | 'no-decode';

export interface ApprovalResult {
  status: ApprovalStatus;
  /** 'encoded' when nothing was decoded. */
  basis: 'decoded' | 'encoded';
  /** 14-digit GTIN, or the exact text. */
  approvedKey: string | null;
  actualKey: string | null;
  reason: string;
}

/** Types whose GTIN is read from the AI (01) element. */
const GS1_TYPES: ReadonlySet<SymbologyId> = new Set<SymbologyId>([
  'ean14', 'databaromni', 'databarstacked', 'databarlimited', 'databarexpanded', 'gs1-128', 'gs1datamatrix',
]);
const GTIN_TYPES: ReadonlySet<SymbologyId> = new Set<SymbologyId>([
  'ean13', 'ean8', 'upca', 'upce', 'isbn', 'issn', 'itf14', ...GS1_TYPES,
]);
const TEXT_TYPES: ReadonlySet<SymbologyId> = new Set<SymbologyId>(['code128', 'qrcode', 'datamatrix', 'pdf417', 'aztec']);

export function isApprovalTextType(symbology: SymbologyId): boolean { return TEXT_TYPES.has(symbology); }
export function supportsApproval(symbology: SymbologyId): boolean { return GTIN_TYPES.has(symbology) || TEXT_TYPES.has(symbology); }

/** Approved GTIN at 14 digits, or the reason it cannot be used (never repaired). */
export function approvedGtin14(symbology: SymbologyId, approved: string): { key: string } | { error: string } {
  const a = approved.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(a)) {
    return { error: /^\d+(\.\d+)?[eE]\+?\d+$/.test(a)
      ? `The approved number was shortened by Excel (${a}). Format the column as Text and enter the full number.`
      : 'The approved number must contain digits only.' };
  }
  if (a.length === 11) return { error: 'The approved number has 11 digits. Excel may have removed a leading zero; format the column as Text and enter the full number.' };
  if (![8, 12, 13, 14].includes(a.length)) return { error: `The approved number has ${a.length} digits; a GTIN has 8, 12, 13 or 14.` };
  if (a.length === 8) {
    if (symbology === 'upce') {
      const upca = upceToUpca(a[0], a.slice(1, 7));
      return upca && upca[11] === a[7] ? { key: upca.padStart(14, '0') } : { error: 'The approved number is not a valid UPC-E number (check digit).' };
    }
    if (symbology !== 'ean8') return { error: 'An 8-digit approved number can be an EAN-8 or a UPC-E. Enter the full 12, 13 or 14 digits.' };
  }
  if (gtinCheckDigit(a.slice(0, -1)) !== Number(a.slice(-1))) return { error: 'The approved number has a wrong check digit. Check it against the product record.' };
  return { key: a.padStart(14, '0') };
}

/** GTIN in the barcode at 14 digits; null when it holds none. */
export function encodedGtin14(symbology: SymbologyId, encodedData: string): string | null {
  if (GS1_TYPES.has(symbology)) {
    const p = parseGs1Ais(encodedData);
    return p.ok ? p.elements.find((e) => e.ai === '01')?.value ?? null : null;
  }
  if (symbology === 'upce') return upceToUpca(encodedData[0], encodedData.slice(1, 7))?.padStart(14, '0') ?? null;
  return /^\d+$/.test(encodedData) ? encodedData.padStart(14, '0') : null;
}

export function compareApproved(symbology: SymbologyId, encodedData: string, decode: DecodeState, approved: string | undefined): ApprovalResult {
  const basis = decode === 'decoded-ok' ? 'decoded' : 'encoded';
  const res = (status: ApprovalStatus, reason: string, approvedKey: string | null = null, actualKey: string | null = null): ApprovalResult =>
    ({ status, basis, approvedKey, actualKey, reason });
  const typed = (approved ?? '').trim();
  if (!typed) return res('not-checked', 'No approved number was given.');
  if (!supportsApproval(symbology)) return res('not-checked', 'The approved number was not compared: not supported for this barcode type.');
  if (decode === 'decode-failed') return res('cannot-compare', 'The barcode did not decode correctly, so the approved number was not compared.');

  let want = typed;
  let have: string | null = encodedData;
  if (GTIN_TYPES.has(symbology)) {
    have = encodedGtin14(symbology, encodedData);
    if (!have) return res('cannot-compare', 'The barcode holds no GTIN (AI 01) to compare with the approved number.');
    const a = approvedGtin14(symbology, typed);
    if ('error' in a) return res('cannot-compare', a.error, null, have);
    want = a.key;
  }
  return want === have
    ? res('match', 'The barcode number matches the approved number.', want, have)
    : res('mismatch', `The barcode number does not match the approved number (barcode ${have}, approved ${want}).`, want, have);
}

/** Why a batch row must not be exported, or null. Call only with valid barcode data. */
export function approvalProblem(rec: BatchRecord, encodedData: string): string | null {
  const r = compareApproved(rec.symbology, encodedData, 'no-decode', rec.approved);
  return r.status === 'mismatch' || r.status === 'cannot-compare' ? r.reason : null;
}
