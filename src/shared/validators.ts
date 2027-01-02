/**
 * Input validation for every supported symbology, with plain-language errors.
 * Rule: never silently change, truncate, or reinterpret user data. The only
 * automatic addition is a check digit, and only when the user omitted it
 * (unless strict "validate check digit" mode is on).
 */
import type { SymbologyId, BarcodeOptions, ValidationResult, ValidationIssue } from './types';
import {
  gs1Mod10CheckDigit, itf14CheckDigit, code39Mod43CheckChar, CODE39_CHARSET, upceToUpca, upceSixToUpcaBody, upcaToUpce,
  isbn10CheckChar, issnCheckChar, code11CheckC, code11CheckK, msiMod10CheckDigit, dpdCheckDigit,
} from './check-digits';
import { parseGs1Ais } from './gs1-ais';

/** Code 93 character set (same order as the check-value table). */
const CODE93_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';

const ok = (encodedData: string, extra: Partial<ValidationResult> = {}): ValidationResult =>
  ({ ok: true, errors: [], warnings: [], encodedData, ...extra });
const err = (...messages: string[]): ValidationResult => ({
  ok: false,
  errors: messages.map((m, i) => ({ code: `E${i}`, message: m }) as ValidationIssue),
  warnings: [],
  encodedData: '',
});

/** Validate input for a symbology. Returns errors, warnings and the canonical encoded data. */
/** Symbologies that accept an EAN-2 / EAN-5 add-on (GS1 GenSpecs §5.2.2.6). */
export const ADDON_TYPES: SymbologyId[] = ['ean13', 'isbn', 'issn', 'upca', 'upce'];

/**
 * v1.2 entry point: core validation + EAN/UPC add-on handling + GS1 prefix
 * classification. Add-on digits come from the "data:addon" syntax (same as the
 * reference web generator) or from options.addon; the syntax wins.
 */
export function validate(symbology: SymbologyId, rawInput: string, options: BarcodeOptions): ValidationResult {
  let input = rawInput.trim();
  let addon = (options.addon ?? '').trim();
  if (ADDON_TYPES.includes(symbology)) {
    const m = /^(.*?)[:\s]+(\d{1,6})$/.exec(input);
    if (m && /\d$/.test(m[1])) { input = m[1].trim(); addon = m[2]; }
  } else {
    addon = '';
  }
  const res = validateCore(symbology, input, options);
  if (addon) {
    if (!/^\d+$/.test(addon) || (addon.length !== 2 && addon.length !== 5)) {
      res.ok = false;
      res.errors.push({ code: 'ADDON', message: `The add-on must be exactly 2 digits (EAN-2) or 5 digits (EAN-5). You entered "${addon}".` });
    } else {
      res.addon = addon;
    }
  }
  if (res.ok && ['ean13', 'isbn', 'issn', 'upca', 'ean8'].includes(symbology)) {
    const info = classifyGs1Prefix(symbology === 'upca' ? '0' + res.encodedData : res.encodedData, symbology === 'ean8');
    if (info) {
      res.prefixInfo = info;
      if (info.kind === 'warning') res.warnings.push({ code: 'PREFIX', message: info.label });
    }
    if (addon && symbology === 'ean13' && !/^97[789]/.test(res.encodedData)) {
      res.warnings.push({ code: 'ADDON_USE', message: 'Add-ons are normally used only on publications (ISSN 977 / ISBN 978–979). Check that your retailers expect an add-on on this item.' });
    }
  }
  return res;
}

/**
 * GS1 prefix classification (gs1.org/prefixes). A prefix identifies the GS1
 * office that issued the number — never the country of origin.
 */
export function classifyGs1Prefix(gtin: string, isGtin8 = false): { prefix: string; label: string; kind: 'info' | 'warning' } | undefined {
  if (!/^\d{8,13}$/.test(gtin)) return undefined;
  if (isGtin8) {
    const p1 = gtin[0];
    if (p1 === '0' || p1 === '2') return { prefix: p1, label: `EAN-8 prefix ${p1}: Restricted Circulation Number (RCN-8) — for internal use within a company, not globally unique.`, kind: 'warning' };
    return { prefix: gtin.slice(0, 3), label: `EAN-8 GS1 prefix ${gtin.slice(0, 3)} — issued by a GS1 Member Organisation (not the country of origin).`, kind: 'info' };
  }
  const p3 = parseInt(gtin.slice(0, 3), 10);
  const p2 = gtin.slice(0, 2);
  const pre = gtin.slice(0, 3);
  if (p3 <= 19 || (p3 >= 30 && p3 <= 39) || (p3 >= 60 && p3 <= 139)) return { prefix: pre, label: `Prefix ${pre}: GS1 US — UPC-A compatible (a leading 0 means this is a UPC-A number).`, kind: 'info' };
  if (p3 >= 20 && p3 <= 29) return { prefix: pre, label: `Prefix ${pre}: Restricted Circulation Number for use within a geographic region (format defined by the local GS1 office) — not globally unique; do not use on goods sold through open retail.`, kind: 'warning' };
  if (p3 >= 40 && p3 <= 49) return { prefix: pre, label: `Prefix ${pre}: Restricted Circulation Number for use within a company only — not globally unique.`, kind: 'warning' };
  if (p3 >= 50 && p3 <= 59) return { prefix: pre, label: `Prefix ${pre}: reserved by GS1 US for future use.`, kind: 'warning' };
  if (p3 >= 140 && p3 <= 199) return { prefix: pre, label: `Prefix ${pre}: reserved by the GS1 Global Office (unassigned). Check the number with your GS1 office.`, kind: 'warning' };
  if (p3 >= 200 && p3 <= 299) return { prefix: pre, label: `Prefix ${pre}: Restricted Circulation Number (regional, e.g. variable-measure or in-store items; format defined by the local GS1 office) — not globally unique.`, kind: 'warning' };
  if (pre === '628') return { prefix: pre, label: 'Prefix 628: GS1 Saudi Arabia — identifies the issuing GS1 office, not the country of origin.', kind: 'info' };
  if (pre === '950') return { prefix: pre, label: 'Prefix 950: GS1 Global Office.', kind: 'info' };
  if (pre === '951') return { prefix: pre, label: 'Prefix 951: GS1 Global Office (General Manager Numbers for EPC) — not a trade item GTIN.', kind: 'warning' };
  if (pre === '952') return { prefix: pre, label: 'Prefix 952: reserved for demonstrations and examples — never use on real products.', kind: 'warning' };
  if (p3 >= 960 && p3 <= 969) return { prefix: pre, label: `Prefix ${pre}: GS1 Global Office GTIN-8 range — unusual on an EAN-13.`, kind: 'warning' };
  if (pre === '977') return { prefix: pre, label: 'Prefix 977: serial publications (ISSN). Consider the ISSN type and an EAN-2 issue add-on.', kind: 'info' };
  if (pre === '978' || pre === '979') return { prefix: pre, label: `Prefix ${pre}: books (Bookland / ISBN). Consider the ISBN type and an EAN-5 price add-on.`, kind: 'info' };
  if (pre === '980') return { prefix: pre, label: 'Prefix 980: refund receipts — not a trade item.', kind: 'warning' };
  if (p3 >= 981 && p3 <= 983) return { prefix: pre, label: `Prefix ${pre}: GS1 coupon identification for common currency areas — not a trade item.`, kind: 'warning' };
  if (p2 === '99') return { prefix: p2, label: 'Prefix 99: GS1 coupon identification — not a trade item.', kind: 'warning' };
  if (p3 >= 984 && p3 <= 989) return { prefix: pre, label: `Prefix ${pre}: not in the current GS1 prefix list (reserved). Check the number with your GS1 office.`, kind: 'warning' };
  return { prefix: pre, label: `GS1 prefix ${pre} — issued by a GS1 Member Organisation (identifies the issuing office, not the country of origin).`, kind: 'info' };
}

function validateCore(symbology: SymbologyId, rawInput: string, options: BarcodeOptions): ValidationResult {
  const input = rawInput.trim();
  if (input.length === 0) {
    return err('Enter the data to encode. The preview updates as soon as you type valid data.');
  }

  switch (symbology) {
    case 'ean13': return validateEan13(input, options);
    case 'ean8': return validateEan8(input, options);
    case 'upca': return validateUpca(input, options);
    case 'upce': return validateUpce(input, options);
    case 'isbn': return validateIsbn(input, options);
    case 'issn': return validateIssn(input, options);
    case 'code128': return validateCode128(input);
    case 'gs1-128': return validateGs1Symbology(input, 'GS1-128');
    case 'code39': return validateCode39(input, options);
    case 'itf14': return validateItf14(input, options);
    case 'ean14': return validateGtinAi(input, options, '(01)', 'EAN-14 (GTIN-14)');
    case 'sscc18': return validateGtinAi(input, options, '(00)', 'SSCC-18');
    case 'databaromni': return validateGtinAi(input, options, '(01)', 'GS1 DataBar Omnidirectional');
    case 'databarstacked': return validateGtinAi(input, options, '(01)', 'GS1 DataBar Stacked');
    case 'databarlimited': return validateGtinAi(input, options, '(01)', 'GS1 DataBar Limited', true);
    case 'databarexpanded': return validateGs1Symbology(input, 'GS1 DataBar Expanded');
    case 'qrcode': return validateQrCode(input);
    case 'datamatrix': return validateDataMatrix(input);
    case 'gs1datamatrix': return validateGs1Symbology(input, 'GS1 DataMatrix');
    case 'pdf417': return validatePdf417(input);
    case 'aztec': return validateAztec(input);
    case 'code93': return validateCode93(input);
    case 'code11': return validateCode11(input, options);
    case 'codabar': return validateCodabar(input, false);
    case 'codabarr': return validateCodabar(input, true);
    case 'inter2of5': return validate2of5(input, options, 'inter2of5', 'Interleaved 2 of 5', true);
    case 'code25': return validate2of5(input, options, 'code25', 'Standard 2 of 5', false);
    case 'matrix2of5': return validate2of5(input, options, 'matrix2of5', 'Matrix 2 of 5', false);
    case 'msi': return validateMsi(input, options);
    case 'code16k': return validateCode16k(input);
    case 'code32': return validateCode32(input);
    case 'identcode': return validateDpd(input, 'identcode', 'Identcode', 11);
    case 'leitcode': return validateDpd(input, 'leitcode', 'Leitcode', 13);
    case 'pharmacode': return validatePharmacode(input, 'pharmacode', 3, 131070);
    case 'pharmacode2': return validatePharmacode(input, 'pharmacode2', 4, 665360);
    case 'postnet': return validatePostnet(input, 'postnet', 'POSTNET', [5, 9, 11]);
    case 'planet': return validatePostnet(input, 'planet', 'PLANET', [11, 13]);
    case 'royalmail': return validateRoyalmail(input);
  }
}

function digitsOnly(s: string): boolean {
  return /^\d+$/.test(s);
}

function validateEan13(input: string, options: BarcodeOptions): ValidationResult {
  if (!digitsOnly(input)) {
    return err('EAN-13 accepts digits only. Remove spaces, letters and punctuation.');
  }
  if (input.length === 12) {
    if (options.validateCheckDigit) {
      return err('EAN-13 needs 13 digits when "Validate my check digit" is on. Enter the complete number exactly as it should be encoded.');
    }
    const check = gs1Mod10CheckDigit(input);
    return ok(input + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically.`,
    });
  }
  if (input.length === 13) {
    const expected = String(gs1Mod10CheckDigit(input.slice(0, 12)));
    if (input[12] !== expected) {
      if (options.validateCheckDigit) {
        return err(`The check digit you entered (${input[12]}) does not match the computed value (${expected}). Check the last digit or re-type the number.`);
      }
      return err(`This 13-digit number is not valid: the check digit should be ${expected}, not ${input[12]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    return ok(input, { checkDigitNote: 'Check digit verified.' });
  }
  return err(`EAN-13 uses 13 digits. You entered ${input.length}. Enter 12 digits and let rsL Barcode Studio add the check digit, or all 13 digits.`);
}

function validateEan8(input: string, options: BarcodeOptions): ValidationResult {
  if (!digitsOnly(input)) {
    return err('EAN-8 accepts digits only. Remove spaces, letters and punctuation.');
  }
  if (input.length === 7) {
    if (options.validateCheckDigit) {
      return err('EAN-8 needs 8 digits when "Validate my check digit" is on. Enter the complete number.');
    }
    const check = gs1Mod10CheckDigit(input);
    return ok(input + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically.`,
    });
  }
  if (input.length === 8) {
    const expected = String(gs1Mod10CheckDigit(input.slice(0, 7)));
    if (input[7] !== expected) {
      if (options.validateCheckDigit) {
        return err(`The check digit you entered (${input[7]}) does not match the computed value (${expected}).`);
      }
      return err(`This 8-digit number is not valid: the check digit should be ${expected}, not ${input[7]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    return ok(input, { checkDigitNote: 'Check digit verified.' });
  }
  return err(`EAN-8 uses 8 digits. You entered ${input.length}. Enter 7 digits and let rsL Barcode Studio add the check digit, or all 8 digits.`);
}

function validateUpca(input: string, options: BarcodeOptions): ValidationResult {
  if (!digitsOnly(input)) {
    return err('UPC-A accepts digits only. Remove spaces, letters and punctuation.');
  }
  if (input.length === 11) {
    if (options.validateCheckDigit) {
      return err('UPC-A needs 12 digits when "Validate my check digit" is on. Enter the complete number.');
    }
    const check = gs1Mod10CheckDigit(input);
    return ok(input + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically.`,
    });
  }
  if (input.length === 12) {
    const expected = String(gs1Mod10CheckDigit(input.slice(0, 11)));
    if (input[11] !== expected) {
      if (options.validateCheckDigit) {
        return err(`The check digit you entered (${input[11]}) does not match the computed value (${expected}).`);
      }
      return err(`This 12-digit number is not valid: the check digit should be ${expected}, not ${input[11]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    return ok(input, { checkDigitNote: 'Check digit verified.' });
  }
  return err(`UPC-A uses 12 digits. You entered ${input.length}. Enter 11 digits and let rsL Barcode Studio add the check digit, or all 12 digits.`);
}

function validateUpce(input: string, options: BarcodeOptions): ValidationResult {
  if (!digitsOnly(input)) {
    return err('UPC-E accepts digits only. Remove spaces, letters and punctuation.');
  }
  // 6 digits: NS assumed 0. 7 digits: NS + 6. 8 digits: NS + 6 + check.
  if (input.length === 6 || input.length === 7 || input.length === 8) {
    const ns = input.length === 6 ? '0' : input[0];
    const six = input.length === 6 ? input : input.slice(1, 7);
    if (!/^[01]$/.test(ns)) {
      return err(`UPC-E number system must be 0 or 1 — you started with "${ns}".`);
    }
    if (!upceSixToUpcaBody(six)) {
      return err('These six digits do not form a valid UPC-E compression. Check the digits, or enter the full UPC-A number instead and switch to UPC-A.');
    }
    let encoded: string;
    let note = '';
    if (input.length === 8) {
      const expanded = upceToUpca(ns, six);
      if (!expanded || expanded[11] !== input[7]) {
        const expected = expanded ? expanded[11] : '?';
        if (options.validateCheckDigit) {
          return err(`The check digit you entered (${input[7]}) does not match the UPC-E value (${expected}).`);
        }
        return err(`This UPC-E is not valid: the check digit should be ${expected}, not ${input[7]}. Correct it, or delete it and rsL Barcode Studio will add the right one.`);
      }
      encoded = input;
      note = 'Check digit verified.';
    } else {
      const expanded = upceToUpca(ns, six);
      if (!expanded) return err('These digits do not form a valid UPC-E compression.');
      encoded = ns + six + expanded[11];
      if (input.length === 6) note = 'Number system 0 assumed; check digit added automatically.';
      else note = 'Check digit added automatically.';
    }
    const expanded = upceToUpca(ns, six)!;
    return ok(encoded, {
      checkDigitNote: note,
      warnings: [{
        code: 'UPCE_EXPANSION',
        message: `UPC-E encodes the same number as UPC-A ${expanded}. Scanners report the expanded UPC-A form.`,
      }],
    });
  }
  return err(`UPC-E uses 6, 7 or 8 digits (six digits, optionally with the leading number system 0/1 and the check digit). You entered ${input.length}.`);
}

const CODE39_ALLOWED = /^[0-9A-Z\-. $/+%]+$/;

function validateCode39(input: string, options: BarcodeOptions): ValidationResult {
  const upper = input.toUpperCase();
  if (upper !== input) {
    return err('Code 39 is uppercase only. Convert the text to capital letters.');
  }
  if (!CODE39_ALLOWED.test(input)) {
    const bad = [...input].filter((ch) => !CODE39_CHARSET.includes(ch)).join(' ');
    return err(`Code 39 supports A–Z, 0–9, space and - . $ / + %. Not supported: ${bad}.`);
  }
  let encoded = input;
  const warnings: ValidationIssue[] = [];
  if (options.code39Check) {
    const check = code39Mod43CheckChar(input);
    if (input.length > 1 && input[input.length - 1] === check && input.length >= 2) {
      const without = input.slice(0, -1);
      if (code39Mod43CheckChar(without) === check) {
        // User already supplied a valid check character — keep it as-is.
        return ok(input, { checkDigitNote: 'MOD 43 check character verified.' , warnings });
      }
    }
    encoded = input + check;
    warnings.push({ code: 'CODE39_CHECK_ADDED', message: `MOD 43 check character "${check}" will be added. Turn on strict mode to validate your own instead.` });
    if (options.validateCheckDigit) {
      return err('Strict check-digit mode is on, but the data does not already end with the correct MOD 43 check character. Include the check character yourself, or turn strict mode off to let rsL Barcode Studio add it.');
    }
  }
  return ok(encoded, { warnings, checkDigitNote: options.code39Check ? `MOD 43 check character "${encoded[encoded.length - 1]}" will be added.` : undefined });
}

function validateItf14(input: string, options: BarcodeOptions): ValidationResult {
  if (!digitsOnly(input)) {
    return err('ITF-14 accepts digits only. Remove spaces, letters and punctuation.');
  }
  if (input.length === 13) {
    if (options.validateCheckDigit) {
      return err('ITF-14 needs 14 digits when "Validate my check digit" is on. Enter the complete GTIN.');
    }
    const check = itf14CheckDigit(input);
    return ok(input + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically.`,
    });
  }
  if (input.length === 14) {
    const expected = String(itf14CheckDigit(input.slice(0, 13)));
    if (input[13] !== expected) {
      if (options.validateCheckDigit) {
        return err(`The check digit you entered (${input[13]}) does not match the computed value (${expected}).`);
      }
      return err(`This 14-digit GTIN is not valid: the check digit should be ${expected}, not ${input[13]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    return ok(input, { checkDigitNote: 'Check digit verified.' });
  }
  return err(`ITF-14 uses 14 digits (the carton-level GTIN). You entered ${input.length}. Enter 13 digits and let rsL Barcode Studio add the check digit, or all 14 digits.`);
}

function validateCode128(input: string): ValidationResult {
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(input)) {
    return err('Code 128 supports printable characters. Control characters (except as GS1 separators in GS1-128) are not allowed here.');
  }
  if (!/^[\x20-\x7e]+$/.test(input)) {
    return err('Code 128 supports the printable ASCII set (letters, digits, punctuation and space). Non-Latin characters cannot be encoded — consider a 2D symbology such as QR Code.');
  }
  return ok(input, { checkDigitNote: 'Mandatory modulo-103 check character is added internally (not shown in the text).' });
}

/** Shared validator for GS1-128, GS1 DataMatrix and GS1 DataBar Expanded. */
function validateGs1Symbology(input: string, label: string): ValidationResult {
  const parsed = parseGs1Ais(input);
  if (!parsed.ok) {
    return err(...parsed.errors);
  }
  const gs1Note = label === 'GS1-128'
    ? 'FNC1 is placed after the symbology identifier; variable-length fields are separated with FNC1 (group separator).'
    : 'FNC1 is placed in the first data position (required for GS1 DataMatrix).';
  return ok(parsed.raw, {
    gs1Elements: parsed.elements.map((e) => ({ ai: e.ai, value: e.value, title: e.title, fixedLength: e.fixed })),
    checkDigitNote: gs1Note,
    warnings: [{
      code: 'GS1_SEPARATORS',
      message: label === 'GS1-128'
        ? `Variable-length fields are separated with an explicit FNC1 character (${parsed.elements.filter((e) => e.needsSeparator).length} separator${parsed.elements.filter((e) => e.needsSeparator).length === 1 ? '' : 's'} in this data). Fixed-length fields do not need one.`
        : 'FNC1 in the first position marks this as GS1 data; variable-length fields use FNC1 separators.',
    }],
  });
}

function validateQrCode(input: string): ValidationResult {
  if ([...input].length > 4296) {
    return err('This text is too long for a single QR Code at the highest capacity (about 4,296 characters at low error correction). Shorten the text.');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input)) {
    return err('The text contains control characters that QR readers usually cannot display. Remove them.');
  }
  return ok(input, { checkDigitNote: 'QR error correction is added internally (Reed-Solomon).' });
}

function validateDataMatrix(input: string): ValidationResult {
  if ([...input].length > 3116) {
    return err('This text is too long for a single Data Matrix symbol (about 3,116 characters). Shorten the text.');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input)) {
    return err('The text contains control characters. Remove them for reliable scanning.');
  }
  return ok(input, { checkDigitNote: 'ECC 200 error correction is added internally (Reed-Solomon).' });
}

function validatePdf417(input: string): ValidationResult {
  if ([...input].length > 2710) {
    return err('This text is too long for a single PDF417 symbol at high error correction (about 2,710 characters). Shorten the text or lower the error-correction level.');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input)) {
    return err('The text contains control characters. PDF417 can encode them, but most scanners will not display them — remove them unless you need binary data.');
  }
  return ok(input, { checkDigitNote: 'PDF417 error correction is added internally (Reed-Solomon).' });
}

function validateAztec(input: string): ValidationResult {
  if ([...input].length > 3800) {
    return err('This text is too long for a single Aztec symbol (about 3,800 characters at low error correction). Shorten the text.');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input)) {
    return err('The text contains control characters that Aztec readers usually cannot display. Remove them.');
  }
  return ok(input, { checkDigitNote: 'Aztec error correction is added internally (Reed-Solomon). No quiet zone is required for Aztec.' });
}

function validateCode93(input: string): ValidationResult {
  if (!/^[\x20-\x7e]+$/.test(input)) {
    return err('Code 93 supports the printable ASCII set (letters, digits, punctuation and space). Lowercase letters are encoded via shift characters.');
  }
  if (input.length > 250) {
    return err('This data is too long for a single Code 93 symbol (about 250 characters). Shorten it.');
  }
  // Mandatory C and K check characters (mod 47, weights 1–20 and 1–15).
  const value = (ch: string): number => {
    const idx = CODE93_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`Character "${ch}" is not in the Code 93 character set`);
    return idx;
  };
  let cTotal = 0;
  let weight = 1;
  for (let i = input.length - 1; i >= 0; i--) {
    cTotal += weight * value(input[i]);
    if (++weight > 20) weight = 1;
  }
  const c = CODE93_ALPHABET[cTotal % 47];
  let kTotal = 0;
  weight = 1;
  for (let i = input.length; i >= 0; i--) {
    const ch = i === input.length ? c : input[i];
    kTotal += weight * value(ch);
    if (++weight > 15) weight = 1;
  }
  const k = CODE93_ALPHABET[kTotal % 47];
  return ok(input + c + k, {
    addedCheckDigit: c + k,
    checkDigitNote: `Mandatory check characters "${c}${k}" (C and K) were added automatically.`,
  });
}

function validateCode11(input: string, options: BarcodeOptions): ValidationResult {
  if (!/^[0-9-]+$/.test(input)) {
    return err('Code 11 accepts digits and dashes only. Remove other characters.');
  }
  const dashCount = [...input].filter((c) => c === '-').length;
  if (dashCount > 1) {
    return err('Code 11 data normally contains at most one dash. Remove the extra dashes.');
  }
  let encoded = input;
  if (options.optionalCheckDigit) {
    // If the data already ends with a valid C check, keep it as-is.
    const c = code11CheckC(input);
    if (input.length > 1 && input[input.length - 1] === c) {
      const without = input.slice(0, -1);
      if (code11CheckC(without) === c) {
        // Also validate K for long data.
        if (without.replace(/-/g, '').length >= 10) {
          const k = code11CheckK(without);
          if (input.length >= 2 && input[input.length - 2] !== k) {
            return err(`The K check character does not match: expected "${k}" in that position.`);
          }
        }
        return ok(input, { checkDigitNote: 'Code 11 check character(s) verified.' });
      }
    }
    if (options.validateCheckDigit) {
      return err(`Strict check-digit mode is on, but the data does not end with the correct C check character ("${c}"). Add it yourself or turn strict mode off.`);
    }
    const digitCount = input.replace(/-/g, '').length;
    if (digitCount >= 11) {
      const withC = input + c;
      const k = code11CheckK(withC);
      encoded = withC + k;
      return ok(encoded, { addedCheckDigit: c + k, checkDigitNote: `Check characters "${c}${k}" (C and K) were added automatically.` });
    }
    encoded = input + c;
    return ok(encoded, { addedCheckDigit: c, checkDigitNote: `Check character "${c}" (C) was added automatically.` });
  }
  return ok(encoded, { checkDigitNote: 'No check digit is added. Turn on "Add check digit" to include the Code 11 C (and K) check characters.' });
}

const CODABAR_STOPS = /^[ABCD][0-9-$:/.+]*[ABCD]$/;

function validateCodabar(input: string, rationalized: boolean): ValidationResult {
  const upper = input.toUpperCase();
  if (upper !== input) {
    return err('Codabar start/stop characters are uppercase A–D. Convert the text to capital letters.');
  }
  if (!CODABAR_STOPS.test(input)) {
    if (/^[0-9-$:/.+]+$/.test(input)) {
      return err('Codabar needs a start and stop character: begin and end the data with A, B, C or D — for example A' + input + 'D.');
    }
    return err('Codabar accepts digits and - $ : / . + and must start and end with A, B, C or D.');
  }
  const inner = input.slice(1, -1);
  if (inner.length === 0) {
    return err('Codabar needs data between the start and stop characters, e.g. A1234D.');
  }
  return ok(input, {
    checkDigitNote: rationalized
      ? 'Rationalised Codabar: strict 2:1 wide-to-narrow ratio. No check digit is added.'
      : 'No check digit is added (traditional Codabar does not use one).',
  });
}

function validate2of5(input: string, options: BarcodeOptions, id: 'inter2of5' | 'code25' | 'matrix2of5', label: string, interleaved: boolean): ValidationResult {
  if (!digitsOnly(input)) {
    return err(`${label} accepts digits only. Remove spaces, letters and punctuation.`);
  }
  if (input.length === 0 || input.length > 130) {
    return err(`${label} needs between 1 and 130 digits. You entered ${input.length}.`);
  }
  const even = input.length % 2 === 0;
  if (options.optionalCheckDigit) {
    const check = gs1Mod10CheckDigit(input);
    if (even) {
      // Assume the user supplied the check digit as the last digit.
      const expected = String(gs1Mod10CheckDigit(input.slice(0, -1)));
      if (input[input.length - 1] !== expected) {
        if (options.validateCheckDigit) {
          return err(`The check digit you entered (${input[input.length - 1]}) does not match the computed value (${expected}).`);
        }
        return err(`This number is not valid with a check digit: the last digit should be ${expected}, not ${input[input.length - 1]}. Correct it, or turn off "Add check digit".`);
      }
      return ok(input, { checkDigitNote: 'Check digit verified.' });
    }
    if (options.validateCheckDigit) {
      return err(`${label} needs an even number of digits when strict check-digit mode is on — the last digit is the check digit. You entered ${input.length}.`);
    }
    return ok(input + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically (even digit count required).`,
    });
  }
  if (interleaved && !even) {
    return err(`Interleaved 2 of 5 needs an even number of digits (you entered ${input.length}). Add a check digit via "Add check digit", or add/remove a digit.`);
  }
  return ok(input, { checkDigitNote: 'No check digit is added. Turn on "Add check digit" to include the optional mod-10 check.' });
}

function validateMsi(input: string, options: BarcodeOptions): ValidationResult {
  if (!digitsOnly(input)) {
    return err('MSI Plessey accepts digits only. Remove spaces, letters and punctuation.');
  }
  if (input.length === 0 || input.length > 130) {
    return err(`MSI Plessey needs between 1 and 130 digits. You entered ${input.length}.`);
  }
  if (options.optionalCheckDigit) {
    const check = String(msiMod10CheckDigit(input));
    if (input.length > 1 && input[input.length - 1] === check && String(msiMod10CheckDigit(input.slice(0, -1))) === check) {
      return ok(input, { checkDigitNote: 'Mod-10 check digit verified.' });
    }
    if (options.validateCheckDigit) {
      return err(`Strict check-digit mode is on, but the data does not end with the correct check digit (${check}). Add it yourself or turn strict mode off.`);
    }
    return ok(input + check, {
      addedCheckDigit: check,
      checkDigitNote: `Mod-10 check digit ${check} was added automatically.`,
    });
  }
  return ok(input, { checkDigitNote: 'No check digit is added. Turn on "Add check digit" for the mod-10 (Luhn) check.' });
}

function validateCode16k(input: string): ValidationResult {
  if (!/^[\x20-\x7e]+$/.test(input)) {
    return err('Code 16K supports the printable ASCII set (letters, digits, punctuation and space).');
  }
  if (input.length > 240) {
    return err('This text is too long for a single Code 16K symbol (about 240 characters). Shorten it.');
  }
  return ok(input, { checkDigitNote: 'Internal mod-107 check and Reed-Solomon error correction are added automatically.' });
}

function validateCode32(input: string): ValidationResult {
  if (!digitsOnly(input)) {
    return err('Code 32 (Italian Pharmacode) accepts digits only.');
  }
  if (input.length !== 8) {
    return err(`Code 32 uses exactly 8 digits (the AIS pharmacode number). You entered ${input.length}.`);
  }
  return ok(input, {
    checkDigitNote: 'The leading "A" and the check character are added automatically (the barcode text shows them).',
  });
}

function validateDpd(input: string, id: 'identcode' | 'leitcode', label: string, bodyLen: number): ValidationResult {
  if (!digitsOnly(input)) {
    return err(`Deutsche Post ${label} accepts digits only. Remove spaces, letters and punctuation.`);
  }
  if (input.length === bodyLen) {
    const check = dpdCheckDigit(input);
    return ok(input + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically.`,
    });
  }
  if (input.length === bodyLen + 1) {
    const expected = String(dpdCheckDigit(input.slice(0, -1)));
    if (input[input.length - 1] !== expected) {
      return err(`This ${label} is not valid: the check digit should be ${expected}, not ${input[input.length - 1]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    return ok(input, { checkDigitNote: 'Check digit verified.' });
  }
  return err(`Deutsche Post ${label} uses ${bodyLen} digits plus the check digit (${bodyLen + 1} total). You entered ${input.length}.`);
}

function validatePharmacode(input: string, id: 'pharmacode' | 'pharmacode2', min: number, max: number): ValidationResult {
  if (!digitsOnly(input)) {
    return err(`Pharmacode accepts a whole number between ${min} and ${max}. Remove spaces, letters and punctuation.`);
  }
  const n = parseInt(input, 10);
  if (n < min || n > max) {
    return err(`Pharmacode encodes one number from ${min} to ${max}. "${input}" is outside that range.`);
  }
  const warnings: ValidationIssue[] = [];
  if (input !== String(n)) {
    warnings.push({
      code: 'PHARMACODE_NORMALISED',
      message: `Leading zeros are not part of the Pharmacode number — the symbol encodes ${n}.`,
    });
  }
  const note = id === 'pharmacode'
    ? 'Encoded as a single track of wide/narrow bars.'
    : 'Encoded as two vertically stacked tracks.';
  return ok(String(n), { warnings, checkDigitNote: note });
}

function validatePostnet(input: string, id: 'postnet' | 'planet', label: string, lengths: number[]): ValidationResult {
  if (!digitsOnly(input)) {
    return err(`${label} accepts digits only. Remove spaces, letters and punctuation.`);
  }
  if (!lengths.includes(input.length)) {
    return err(`${label} uses ${lengths.join(', ')} digits (you entered ${input.length}). The check digit is added automatically.`);
  }
  return ok(input, { checkDigitNote: 'The check digit is added automatically and printed with the digits.' });
}

function validateRoyalmail(input: string): ValidationResult {
  const cleaned = input.replace(/\s+/g, '');
  const warnings: ValidationIssue[] = [];
  if (cleaned !== input) {
    warnings.push({
      code: 'RM4SCC_SPACES',
      message: 'Spaces are not encodable in RM4SCC — the symbol encodes the data without them (the postcode text keeps its spacing).',
    });
  }
  if (!/^[A-Za-z0-9]+$/.test(cleaned)) {
    return err('Royal Mail RM4SCC accepts capital letters and digits only. Remove other characters.');
  }
  const upper = cleaned.toUpperCase();
  if (upper !== cleaned) {
    warnings.push({
      code: 'RM4SCC_UPPERCASE',
      message: 'RM4SCC is uppercase — the data is encoded as capital letters.',
    });
  }
  if (upper.length < 2 || upper.length > 40) {
    return err('RM4SCC needs at least 2 characters (and at most 40). You entered ' + upper.length + '.');
  }
  return ok(upper, { warnings, checkDigitNote: 'The mod-31 check character is added automatically.' });
}

/** GTIN-in-AI validation for EAN-14 / SSCC-18 / GS1 DataBar (13/14 or 17/18 digits). */
function validateGtinAi(
  input: string,
  options: BarcodeOptions,
  ai: '(01)' | '(00)',
  label: string,
  limitIndicator = false,
): ValidationResult {
  if (!digitsOnly(input)) {
    return err(`${label} accepts digits only. Remove spaces, letters and punctuation.`);
  }
  const bodyLen = ai === '(00)' ? 17 : 13;
  const fullLen = bodyLen + 1;
  let gtin = '';
  let note = '';
  if (input.length === bodyLen) {
    if (options.validateCheckDigit) {
      return err(`${label} needs ${fullLen} digits when "Validate my check digit" is on. Enter the complete number.`);
    }
    const check = gs1Mod10CheckDigit(input);
    gtin = input + String(check);
    note = `Check digit ${check} was added automatically.`;
  } else if (input.length === fullLen) {
    const expected = String(gs1Mod10CheckDigit(input.slice(0, -1)));
    if (input[input.length - 1] !== expected) {
      return err(`This ${fullLen}-digit number is not valid: the check digit should be ${expected}, not ${input[input.length - 1]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    gtin = input;
    note = 'Check digit verified.';
  } else {
    return err(`${label} uses ${fullLen} digits. You entered ${input.length}. Enter ${bodyLen} digits and let rsL Barcode Studio add the check digit, or all ${fullLen} digits.`);
  }
  if (limitIndicator && !/^[01]/.test(gtin)) {
    return err(`GS1 DataBar Limited can only encode GTINs whose indicator digit (first digit) is 0 or 1. This number starts with "${gtin[0]}".`);
  }
  const parsed = parseGs1Ais(ai + gtin);
  if (!parsed.ok) {
    return err(...parsed.errors);
  }
  return ok(ai + gtin, {
    gs1Elements: parsed.elements.map((e) => ({ ai: e.ai, value: e.value, title: e.title, fixedLength: e.fixed })),
    checkDigitNote: note,
  });
}

/** ISBN (Bookland EAN-13): ISBN-13 or ISBN-10 input, dashes optional. */
function validateIsbn(input: string, options: BarcodeOptions): ValidationResult {
  const compact = input.replace(/[-\s]/g, '');
  const dashesKept = input.includes('-') ? input.replace(/\s+/g, '') : null;
  if (/^\d{9}[\dXx]$/.test(compact)) {
    // ISBN-10
    const expected = isbn10CheckChar(compact.slice(0, 9));
    const given = compact[9].toUpperCase();
    if (given !== expected) {
      return err(`This ISBN-10 is not valid: the check character should be "${expected}", not "${given}".`);
    }
    const isbn13Body = '978' + compact.slice(0, 9);
    const check = gs1Mod10CheckDigit(isbn13Body);
    const ean = isbn13Body + String(check);
    return ok(ean, {
      addedCheckDigit: String(check),
      checkDigitNote: `ISBN-10 converted to Bookland EAN-13: ${ean}.`,
      warnings: [{ code: 'ISBN10_CONVERTED', message: `ISBN-10 encodes as the EAN-13 ${ean} (prefix 978). Scanners report the EAN-13.` }],
    });
  }
  if (/^\d{12}$/.test(compact)) {
    if (!/^(978|979)/.test(compact)) {
      return err('ISBN barcodes use the prefixes 978 or 979. This number does not start with either — use EAN-13 for other products.');
    }
    if (options.validateCheckDigit) {
      return err('ISBN needs 13 digits when "Validate my check digit" is on. Enter the complete ISBN-13.');
    }
    const check = gs1Mod10CheckDigit(compact);
    return ok(compact + String(check), {
      addedCheckDigit: String(check),
      checkDigitNote: `Check digit ${check} was added automatically.`,
    });
  }
  if (/^\d{13}$/.test(compact)) {
    if (!/^(978|979)/.test(compact)) {
      return err('ISBN barcodes use the prefixes 978 or 979. This number does not start with either — use EAN-13 for other products.');
    }
    const expected = String(gs1Mod10CheckDigit(compact.slice(0, 12)));
    if (compact[12] !== expected) {
      return err(`This ISBN-13 is not valid: the check digit should be ${expected}, not ${compact[12]}. Correct the last digit, or delete it and rsL Barcode Studio will add the right one.`);
    }
    return ok(compact, { checkDigitNote: 'Check digit verified.' });
  }
  return err('Enter an ISBN-10 or ISBN-13 (dashes are optional), e.g. 978-0-306-41315-5.');
  // dashesKept is used by the UI for the "ISBN …" line above the bars.
  void dashesKept;
}

/** ISSN (Periodical EAN-13): 8-character ISSN with or without the dash. */
function validateIssn(input: string, options: BarcodeOptions): ValidationResult {
  void options;
  const compact = input.replace(/[-\s]/g, '');
  const dashed = /^[0-9]{4}-[0-9]{3}[0-9Xx]$/.test(input.replace(/\s+/g, ''))
    ? input.replace(/\s+/g, '')
    : (/^[0-9]{4}[0-9]{3}[0-9Xx]$/.test(compact) ? compact.slice(0, 4) + '-' + compact.slice(4) : null);
  if (!/^\d{7}[\dXx]$/.test(compact)) {
    return err('Enter the 8-character ISSN (with or without the dash), e.g. 2049-3630.');
  }
  const expected = issnCheckChar(compact.slice(0, 7));
  const given = compact[7].toUpperCase();
  if (given !== expected) {
    return err(`This ISSN is not valid: the check character should be "${expected}", not "${given}".`);
  }
  const body = '977' + compact.slice(0, 7) + '00';
  const check = gs1Mod10CheckDigit(body);
  return ok(body + String(check), {
    addedCheckDigit: String(check),
    checkDigitNote: `Encodes 977 + ISSN + sequence 00 + check digit ${check} (EAN-13).`,
    warnings: [{ code: 'ISSN_SEQUENCE', message: 'The issue sequence is fixed at 00 in this version. The "ISSN …" line is printed above the bars.' }],
  });
  void dashed;
}

/** Small helper used by the UI to show a friendly one-line status. */
export function statusText(result: ValidationResult): string {
  if (result.ok) {
    if (result.addedCheckDigit) return `Valid — check digit ${result.addedCheckDigit} added`;
    return 'Valid';
  }
  return result.errors[0]?.message ?? 'Invalid input';
}
