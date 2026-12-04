/**
 * Geometry layer: converts validated barcode data into exact vector geometry
 * (module coordinates) that every exporter consumes. All exports — SVG, PDF,
 * EPS, DXF, AI and raster — are generated from this single geometry model,
 * never from screenshots.
 *
 * Coordinate system: module units, origin top-left, y grows downward.
 * Quiet zones are NOT included in `dark`; they are added by exporters using
 * quietLeft/Right/TopBottom and originX/originY.
 */
import type { SymbologyId, BarcodeOptions, BarcodeGeometry, Rect, TextSegment, Gs1Element } from './types';
import { GS } from './gs1-ais';

/** Raw encoder output shapes (bwip-js raw()). */
export interface RawLinear { sbs: number[]; bhs: number[]; bbs: number[]; txt?: unknown[] }
export interface RawMatrix { pixs: number[] | Uint8Array; pixx: number; pixy: number }
export type RawEntry = RawLinear | RawMatrix;
/** Injectable raw function so the same geometry code runs in main (node) and renderer (browser). */
export type RawFn = (bcid: string, text: string, opts?: Record<string, unknown>) => RawEntry[];

const MATRIX_TYPES: SymbologyId[] = ['qrcode', 'datamatrix', 'gs1datamatrix', 'pdf417', 'databarstacked', 'code16k', 'aztec'];
const EAN_FAMILY: SymbologyId[] = ['ean13', 'ean8', 'upca', 'upce', 'isbn', 'issn'];
/** Main-symbol width in modules (guard to guard) for the EAN/UPC family. */
const EAN_MAIN_WIDTH: Partial<Record<SymbologyId, number>> = { ean13: 95, isbn: 95, issn: 95, upca: 95, upce: 51, ean8: 67 };
/** GS1 default right quiet zone (modules) — EAN-13 11X left / 7X right, UPC-A 9X/9X, UPC-E 9X/7X, EAN-8 7X/7X. */
const EAN_RIGHT_QUIET: Partial<Record<SymbologyId, number>> = { ean13: 7, isbn: 7, issn: 7, upca: 9, upce: 7, ean8: 7 };
/** GS1 right quiet zone after an EAN-2/EAN-5 add-on. */
const ADDON_RIGHT_QUIET = 5;

/** Right quiet zone actually used for an EAN/UPC symbol (explicit option wins). */
export function eanRightQuiet(symbology: SymbologyId, options: BarcodeOptions): number {
  if (options.quietZoneRightModules !== undefined && options.quietZoneRightModules >= 0) return options.quietZoneRightModules;
  if (options.addon) return ADDON_RIGHT_QUIET;
  return EAN_RIGHT_QUIET[symbology] ?? options.quietZoneModules;
}
/** BWIPP's itf14 applies an application-standard wide-element ratio: wide renders as 3x narrow. */
const ITF14_BARRATIO = 2;

/**
 * Raw-unit normalisation. Most encoders return sbs in module units and bhs/bbs
 * as fractions of the bar height. The postal encoders return sbs in POINTS
 * (1.44 pt = one bar) and bhs/bbs in INCHES — these constants convert them to
 * clean module units so the same renderer works for every symbology.
 */
const RAW_SCALE: Partial<Record<SymbologyId, { w: number; h: number }>> = {
  postnet: { w: 1 / 1.44, h: 1 / 0.125 },
  planet: { w: 1 / 1.44, h: 1 / 0.125 },
  royalmail: { w: 1 / 1.44, h: 1 / 0.175 },
  pharmacode2: { w: 1 / 1.41732, h: 1 / 0.472 },
};

/** Symbologies whose human-readable text comes from the encoder's own txt output. */
const TXT_HRT: SymbologyId[] = ['code32', 'codabar', 'codabarr', 'identcode', 'leitcode', 'postnet', 'planet', 'royalmail', 'pharmacode', 'pharmacode2'];

/** Symbology id → bwip-js/BWIPP encoder name (differs for a few types). */
const BCID_MAP: Partial<Record<SymbologyId, string>> = {
  isbn: 'ean13',
  issn: 'ean13',
  codabar: 'rationalizedCodabar',
  codabarr: 'rationalizedCodabar',
  inter2of5: 'interleaved2of5',
  code25: 'industrial2of5',
  aztec: 'azteccode',
};

function bcidFor(symbology: SymbologyId): string {
  return BCID_MAP[symbology] ?? symbology;
}

export function isMatrix(symbology: SymbologyId): boolean {
  return MATRIX_TYPES.includes(symbology);
}

/** Options passed down to the raw encoder for each symbology. */
function rawOptionsFor(symbology: SymbologyId, options: BarcodeOptions): Record<string, unknown> {
  switch (symbology) {
    case 'ean13':
    case 'ean8':
    case 'upca':
    case 'upce':
    case 'isbn':
    case 'issn':
      // includetext marks the guard bars via bhs/bbs (we render text ourselves)
      return { includetext: true, addongap: Math.round(Math.min(12, Math.max(7, options.addonGapModules ?? 9))) };
    case 'code128':
      return {};
    case 'gs1-128':
      return { parsefnc: true };
    case 'code39':
      return {};
    case 'itf14':
      return {};
    case 'ean14':
    case 'sscc18':
    case 'databaromni':
    case 'databarstacked':
    case 'databarlimited':
      return {};
    case 'databarexpanded':
      return { parsefnc: true };
    case 'code93':
    case 'code11':
    case 'inter2of5':
    case 'code25':
    case 'matrix2of5':
    case 'msi':
    case 'code16k':
      return {};
    case 'codabar':
      return { includetext: true };
    case 'codabarr':
      return { includetext: true, barratio: 2 };
    case 'code32':
    case 'identcode':
    case 'leitcode':
    case 'pharmacode':
    case 'pharmacode2':
    case 'postnet':
    case 'planet':
    case 'royalmail':
      // includetext provides the authoritative txt content (auto check digits,
      // postal formatting) that the HRT layer mirrors.
      return { includetext: true };
    case 'qrcode':
      return { eclevel: options.ecLevel ?? 'M' };
    case 'datamatrix':
      return {};
    case 'gs1datamatrix':
      return { parsefnc: true };
    case 'pdf417':
      return { eclevel: options.ecLevelPdf417 ?? 5 };
    case 'aztec':
      return { ecpercent: options.aztecEcPercent ?? 25 };
  }
}

/** Parenthesised GS1 string for the encoder: (AI)value(AI)value... */
function gs1ParenString(elements: Gs1Element[]): string {
  return elements.map((e) => `(${e.ai})${e.value}`).join('');
}

export interface GeometryInput {
  symbology: SymbologyId;
  /** Canonical encoded data (incl. auto check digit when added). */
  encodedData: string;
  options: BarcodeOptions;
  /** For GS1 symbologies: validated elements used to rebuild the parenthesised form. */
  gs1Elements?: Gs1Element[];
  /** Optional human-readable prefix line above the bars (ISBN/ISSN). */
  hrtPrefix?: string;
  rawFn: RawFn;
}

export function computeGeometry(input: GeometryInput): BarcodeGeometry {
  const { symbology, encodedData, options, rawFn } = input;
  const matrix = isMatrix(symbology);

  if (matrix) {
    return computeMatrixGeometry(input);
  }
  return computeLinearGeometry(input);
}

function computeLinearGeometry(input: GeometryInput): BarcodeGeometry {
  const { symbology, encodedData, options, gs1Elements, hrtPrefix, rawFn } = input;
  const moduleMm = options.moduleWidthMm;
  const heightModules = options.heightMm / moduleMm;

  // Data for the encoder.
  let bwipData = encodedData;
  if (symbology === 'gs1-128' || symbology === 'gs1datamatrix' || symbology === 'databarexpanded') {
    bwipData = gs1ParenString(gs1Elements ?? []);
  }
  const eanFamily = EAN_FAMILY.includes(symbology);
  const addon = eanFamily && symbology !== 'ean8' && options.addon && /^(\d{2}|\d{5})$/.test(options.addon) ? options.addon : '';
  if (addon) bwipData = `${bwipData} ${addon}`;
  const mainW = EAN_MAIN_WIDTH[symbology] ?? 0;

  const raw = rawFn(bcidFor(symbology), bwipData, rawOptionsFor(symbology, options)) as RawLinear[];
  const { sbs, bhs, bbs } = raw[0];

  // Element width mapping (ITF-14 wide elements render at 3x narrow).
  const elemWidth = (v: number): number =>
    symbology === 'itf14' ? 1 + Math.round(ITF14_BARRATIO * (v - 1)) : v;

  // Raw-unit scaling for postal encoders (points/inches → module units).
  const scale = RAW_SCALE[symbology];
  const sbsN = scale ? sbs.map((v) => v * scale.w) : sbs;
  const bhsN = scale ? bhs.map((v) => v * scale.h) : bhs;
  const bbsN = scale ? bbs.map((v) => v * scale.h) : bbs;

  // Text row (below bars): 1 module gap + digit height.
  const showText = options.showText;
  const textHModules = options.textHeightMm / moduleMm;
  const textRowModules = showText ? 1 + textHModules : 0;

  // Parse bars. sbs alternates bar,space,... starting with a bar.
  const dark: Rect[] = [];
  let x = 0;
  for (let i = 0; i < sbsN.length; i += 2) {
    const w = elemWidth(sbsN[i]);
    const hRatio = bhsN[i / 2] ?? 1;
    const bRatio = bbsN[i / 2] ?? 0;
    if (w > 0) {
      // y-down: bar top = H*(1 - bbs - bhs), height = bhs*H
      const top = heightModules * (1 - bRatio - hRatio);
      dark.push({ x, y: top, w, h: hRatio * heightModules });
    }
    x += w;
    if (i + 1 < sbsN.length) x += elemWidth(sbsN[i + 1]);
  }
  const symbolWidthModules = x;

  // Guard bar extension for the EAN/UPC family when text is shown.
  // Raw marks guards with bhs > 1 (they descend below the baseline).
  // GS1 §5.2.3.2: guard bars extend 5X below the other bars (into the HRI row).
  const GUARD_EXT = 5;
  if (showText && EAN_FAMILY.includes(symbology)) {
    const guardBottom = heightModules + Math.min(GUARD_EXT, textRowModules);
    for (let bi = 0; bi < bhs.length; bi++) {
      if (bhs[bi] > 1.0001) {
        const bar = dark[bi];
        if (bar) {
          bar.y = 0;
          bar.h = guardBottom;
        }
      }
    }
  }

  // EAN-2/EAN-5 add-on bars: digits above, bar bottoms aligned with the guard bars.
  if (addon) {
    const addonTop = showText ? textRowModules : 0;
    for (const bar of dark) {
      if (bar.x >= mainW) {
        bar.y = addonTop;
        bar.h = heightModules + (showText ? Math.min(GUARD_EXT, textRowModules) : 0) - addonTop;
      }
    }
  }

  // Bar width reduction (print gain compensation): each dark bar narrows by
  // BWR, centred, so the bar centres — and the symbol pitch — are unchanged.
  const bwrMod = Math.max(0, (options.barWidthReductionMm ?? 0) / moduleMm);
  if (bwrMod > 0) {
    for (const bar of dark) {
      const cut = Math.min(bwrMod, bar.w * 0.5);
      bar.x += cut / 2;
      bar.w -= cut;
    }
  }

  // ITF-14 bearer-bar frame (GS1 bearer bars, matching the reference renderer):
  // rails 4 modules thick, extending 10 modules beyond the bars on each side.
  const frame = symbology === 'itf14';
  if (frame) {
    const rail = 4;
    const ext = 10;
    const top = -rail;
    const bottom = heightModules + (showText ? 0 : 0);
    const frameBottom = heightModules + rail;
    const H = heightModules;
    // Top rail, bottom rail, left rail, right rail (closed frame).
    dark.push({ x: -ext - rail, y: top, w: symbolWidthModules + 2 * ext + 2 * rail, h: rail });
    dark.push({ x: -ext - rail, y: H, w: symbolWidthModules + 2 * ext + 2 * rail, h: rail });
    dark.push({ x: -ext - rail, y: 0, w: rail, h: H });
    dark.push({ x: symbolWidthModules + ext, y: 0, w: rail, h: H });
    void bottom;
    void frameBottom;
  }

  // Human-readable text segments.
  const text: TextSegment[] = [];
  if (showText) {
    const baseline = heightModules + 1 + textHModules; // y-down baseline (box bottom)
    const fontSize = textHModules;
    const digitBox = (center: number, chars: string) => {
      // chars rendered centered at x=center (module units)
      text.push({ x: center, y: baseline, text: chars, charWidthModules: 7, fontSizeModules: fontSize, align: 'center' });
    };
    const centerBox = (chars: string, y = baseline) => {
      text.push({ x: symbolWidthModules / 2, y, text: chars, charWidthModules: 0, fontSizeModules: fontSize, align: 'center' });
    };
    const encoderText = (): string => {
      // Authoritative HRT from the encoder (includes auto check digits and
      // postal formatting, e.g. code32 "A123456788", identcode "56.310 243.041 4").
      const t = raw[0].txt;
      if (!t || t.length === 0) return encodedData;
      return t.map((g) => String((g as Record<string, unknown>)['0'] ?? '')).join('');
    };
    switch (symbology) {
      case 'ean13':
      case 'isbn':
      case 'issn': {
        const d = encodedData; // 13 digits
        digitBox(-5.5, d[0]);
        for (let i = 0; i < 6; i++) digitBox(3 + 7 * i + 3.5, d[1 + i]);
        for (let i = 0; i < 6; i++) digitBox(50 + 7 * i + 3.5, d[7 + i]);
        if (hrtPrefix) {
          text.push({ x: mainW / 2, y: -(1 + textHModules), text: hrtPrefix, charWidthModules: 0, fontSizeModules: fontSize, align: 'center' });
        }
        break;
      }
      case 'ean8': {
        const d = encodedData; // 8 digits
        for (let i = 0; i < 4; i++) digitBox(3 + 7 * i + 3.5, d[i]);
        for (let i = 0; i < 4; i++) digitBox(36 + 7 * i + 3.5, d[4 + i]);
        break;
      }
      case 'upca': {
        const d = encodedData; // 12 digits
        digitBox(-4.5, d[0]);
        for (let i = 0; i < 5; i++) digitBox(10 + 7 * i + 3.5, d[1 + i]);
        for (let i = 0; i < 5; i++) digitBox(50 + 7 * i + 3.5, d[6 + i]);
        digitBox(mainW + 4.5, d[11]);
        break;
      }
      case 'upce': {
        const d = encodedData; // 8 digits (NS + 6 + check)
        digitBox(-4.5, d[0]);
        for (let i = 0; i < 6; i++) digitBox(3 + 7 * i + 3.5, d[1 + i]);
        digitBox(mainW + 4.5, d[7]);
        break;
      }
      case 'code128':
        centerBox(encodedData);
        break;
      case 'gs1-128': {
        const readable = gs1Elements ? gs1Elements.map((e) => `(${e.ai})${e.value}`).join('') : encodedData.split(GS).join('');
        centerBox(readable);
        break;
      }
      case 'code39':
        centerBox(encodedData);
        break;
      case 'itf14':
        centerBox(encodedData, heightModules + 4 + 1 + textHModules);
        break;
      case 'ean14':
      case 'sscc18':
      case 'databaromni':
      case 'databarlimited':
        centerBox(encodedData);
        break;
      case 'databarexpanded': {
        const readableExp = gs1Elements ? gs1Elements.map((e) => `(${e.ai})${e.value}`).join('') : encodedData.split(GS).join('');
        centerBox(readableExp);
        break;
      }
      case 'code93':
        // Show the data without the two mandatory check characters.
        centerBox(encodedData.slice(0, -2));
        break;
      case 'code11':
      case 'inter2of5':
      case 'code25':
      case 'matrix2of5':
      case 'msi':
        centerBox(encodedData);
        break;
      case 'code32':
      case 'codabar':
      case 'codabarr':
      case 'identcode':
      case 'leitcode':
      case 'postnet':
      case 'planet':
      case 'royalmail':
      case 'pharmacode':
      case 'pharmacode2':
        centerBox(encoderText());
        break;
    }
  }

  // Add-on human-readable digits (above the add-on bars) and the light
  // margin indicators ">" / "<" (GS1 §5.2.5, optional).
  if (showText && eanFamily) {
    const fontSize = textHModules;
    if (addon) {
      const start = symbolWidthModules - (addon.length === 2 ? 20 : 47);
      for (let i = 0; i < addon.length; i++) {
        text.push({ x: start + 4 + 9 * i + 3.5, y: textHModules, text: addon[i], charWidthModules: 7, fontSizeModules: fontSize, align: 'center' });
      }
    }
    if (options.lightMarginIndicator) {
      const y = addon ? textHModules : heightModules + 1 + textHModules;
      text.push({ x: symbolWidthModules + 3.5, y, text: '>', charWidthModules: 7, fontSizeModules: fontSize, align: 'center' });
      if (symbology === 'ean8') {
        text.push({ x: -3.5, y: heightModules + 1 + textHModules, text: '<', charWidthModules: 7, fontSizeModules: fontSize, align: 'center' });
      }
    }
  }

  // Bounds (frame and quiet-zone digits may extend left/right of the bars).
  let minX = 0, maxX = symbolWidthModules;
  let minY = 0, maxY = heightModules + textRowModules;
  for (const r of dark) {
    minX = Math.min(minX, r.x);
    maxX = Math.max(maxX, r.x + r.w);
    minY = Math.min(minY, r.y);
    maxY = Math.max(maxY, r.y + r.h);
  }
  for (const t of text) {
    const half = t.charWidthModules > 0 ? t.charWidthModules / 2 : 3;
    minX = Math.min(minX, t.align === 'center' ? t.x - half : t.x);
    maxX = Math.max(maxX, t.align === 'center' ? t.x + half : t.x + t.text.length * 6);
    maxY = Math.max(maxY, t.y);
    minY = Math.min(minY, t.y - t.fontSizeModules);
  }

  let quietL = options.quietZoneModules;
  let quietR = options.quietZoneModules;
  const quietT = options.quietZoneTopBottomModules;
  const quietB = options.quietZoneTopBottomModules;

  // EAN/UPC (GS1 §5.2.3.4): quiet zones are measured from the outer guard
  // bars; the leading/trailing HRI digits and ">" sit INSIDE them. So the
  // artwork at 100% is 11 + 95 + 7 = 113 modules = 37.29 mm for EAN-13.
  if (eanFamily) {
    const barsMin = Math.min(0, ...dark.map((r) => r.x));
    const barsMax = Math.max(symbolWidthModules, ...dark.map((r) => r.x + r.w));
    quietL = Math.max(options.quietZoneModules, barsMin - minX);
    quietR = Math.max(eanRightQuiet(symbology, options), maxX - barsMax);
    minX = barsMin;
    maxX = barsMax;
  }

  return {
    symbology,
    kind: 1,
    symbolWidthModules,
    symbolHeightModules: heightModules,
    dark,
    light: [],
    text,
    quietLeft: quietL,
    quietRight: quietR,
    quietTop: quietT,
    quietBottom: quietB,
    totalWidthModules: quietL + (maxX - minX) + quietR,
    totalHeightModules: quietT + (maxY - minY) + quietB,
    textRowModules,
    options,
    encodedData,
    originXModules: minX,
    originYModules: minY,
  };
}

function computeMatrixGeometry(input: GeometryInput): BarcodeGeometry {
  const { symbology, encodedData, options, gs1Elements, rawFn } = input;

  let bwipData = encodedData;
  if (symbology === 'gs1datamatrix') {
    bwipData = gs1ParenString(gs1Elements ?? []);
  }

  const raw = rawFn(bcidFor(symbology), bwipData, rawOptionsFor(symbology, options)) as RawMatrix[];
  const { pixs, pixx, pixy } = raw[0];

  const dark: Rect[] = [];

  if (symbology === 'pdf417') {
    // pixs: one pattern row per PDF417 row (leading rows), drawn 3 modules tall.
    // Trailing all-white rows are padding and are not part of the symbol.
    let realRows = 0;
    for (let y = 0; y < pixy; y++) {
      let any = false;
      for (let x = 0; x < pixx; x++) {
        if (pixs[y * pixx + x]) { any = true; break; }
      }
      if (any) realRows = y + 1; else if (y > 0 && realRows > 0) break;
    }
    for (let y = 0; y < realRows; y++) {
      let x = 0;
      while (x < pixx) {
        if (pixs[y * pixx + x]) {
          let w = 1;
          while (x + w < pixx && pixs[y * pixx + x + w]) w++;
          dark.push({ x, y: y * 3, w, h: 3 });
          x += w;
        } else {
          x++;
        }
      }
    }
    const geom = finishMatrix(symbology, encodedData, options, dark, pixx, realRows * 3);
    return geom;
  }

  // QR / Data Matrix: square module grid, 1 = dark.
  for (let y = 0; y < pixy; y++) {
    let x = 0;
    while (x < pixx) {
      if (pixs[y * pixx + x]) {
        let w = 1;
        while (x + w < pixx && pixs[y * pixx + x + w]) w++;
        dark.push({ x, y, w, h: 1 });
        x += w;
      } else {
        x++;
      }
    }
  }
  return finishMatrix(symbology, encodedData, options, dark, pixx, pixy);
}

function finishMatrix(
  symbology: SymbologyId,
  encodedData: string,
  options: BarcodeOptions,
  dark: Rect[],
  widthModules: number,
  heightModules: number,
): BarcodeGeometry {
  const quietL = Math.max(options.quietZoneModules, 0);
  const quietR = Math.max(options.quietZoneModules, 0);
  const quietT = Math.max(options.quietZoneTopBottomModules, 0);
  const quietB = Math.max(options.quietZoneTopBottomModules, 0);
  return {
    symbology,
    kind: 2,
    symbolWidthModules: widthModules,
    symbolHeightModules: heightModules,
    dark,
    light: [],
    text: [],
    quietLeft: quietL,
    quietRight: quietR,
    quietTop: quietT,
    quietBottom: quietB,
    totalWidthModules: quietL + widthModules + quietR,
    totalHeightModules: quietT + heightModules + quietB,
    textRowModules: 0,
    options,
    encodedData,
    originXModules: 0,
    originYModules: 0,
  };
}

/** Physical millimetre dimensions of the full artwork (incl. quiet zones). */
export function physicalSizeMm(geom: BarcodeGeometry): { widthMm: number; heightMm: number } {
  return {
    widthMm: geom.totalWidthModules * geom.options.moduleWidthMm,
    heightMm: geom.totalHeightModules * geom.options.moduleWidthMm,
  };
}
