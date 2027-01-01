/**
 * Scan-reliability heuristics. Produces plain-language warnings when a setting
 * could make the barcode hard to scan or print.
 */
import type { BarcodeGeometry, ScanWarning } from './types';
import { SYMBOLOGIES } from './symbologies';

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}

function relativeLuminance({ r, g, b }: { r: number; g: number; b: number }): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** GS1 Symbol Specification Table 1 (retail POS): X 0.264–0.660 mm, target 0.330 mm. */
export const GS1_X_MIN = 0.264;
export const GS1_X_TARGET = 0.330;
export const GS1_X_MAX = 0.660;
/** Minimum bar height ratio (bars, excl. guard extension) for EAN-13/UPC-A: 22.85 mm at X = 0.330 mm. */
const MIN_HEIGHT_PER_X: Partial<Record<string, number>> = { ean13: 22.85 / 0.33, isbn: 22.85 / 0.33, issn: 22.85 / 0.33, upca: 22.85 / 0.33, ean8: 18.23 / 0.33, upce: 22.85 / 0.33 };
const RETAIL = ['ean13', 'isbn', 'issn', 'upca', 'upce', 'ean8'];
/** GS1 minimum right quiet zone. */
const MIN_RIGHT_Q: Partial<Record<string, number>> = { ean13: 7, isbn: 7, issn: 7, upce: 7, ean8: 7, upca: 9 };

export function scanWarnings(geom: BarcodeGeometry, dpi?: number, format?: string): ScanWarning[] {
  const out: ScanWarning[] = [];
  const info = SYMBOLOGIES[geom.symbology];

  // 1. Contrast between bars and background.
  const fg = hexToRgb(geom.options.fgColor);
  const bg = hexToRgb(geom.options.bgColor);
  if (fg && bg) {
    const l1 = relativeLuminance(fg);
    const l2 = relativeLuminance(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    if (ratio < 3) {
      out.push({
        code: 'LOW_CONTRAST',
        severity: 'warning',
        message: `Low contrast between bars and background (${ratio.toFixed(1)}:1). Scanners need dark bars on a light background — use black on white for best results.`,
      });
    }
    // Red/orange bars reflect red scanner light and can disappear.
    if (fg.r > 180 && fg.g < 120 && fg.b < 120) {
      out.push({
        code: 'RED_BARS',
        severity: 'warning',
        message: 'Red or orange bars can be invisible to red-light laser scanners. Prefer black, dark blue or dark green bars.',
      });
    }
    if (bg.r > 180 && bg.g > 120 && bg.b < 100 && ratio >= 3) {
      // yellow-ish background is usually fine but worth a note when combined with non-black bars
      if (fg.r > 100 || fg.b > 100) {
        out.push({
          code: 'TINTED_BG',
          severity: 'info',
          message: 'A tinted background can reduce scan contrast. White or very light backgrounds scan most reliably.',
        });
      }
    }
  }

  // 2. Module size physical minimum.
  const moduleMm = geom.options.moduleWidthMm;
  if (geom.symbology === 'itf14') {
    if (moduleMm < 0.495) {
      out.push({
        code: 'ITF_MODULE_SMALL',
        severity: 'warning',
        message: `ITF-14 module width ${moduleMm.toFixed(3)} mm is below the GS1 minimum of 0.495 mm for general distribution scans.`,
      });
    }
  } else if (moduleMm < 0.19) {
    out.push({
      code: 'MODULE_SMALL',
      severity: 'warning',
      message: `Module width ${moduleMm.toFixed(3)} mm is very small. Retail scanners expect at least 0.19–0.26 mm (80%–100% EAN/UPC magnification).`,
    });
  }

  // 3. Bar height for linear codes.
  if (geom.kind === 1 && geom.symbology !== 'itf14') {
    const heightMm = geom.options.heightMm;
    const widthMm = geom.symbolWidthModules * moduleMm;
    if (heightMm < widthMm * 0.15) {
      out.push({
        code: 'LOW_HEIGHT',
        severity: 'warning',
        message: 'Bar height is less than 15% of the symbol width. Very short bars are hard to scan at an angle — keep the height at least 15% of the width, ideally 25% or more.',
      });
    }
    if (geom.options.showText && geom.options.textHeightMm > heightMm * 0.5 && heightMm < 10) {
      out.push({
        code: 'TEXT_DOMINATES',
        severity: 'info',
        message: 'The human-readable text is large relative to the bars. Reduce the text size or increase the bar height.',
      });
    }
  }

  // 4. Quiet zones (GS1: EAN-13 11X left / 7X right; 5X right after an add-on).
  const minQ = info.minQuietZoneModules;
  const minQR = geom.options.addon ? 5 : (MIN_RIGHT_Q[geom.symbology] ?? minQ);
  if (geom.quietLeft < minQ || geom.quietRight < minQR) {
    out.push({
      code: 'QUIET_ZONE',
      severity: 'warning',
      message: `The quiet zone is smaller than required for ${info.name} (${minQ} modules left, ${minQR} right). Keep clear space on both sides of the symbol.`,
    });
  }

  // 4b. GS1 retail (POS) dimensional rules — GS1 General Specifications R26, Symbol Specification Table 1.
  if (RETAIL.includes(geom.symbology)) {
    const pct = Math.round((moduleMm / GS1_X_TARGET) * 100);
    if (moduleMm < GS1_X_MIN - 1e-6) {
      out.push({ code: 'GS1_X_MIN', severity: 'warning',
        message: `X-dimension ${moduleMm.toFixed(3)} mm (${pct}%) is below the GS1 retail minimum of 0.264 mm (80%). Symbols below the minimum are graded 0 at verification. Thermal/laser printing may go to 0.249 mm only with full-size quiet zones and height.` });
    } else if (moduleMm > GS1_X_MAX + 1e-6) {
      out.push({ code: 'GS1_X_MAX', severity: 'warning',
        message: `X-dimension ${moduleMm.toFixed(3)} mm (${pct}%) is above the GS1 retail maximum of 0.660 mm (200%).` });
    }
    const perX = MIN_HEIGHT_PER_X[geom.symbology];
    if (perX) {
      const minH = perX * moduleMm;
      if (geom.options.heightMm + 1e-6 < minH) {
        out.push({ code: 'GS1_TRUNCATED', severity: 'warning',
          message: `Bar height ${geom.options.heightMm.toFixed(2)} mm is truncated below the GS1 minimum of ${minH.toFixed(2)} mm for this X-dimension. GS1 states the height shall never be truncated below the minimum — truncated symbols cannot be read omnidirectionally at checkout.` });
      }
    }
    const bwr = geom.options.barWidthReductionMm ?? 0;
    if (bwr > 0 && moduleMm - bwr < 0.13) {
      out.push({ code: 'BWR_TOO_LARGE', severity: 'warning',
        message: `After bar width reduction the narrowest bar is ${(moduleMm - bwr).toFixed(3)} mm — below the practical 0.13 mm minimum. Reduce the BWR or increase magnification.` });
    }
    if (!geom.options.showText) {
      out.push({ code: 'GS1_HRI', severity: 'warning', message: 'GS1 requires the human-readable digits under EAN/UPC symbols. Turn "Show human-readable text" back on for retail packaging.' });
    }
    if (dpi !== undefined) {
      const px = Math.max(1, Math.round((moduleMm / 25.4) * dpi));
      const effX = (px * 25.4) / dpi;
      if (effX < GS1_X_MIN - 1e-6) {
        out.push({ code: 'GS1_RASTER_SNAP', severity: 'warning',
          message: `At ${dpi} DPI the module snaps to ${px} px = ${effX.toFixed(3)} mm (${Math.round((effX / GS1_X_TARGET) * 100)}%), below the GS1 minimum of 0.264 mm. Raise the DPI or the X-dimension.` });
      }
    }
    if (geom.options.addon && !geom.options.showText) {
      out.push({ code: 'ADDON_TEXT', severity: 'info', message: 'Add-on digits are normally printed above the add-on bars — turn on the human-readable text.' });
    }
  }

  // 5. Raster resolution.
  if (dpi !== undefined) {
    const pxPerModule = (moduleMm / 25.4) * dpi;
    if (pxPerModule < 2) {
      out.push({
        code: 'LOW_RASTER_DPI',
        severity: 'warning',
        message: `At ${dpi} DPI each module is only ${pxPerModule.toFixed(1)} px wide. Use a higher resolution (at least 2 px per module, ideally 4+) or the bars may not print cleanly.`,
      });
    }
    if (format === 'jpeg') {
      out.push({
        code: 'JPEG_ADVICE',
        severity: 'info',
        message: 'JPEG compression can blur barcode edges. For scanning reliability prefer PNG, TIFF or a vector format.',
      });
    }
  }

  return out;
}
