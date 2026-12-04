/**
 * v1.3 — barcode integrity engine for exported files (main process / tests).
 *
 * For every file written by the Batch Export Manager the bytes are read back
 * and checked for:
 *   container   — format signature / structure parses, file not truncated
 *   dimensions  — physical size (vector, mm) or pixel size + DPI tag (raster)
 *   aspect      — width:height ratio identical to the artwork (no non-uniform scaling)
 *   geometry    — vector: number of bars/modules and every bar width identical to
 *                 the computed geometry (no rasterisation, no distortion)
 *   decode      — software decode of the file contents equals the encoded data
 *   ai          — .ai only: PDF-based Illustrator structure + AI markers present
 * Digital validation only: physical print quality (ISO/IEC 15416 / 15415)
 * requires printing and grading with a barcode verifier.
 */
import type { BarcodeGeometry, ExportFormatId, ExportResult, ExportSettings } from '../types';
import { buildLayout, layoutOptionsFor, type Layout } from '../export/layout';
import { isDecodeVerified, verifyRgba } from '../verify';
import { decodeBmp, decodeJpeg, decodePng, decodeTiff, normaliseForDecode, paintRects, scanDxf, scanEps, scanPdf, scanSvg, type Picture, type VectorScan } from './readback';

export interface IntegrityCheck { name: 'container' | 'dimensions' | 'aspect' | 'geometry' | 'decode' | 'ai'; ok: boolean; detail: string }
export interface IntegrityReport {
  ok: boolean;
  checks: IntegrityCheck[];
  decoded: string | null;
  /** true when the symbology has a software decoder (otherwise decode is "structural" only). */
  decodeAvailable: boolean;
}

const TOL_MM = 0.02;

export async function checkExportedFile(
  bytes: Uint8Array,
  geometry: BarcodeGeometry,
  settings: ExportSettings,
  result: ExportResult,
): Promise<IntegrityReport> {
  const checks: IntegrityCheck[] = [];
  const format = settings.format;
  const rotation = Number(settings.rotation) || 0;
  const decodeAvailable = isDecodeVerified(geometry.symbology);
  let decoded: string | null = null;
  const buf = Buffer.from(bytes);
  try {
    if (format === 'png' || format === 'jpeg' || format === 'tiff' || format === 'bmp') {
      const pic: Picture = format === 'png' ? decodePng(buf) : format === 'jpeg' ? decodeJpeg(buf) : format === 'tiff' ? decodeTiff(buf) : decodeBmp(buf);
      checks.push({ name: 'container', ok: true, detail: `${format.toUpperCase()} parsed: ${pic.width}×${pic.height} px` });
      const dpi = settings.dpi && settings.dpi > 0 ? settings.dpi : 300;
      const dimOk = pic.width === result.pixelWidth && pic.height === result.pixelHeight && (pic.dpi === undefined || Math.abs(pic.dpi - dpi) <= 1);
      checks.push({ name: 'dimensions', ok: dimOk, detail: `${pic.width}×${pic.height} px @ ${pic.dpi ?? '—'} DPI (expected ${result.pixelWidth}×${result.pixelHeight} @ ${dpi})` });
      // Expected aspect from the module grid (raster snaps to whole pixels per module).
      const ppm = result.pxPerModule ?? 1;
      const marginPx = Math.round(((Number(settings.canvasMarginMm) || 0) / 25.4) * dpi);
      let ew = Math.round(geometry.totalWidthModules * ppm) + 2 * marginPx, eh = Math.round(geometry.totalHeightModules * ppm) + 2 * marginPx;
      if (rotation === 90 || rotation === 270) [ew, eh] = [eh, ew];
      const aspOk = Math.abs(pic.width / pic.height - ew / eh) < 0.01;
      checks.push({ name: 'aspect', ok: aspOk, detail: `ratio ${(pic.width / pic.height).toFixed(4)} vs ${(ew / eh).toFixed(4)}` });
      if (decodeAvailable) {
        const n = normaliseForDecode(pic, rotation);
        const v = verifyRgba(geometry.symbology, geometry.encodedData, n.rgba, n.width, n.height);
        decoded = v.decoded;
        checks.push({ name: 'decode', ok: v.ok, detail: v.ok ? `decoded "${v.decoded}" from the file` : v.message });
      }
    } else {
      let scan: VectorScan;
      if (format === 'svg') scan = scanSvg(buf.toString('utf8'));
      else if (format === 'eps') scan = scanEps(buf.toString('latin1'));
      else if (format === 'dxf') scan = scanDxf(buf.toString('latin1'));
      else scan = await scanPdf(bytes);
      checks.push({ name: 'container', ok: true, detail: `${format.toUpperCase()} parsed: ${scan.rects.length} vector bars/modules` });
      const layout: Layout = buildLayout(geometry, layoutOptionsFor(settings));
      const dimOk = Math.abs(scan.widthMm - layout.totalWidthMm) < TOL_MM && Math.abs(scan.heightMm - layout.totalHeightMm) < TOL_MM;
      checks.push({ name: 'dimensions', ok: dimOk, detail: `${scan.widthMm.toFixed(3)} × ${scan.heightMm.toFixed(3)} mm (expected ${layout.totalWidthMm.toFixed(3)} × ${layout.totalHeightMm.toFixed(3)})` });
      const aspOk = Math.abs(scan.widthMm / scan.heightMm - layout.totalWidthMm / layout.totalHeightMm) < 0.001;
      checks.push({ name: 'aspect', ok: aspOk, detail: `ratio ${(scan.widthMm / scan.heightMm).toFixed(5)}` });
      const geoOk = scan.rects.length === layout.bars.length && sameBars(scan, layout);
      checks.push({ name: 'geometry', ok: geoOk, detail: geoOk ? `${scan.rects.length} bars/modules match the computed geometry exactly (vector, not rasterised)` : `found ${scan.rects.length} bars/modules, expected ${layout.bars.length} with identical sizes` });
      if (format === 'ai') {
        const head = buf.subarray(0, 600).toString('latin1');
        const aiOk = head.startsWith('%PDF-') && head.includes('%AI5_FileFormat') && head.includes('%AI5_ArtSize');
        checks.push({ name: 'ai', ok: aiOk, detail: aiOk ? 'PDF-based Illustrator structure with AI markers (not a renamed file)' : 'AI markers missing' });
      }
      if (decodeAvailable) {
        const minW = Math.max(1e-3, Math.min(...scan.rects.map((r) => Math.min(r.w, r.h))));
        const pxPerMm = Math.min(40, Math.max(3 / minW, 4));
        const pic = normaliseForDecode(paintRects(scan, pxPerMm), rotation);
        const v = verifyRgba(geometry.symbology, geometry.encodedData, pic.rgba, pic.width, pic.height);
        decoded = v.decoded;
        checks.push({ name: 'decode', ok: v.ok, detail: v.ok ? `decoded "${v.decoded}" from the vector data in the file` : v.message });
      }
    }
  } catch (err) {
    checks.push({ name: 'container', ok: false, detail: err instanceof Error ? err.message : String(err) });
  }
  return { ok: checks.length > 0 && checks.every((c) => c.ok), checks, decoded, decodeAvailable };
}

/** Bar-by-bar comparison (order-independent, 1 µm tolerance). */
function sameBars(scan: VectorScan, layout: Layout): boolean {
  const key = (r: { x: number; y: number; w: number; h: number }) => [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 1000)).join(',');
  const a = scan.rects.map(key).sort();
  const b = layout.bars.map(key).sort();
  if (a.length !== b.length) return false;
  let mismatches = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) mismatches++;
  if (mismatches === 0) return true;
  // Rounding at the 1 µm boundary can differ by one unit: compare numerically.
  const na = scan.rects.map((r) => [r.x, r.y, r.w, r.h]).sort(cmp);
  const nb = layout.bars.map((r) => [r.x, r.y, r.w, r.h]).sort(cmp);
  return na.every((r, i) => r.every((v, k) => Math.abs(v - nb[i][k]) < 0.002));
}
function cmp(a: number[], b: number[]): number { for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; if (Math.abs(d) > 1e-6) return d; } return 0; }
