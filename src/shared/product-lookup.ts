/**
 * Product details from GS1 Saudi Arabia, fetched only when the user presses the button.
 *
 * This is the service behind the GS1 Saudi catalogue page. It is not documented, so
 * every answer is checked and anything unexpected is reported, never guessed.
 * Only the product number is sent.
 */
import { gtinCheckDigit } from './check-digits';
import { lookupNumber } from './gs1-link';

const SERVICE = 'https://traceapi.gs1.org.sa/product_by_gtin?gtin=';
const TIMEOUT_MS = 15000;
const MAX_ANSWER = 1024 * 1024;

export interface ProductDetails { gtin: string; name: string; nameAr: string; brand: string; company: string; size: string }
/** notfound = GS1 Saudi has no record; offline = no answer; changed = an answer the app cannot read. */
export type ProductAnswer = { ok: true; product: ProductDetails } | { ok: false; reason: 'notfound' | 'offline' | 'changed' };
export type FetchLike = (url: string, init: RequestInit) => Promise<Pick<Response, 'status' | 'text'>>;

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '');

export function readProduct(json: unknown, gtin14: string): ProductAnswer {
  const j = json as { status?: unknown; error?: unknown; product?: Record<string, unknown> | null } | null;
  if (j?.status === false && /not found/i.test(text(j.error))) return { ok: false, reason: 'notfound' };
  const p = j?.product;
  if (!p || text(p.barcode).padStart(14, '0') !== gtin14) return { ok: false, reason: 'changed' };
  const product: ProductDetails = {
    gtin: gtin14, name: text(p.productnameenglish), nameAr: text(p.productnamearabic), brand: text(p.BrandName), company: text(p.companyName),
    // Some records hold a unit number instead of a unit name; it is left out rather than guessed.
    size: [text(p.size), /^\p{L}+$/u.test(text(p.unit)) ? text(p.unit) : ''].filter(Boolean).join(' '),
  };
  return product.name || product.nameAr ? { ok: true, product } : { ok: false, reason: 'changed' };
}

export async function fetchProduct(gtin14: string, fetchFn: FetchLike): Promise<ProductAnswer> {
  if (!/^\d{14}$/.test(gtin14) || gtinCheckDigit(gtin14.slice(0, -1)) !== Number(gtin14.slice(-1))) return { ok: false, reason: 'notfound' };
  let body: string;
  try {
    // The service knows the number only without its filler zeros.
    const res = await fetchFn(SERVICE + lookupNumber(gtin14), { headers: { accept: 'application/json' }, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status !== 200 && res.status !== 404) return { ok: false, reason: 'offline' };
    body = await res.text();
  } catch { return { ok: false, reason: 'offline' }; }
  try { return body.length > MAX_ANSWER ? { ok: false, reason: 'changed' } : readProduct(JSON.parse(body), gtin14); } catch { return { ok: false, reason: 'changed' }; }
}
