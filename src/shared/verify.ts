/**
 * Verification: decode generated/exported barcode pixels with ZXing and
 * compare the decoded data with the original input, using per-symbology
 * normalisation (e.g. UPC-E decodes as its expanded UPC-A; GS1 strings are
 * compared element-by-element).
 *
 * Runs identically in the renderer (live verify) and in the test suite
 * (round-trip verification of exported files).
 */
import {
  BarcodeFormat,
  DecodeHintType,
  MultiFormatReader,
  RGBLuminanceSource,
  BinaryBitmap,
  HybridBinarizer,
  CodaBarReader,
  Code93Reader,
  ITFReader,
} from '@zxing/library';
import type { SymbologyId } from './types';
import { parseGs1Ais, normalizeDecodedGs1 } from './gs1-ais';
import { upceToUpca } from './check-digits';
import './zxing-upce-fix'; // apply the UPC-E decoder workaround before any decoding
import './zxing-code93-fix'; // restore the missing Code 93 pattern table

/**
 * Symbologies the verification engine (ZXing) can decode. For the others the
 * application reports an honest "structural verification" result instead of
 * pretending to decode (see exporter.ts and the known-limitations document).
 */
export const DECODABLE_SYMBOLOGIES: ReadonlySet<SymbologyId> = new Set<SymbologyId>([
  'ean13', 'ean8', 'upca', 'upce', 'isbn', 'issn',
  'code128', 'gs1-128', 'code39', 'itf14', 'ean14', 'sscc18',
  'databaromni', 'databarstacked',
  'code93', 'codabar', 'codabarr', 'inter2of5', 'aztec',
  'qrcode', 'datamatrix', 'gs1datamatrix', 'pdf417',
]);

export function isDecodeVerified(symbology: SymbologyId): boolean {
  return DECODABLE_SYMBOLOGIES.has(symbology);
}

/** Decode an RGBA buffer (top-down) and return the decoded text, or null. */
export function decodeRgba(rgba: Uint8Array, width: number, height: number): { text: string; format: string } | null {
  // Build a packed-grayscale RGB pixel array (0xRRGGBB) — this is what
  // ZXing's RGBLuminanceSource expects when given an Int32Array.
  const pixels = new Int32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const a = rgba[i * 4 + 3];
    // Composite onto white so transparent backgrounds decode.
    const alpha = a / 255;
    const rr = Math.round(r * alpha + 255 * (1 - alpha));
    const gg = Math.round(g * alpha + 255 * (1 - alpha));
    const bb = Math.round(b * alpha + 255 * (1 - alpha));
    const lum = Math.round(0.299 * rr + 0.587 * gg + 0.114 * bb);
    pixels[i] = (lum << 16) | (lum << 8) | lum;
  }
  const source = new RGBLuminanceSource(pixels, width, height);
  const bitmap = new BinaryBitmap(new HybridBinarizer(source));

  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.TRY_HARDER, true);
  hints.set(DecodeHintType.PURE_BARCODE, true);
  hints.set(DecodeHintType.ASSUME_GS1, true); // GS symbologies: FNC1 → ASCII 29 (GS)

  const reader = new MultiFormatReader();
  reader.setHints(hints);
  let decoded: { text: string; format: string } | null = null;
  try {
    const result = reader.decode(bitmap, hints);
    decoded = { text: result.getText(), format: BarcodeFormat[result.getBarcodeFormat()] ?? String(result.getBarcodeFormat()) };
  } catch {
    // Retry without PURE_BARCODE (helps with quiet-zone edge cases).
    try {
      const hints2 = new Map<DecodeHintType, unknown>();
      hints2.set(DecodeHintType.TRY_HARDER, true);
      const result = reader.decode(bitmap, hints2);
      decoded = { text: result.getText(), format: BarcodeFormat[result.getBarcodeFormat()] ?? String(result.getBarcodeFormat()) };
    } catch {
      decoded = null;
    }
  }
  if (decoded) return decoded;
  // Fallback battery: the MultiFormat reader does not route every 1-D format
  // (e.g. Codabar in @zxing/library 0.21.x) — try dedicated readers directly.
  const fallbacks: Array<[InstanceType<typeof CodaBarReader> | InstanceType<typeof Code93Reader> | InstanceType<typeof ITFReader>, string]> = [
    [new CodaBarReader(), 'CODABAR'],
    [new Code93Reader(), 'CODE_93'],
    [new ITFReader(), 'ITF'],
  ];
  for (const [fr, formatName] of fallbacks) {
    try {
      const result = fr.decode(bitmap);
      return { text: result.getText(), format: formatName };
    } catch {
      // next reader
    }
  }
  return null;
}

export interface VerifyResult {
  ok: boolean;
  decoded: string | null;
  decodedFormat: string | null;
  expected: string;
  /** Plain-language explanation of the comparison. */
  message: string;
  details?: string[];
}

/** Compare decoded data with the original for a symbology. */
export function compareDecoded(
  symbology: SymbologyId,
  encodedData: string,
  decodedInfo: { text: string; format: string } | null,
): VerifyResult {
  if (!decodedInfo) {
    return {
      ok: false,
      decoded: null,
      decodedFormat: null,
      expected: encodedData,
      message: 'The barcode could not be decoded. Increase the resolution or check the barcode settings.',
    };
  }

  const decoded = decodedInfo.text;

  switch (symbology) {
    case 'ean14':
    case 'sscc18':
    case 'gs1-128':
    case 'gs1datamatrix':
    case 'databarexpanded': {
      // GS1 element-string comparison (FNC1-aware on both sides).
      const a = parseGs1Ais(encodedData);
      const b = normalizeDecodedGs1(decoded);
      if (!b.ok) {
        return {
          ok: false, decoded, decodedFormat: decodedInfo.format, expected: encodedData,
          message: 'The decoded data is not valid GS1 element strings.',
        };
      }
      const aKey = a.elements.map((e) => `${e.ai}:${e.value}`).join('|');
      const bKey = b.elements.map((e) => `${e.ai}:${e.value}`).join('|');
      const match = aKey === bKey;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: encodedData,
        message: match
          ? `Decoded ${b.elements.length} GS1 element${b.elements.length === 1 ? '' : 's'} — all match the original data (FNC1 separators verified).`
          : 'Decoded GS1 elements differ from the original data.',
        details: a.elements.map((e, i) => {
          const d = b.elements[i];
          return `(${e.ai}) ${e.value}  ${d ? (d.value === e.value ? '✓' : `≠ decoded "${d.value}"`) : '— missing in decode'}`;
        }),
      };
    }
    case 'upce': {
      // Hardware scanners report UPC-E as its expanded UPC-A; @zxing/library
      // returns the 8-digit UPC-E itself. Accept both representations.
      const expanded = upceToUpca(encodedData[0], encodedData.slice(1, 7));
      const match = (expanded !== null && decoded === expanded) || decoded === encodedData;
      const shown = match && decoded === encodedData ? `UPC-E ${decoded} (expands to UPC-A ${expanded})` : decoded;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: expanded ?? encodedData,
        message: match
          ? `Decoded as ${shown} — the standard expanded form of this UPC-E. Data verified.`
          : `Decoded "${decoded}" does not match the expected UPC-E "${encodedData}" (expansion "${expanded}").`,
      };
    }
    case 'databaromni':
    case 'databarstacked':
    case 'databarlimited': {
      // Compare against the (01) GTIN-14 element (readers return the GTIN,
      // with or without its check digit).
      const parsed = parseGs1Ais(encodedData);
      const gtinEl = parsed.ok ? parsed.elements.find((e) => e.ai === '01') : undefined;
      const want = gtinEl ? gtinEl.value : encodedData.replace(/\D/g, '');
      const got = decoded.replace(/\D/g, '');
      const match = got === want || got === want.slice(0, -1) || '0' + got === want;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: want,
        message: match
          ? 'Decoded GTIN-14 data matches the encoded (01) element string.'
          : `Decoded "${decoded}" does not match the encoded GTIN ${want}.`,
      };
    }
    case 'codabar':
    case 'codabarr': {
      // Readers report the data between the start/stop characters.
      const stripped = encodedData.slice(1, -1);
      const got = decoded.replace(/^[ABCD]/, '').replace(/[ABCD]$/, '');
      const match = got === stripped || decoded === encodedData;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: stripped,
        message: match
          ? `Decoded "${got}" matches the encoded data (start/stop characters are not reported by readers).`
          : `Decoded "${decoded}" does not match the encoded data "${stripped}".`,
      };
    }
    case 'inter2of5': {
      const match = decoded === encodedData || decoded === encodedData.replace(/\D/g, '');
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: encodedData,
        message: match
          ? `Decoded "${decoded}" matches the encoded data.`
          : `Decoded "${decoded}" does not match the encoded data "${encodedData}".`,
      };
    }
    case 'code93': {
      // Readers drop the mandatory C/K check characters from the result.
      const dataOnly = encodedData.slice(0, -2);
      const match = decoded === encodedData || decoded === dataOnly;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: dataOnly,
        message: match
          ? `Decoded "${decoded}" matches the encoded data (check characters C and K verified by the decoder).`
          : `Decoded "${decoded}" does not match the encoded data "${dataOnly}".`,
      };
    }
    case 'ean13':
    case 'ean8':
    case 'upca':
    case 'isbn':
    case 'issn':
    case 'code128':
    case 'code39':
    case 'itf14': {
      // Straight string comparison (decoders return these verbatim).
      const match = decoded === encodedData;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: encodedData,
        message: match
          ? `Decoded "${decoded}" matches the encoded data.`
          : `Decoded "${decoded}" does not match the encoded data "${encodedData}".`,
      };
    }
    case 'qrcode':
    case 'datamatrix':
    case 'pdf417':
    case 'aztec': {
      const match = decoded === encodedData;
      return {
        ok: match,
        decoded,
        decodedFormat: decodedInfo.format,
        expected: encodedData,
        message: match
          ? `Decoded "${decoded.length > 60 ? decoded.slice(0, 60) + '…' : decoded}" matches the encoded data.`
          : 'Decoded content differs from the encoded data.',
      };
    }
  }
  // Symbologies without a software decoder reach this only if they were
  // routed here by mistake — report honestly instead of inventing a result.
  return {
    ok: false,
    decoded,
    decodedFormat: decodedInfo.format,
    expected: encodedData,
    message: 'The verification engine has no decoder for this symbology; structural verification applies.',
  };
}

/** Convenience: raster + decode + compare in one call (main-process / tests). */
export function verifyRgba(
  symbology: SymbologyId,
  encodedData: string,
  rgba: Uint8Array,
  width: number,
  height: number,
): VerifyResult {
  const decoded = decodeRgba(rgba, width, height);
  return compareDecoded(symbology, encodedData, decoded);
}
