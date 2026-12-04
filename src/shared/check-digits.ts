/**
 * Check digit computation and validation.
 */

/** GS1 / EAN / UPC modulo-10 check digit (3-1-3 weighting, standard algorithm). */
export function gs1Mod10CheckDigit(digits: string): number {
  // Weight the rightmost input digit by 3, then alternate 1, 3, ... moving left.
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = parseInt(digits[i], 10);
    if (Number.isNaN(d)) throw new Error(`Non-digit "${digits[i]}" in numeric string`);
    sum += d * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10;
}

/** ITF-14 check digit is the GS1 mod-10 over the first 13 digits. */
export function itf14CheckDigit(digits13: string): number {
  return gs1Mod10CheckDigit(digits13);
}

/** Code 39 modulo-43 check character (standard charset). */
export const CODE39_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';

export function code39Mod43CheckChar(data: string): string {
  let sum = 0;
  for (const ch of data) {
    const idx = CODE39_CHARSET.indexOf(ch);
    if (idx < 0) throw new Error(`Character "${ch}" is not in the Code 39 character set`);
    sum += idx;
  }
  return CODE39_CHARSET[sum % 43];
}

/** SSCC / GTIN mod-10 is the same algorithm; alias for readability. */
export const gtinCheckDigit = gs1Mod10CheckDigit;

/**
 * ISBN-10 check character (mod 11, weights 10..2, 'X' for 10).
 * Input: the first 9 or 10 characters (digits, last may be X).
 */
export function isbn10CheckChar(input: string): string {
  let sum = 0;
  let weight = 10;
  for (const ch of input) {
    if (ch === 'X' || ch === 'x') { sum += 10 * weight; }
    else {
      const d = parseInt(ch, 10);
      if (Number.isNaN(d)) throw new Error(`Non-digit "${ch}" in ISBN-10`);
      sum += d * weight;
    }
    weight--;
  }
  const check = (11 - (sum % 11)) % 11;
  return check === 10 ? 'X' : String(check);
}

/**
 * ISSN check character (mod 11, weights 8..2, 'X' for 10) over the first
 * 7 digits of the ISSN.
 */
export function issnCheckChar(digits7: string): string {
  let sum = 0;
  let weight = 8;
  for (const ch of digits7) {
    const d = parseInt(ch, 10);
    if (Number.isNaN(d)) throw new Error(`Non-digit "${ch}" in ISSN`);
    sum += d * weight;
    weight--;
  }
  const check = (11 - (sum % 11)) % 11;
  return check === 10 ? 'X' : String(check);
}

/**
 * Code 11 check character(s). Dashes are ignored and do not consume weight
 * positions. C uses weights 1..10 cycling right-to-left; K (used when the
 * data including C is 11+ digits) uses weights 1..9.
 */
export function code11CheckC(data: string): string {
  const digits = [...data].filter((c) => c !== '-');
  let sum = 0;
  let weight = 1;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += parseInt(digits[i], 10) * weight;
    weight = weight === 10 ? 1 : weight + 1;
  }
  const v = sum % 11;
  return v === 10 ? '-' : String(v);
}

export function code11CheckK(data: string): string {
  const digits = [...data].filter((c) => c !== '-');
  let sum = 0;
  let weight = 1;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += parseInt(digits[i], 10) * weight;
    weight = weight === 9 ? 1 : weight + 1;
  }
  const v = sum % 11;
  return v === 10 ? '-' : String(v);
}

/** MSI (Plessey) mod-10 check digit: Luhn-style double-add-double from the right. */
export function msiMod10CheckDigit(digits: string): number {
  let sum = 0;
  let double = true; // rightmost digit is doubled
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = parseInt(digits[i], 10);
    if (Number.isNaN(d)) throw new Error(`Non-digit "${digits[i]}" in MSI data`);
    if (double) {
      const dd = d * 2;
      sum += Math.floor(dd / 10) + (dd % 10);
    } else {
      sum += d;
    }
    double = !double;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Deutsche Post check digit (Identcode / Leitcode): mod 10 with alternating
 * weights 4 and 9 applied right-to-left starting with 4.
 */
export function dpdCheckDigit(digits: string): number {
  let sum = 0;
  let weight = 4;
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = parseInt(digits[i], 10);
    if (Number.isNaN(d)) throw new Error(`Non-digit "${digits[i]}" in Deutsche Post number`);
    sum += d * weight;
    weight = weight === 4 ? 9 : 4;
  }
  return (10 - (sum % 10)) % 10;
}

/** POSTNET / PLANET check digit: sum of digits, (10 - sum mod 10) mod 10. */
export function postalMod10CheckDigit(digits: string): number {
  let sum = 0;
  for (const ch of digits) {
    const d = parseInt(ch, 10);
    if (Number.isNaN(d)) throw new Error(`Non-digit "${ch}" in postal data`);
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * UPC-E <-> UPC-A conversion.
 *
 * UPC-E encodes a compressed UPC-A. The last of the six UPC-E digits selects
 * the expansion case (GS1 US / UPC-E compression table):
 *
 *   L in {0,1,2}: UPC-A body = a b L 0 0 0 0 c d e   (mfr ends 000/100/200, item starts 00)
 *   L = 3       : UPC-A body = a b c 0 0 0 0 0 d e   (mfr ends 00, item starts 000)
 *   L = 4       : UPC-A body = a b c d 0 0 0 0 0 e   (mfr ends 0, item starts 0000)
 *   L in {5..9} : UPC-A body = a b c d e 0 0 0 0 L   (mfr free, item 00005..00009)
 *
 * where "a b c d e L" are the six UPC-E digits and UPC-A = NS + body(10) + check.
 */

/** Expand six UPC-E digits to the 11-digit UPC-A body (NS + 10), or null if invalid. */
export function upceSixToUpcaBody(six: string): string | null {
  if (!/^\d{6}$/.test(six)) return null;
  const [a, b, c, d, e, L] = six.split('');
  let body10: string;
  switch (L) {
    case '0':
    case '1':
    case '2':
      body10 = `${a}${b}${L}0000${c}${d}${e}`;
      break;
    case '3':
      body10 = `${a}${b}${c}00000${d}${e}`;
      break;
    case '4':
      body10 = `${a}${b}${c}${d}00000${e}`;
      break;
    default: // 5..9
      body10 = `${a}${b}${c}${d}${e}0000${L}`;
      break;
  }
  if (!/^\d{10}$/.test(body10)) return null;
  return body10;
}

/** Compute the 12-digit UPC-A (NS + body + check) from NS and the six UPC-E digits. */
export function upceToUpca(ns: string, six: string): string | null {
  if (!/^[01]$/.test(ns)) return null;
  const body10 = upceSixToUpcaBody(six);
  if (!body10) return null;
  const upca11 = ns + body10;
  return upca11 + String(gtinCheckDigit(upca11));
}

/**
 * Compress a 12-digit UPC-A to the 8-digit UPC-E form (NS + 6 + check) using
 * the canonical GS1 priority: case 1 (L in 0-2), then 3, then 4, then 5-9.
 * Returns null when the UPC-A cannot be compressed.
 */
export function upcaToUpce(upca: string): string | null {
  if (!/^\d{12}$/.test(upca)) return null;
  const ns = upca[0];
  const mfr = upca.slice(1, 6);   // digits 2-6
  const item = upca.slice(6, 11); // digits 7-11
  const check = upca[11];

  const candidates: string[] = [];
  // Case 1: L in {0,1,2}: mfr = m1 m2 L 0 0, item = 0 0 c d e
  if (['0', '1', '2'].includes(mfr[2]) && mfr[3] === '0' && mfr[4] === '0' && item[0] === '0' && item[1] === '0') {
    candidates.push(`${mfr[0]}${mfr[1]}${item[2]}${item[3]}${item[4]}${mfr[2]}`);
  }
  // Case 2: L = 3: mfr = m1 m2 m3 0 0, item = 0 0 0 d e
  if (mfr[3] === '0' && mfr[4] === '0' && item[0] === '0' && item[1] === '0' && item[2] === '0') {
    candidates.push(`${mfr[0]}${mfr[1]}${mfr[2]}${item[3]}${item[4]}3`);
  }
  // Case 3: L = 4: mfr = m1 m2 m3 m4 0, item = 0 0 0 0 e
  if (mfr[4] === '0' && item[0] === '0' && item[1] === '0' && item[2] === '0' && item[3] === '0') {
    candidates.push(`${mfr[0]}${mfr[1]}${mfr[2]}${mfr[3]}${item[4]}4`);
  }
  // Case 4: L in {5..9}: mfr free, item = 0 0 0 0 L
  if (item[0] === '0' && item[1] === '0' && item[2] === '0' && item[3] === '0' && ['5', '6', '7', '8', '9'].includes(item[4])) {
    candidates.push(`${mfr}${item[4]}`);
  }

  // Keep the first candidate whose expansion reproduces the input UPC-A.
  for (const six of candidates) {
    const expanded = upceToUpca(ns, six);
    if (expanded === upca) return ns + six + check;
  }
  return null;
}
