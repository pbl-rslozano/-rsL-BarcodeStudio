/**
 * Export orchestrator (main process). Computes geometry, produces the file
 * bytes for every format and hands them to the caller.
 */
import type { BarcodeGeometry, ExportFormatId, ExportSettings, SymbologyId, Gs1Element, BarcodeOptions, ExportResult, BatchItem, BatchItemResult } from '../types';
import { computeGeometry } from '../geometry';
import { RawFn } from '../geometry';
import { exportSvg } from './svg';
import { exportPdfLike, exportMultiPagePdf } from './pdf';
import { exportEps } from './eps';
import { exportDxf } from './dxf';
import { rasterizeBars, encodePng, encodeTiff, encodeJpeg, encodeBmp, setJpegDpi, postProcessRaster, RasterResult } from './raster';
import { VECTOR_EXTRAS } from './outline';
import { normRotation, colorModeOf, displayHex } from './layout';
import { verifyRgba, isDecodeVerified } from '../verify';
import { SYMBOLOGIES } from '../symbologies';

export const FORMAT_EXTENSIONS: Record<ExportFormatId, string> = {
  ai: '.ai',
  svg: '.svg',
  pdf: '.pdf',
  eps: '.eps',
  dxf: '.dxf',
  png: '.png',
  jpeg: '.jpg',
  tiff: '.tiff',
  bmp: '.bmp',
};

/** v1.3: every export format, in the Batch Export Manager's display order. */
export const ALL_FORMATS: ExportFormatId[] = ['ai', 'svg', 'pdf', 'eps', 'dxf', 'png', 'jpeg', 'tiff', 'bmp'];
export const VECTOR_FORMATS: ExportFormatId[] = ['ai', 'svg', 'pdf', 'eps', 'dxf'];
export const RASTER_FORMATS: ExportFormatId[] = ['png', 'jpeg', 'tiff', 'bmp'];

export interface ExportInput {
  symbology: SymbologyId;
  encodedData: string;
  options: BarcodeOptions;
  gs1Elements?: Gs1Element[];
  /** Optional human-readable prefix line above the bars (ISBN/ISSN). */
  hrtPrefix?: string;
  rawFn: RawFn;
  settings: ExportSettings;
  /** When true (tests / verify), also decode the raster output and compare. */
  verify?: boolean;
}

export interface ExportOutput {
  bytes: Uint8Array;
  result: ExportResult;
  geometry: BarcodeGeometry;
  verification?: { ok: boolean; message: string; decoded: string | null; decodedFormat: string | null; expected: string; details?: string[] };
}

export async function runExport(input: ExportInput): Promise<ExportOutput> {
  const geometry = computeGeometry({
    symbology: input.symbology,
    encodedData: input.encodedData,
    options: input.options,
    gs1Elements: input.gs1Elements,
    hrtPrefix: input.hrtPrefix,
    rawFn: input.rawFn,
  });
  return runExportWithGeometry(geometry, input.settings, input.verify);
}

/** Export from an already-computed geometry (the renderer sends its options). */
export async function runExportWithGeometry(
  geometry: BarcodeGeometry,
  settings: ExportSettings,
  verify?: boolean,
): Promise<ExportOutput> {
  const notes: string[] = [];
  let bytes: Uint8Array;
  const result: ExportResult = {
    format: settings.format,
    path: '',
    bytes: 0,
    notes,
  };

  const mode = colorModeOf(settings);
  if (mode === 'cmyk' && !settings.cmyk) settings = { ...settings, cmyk: true };
  if (mode !== 'cmyk' && settings.cmyk && settings.colorMode) settings = { ...settings, cmyk: false };

  switch (settings.format) {
    case 'svg': {
      const out = exportSvg(geometry, settings, VECTOR_EXTRAS);
      bytes = new TextEncoder().encode(out.data);
      notes.push(...out.notes);
      break;
    }
    case 'pdf':
    case 'ai': {
      const out = await exportPdfLike(geometry, settings, settings.format, VECTOR_EXTRAS);
      bytes = out.bytes;
      notes.push(...out.notes);
      break;
    }
    case 'eps': {
      const out = exportEps(geometry, settings, VECTOR_EXTRAS);
      bytes = new TextEncoder().encode(out.data);
      notes.push(...out.notes);
      break;
    }
    case 'dxf': {
      const out = exportDxf(geometry, settings, VECTOR_EXTRAS);
      if (mode === 'cmyk' || mode === 'grayscale') notes.push('DXF carries CAD colour indices only (ACI 7); the colour mode does not apply.');
      bytes = new TextEncoder().encode(out.data);
      notes.push(...out.notes);
      break;
    }
    case 'png':
    case 'tiff':
    case 'bmp':
    case 'jpeg': {
      const dpi = settings.dpi && settings.dpi > 0 ? settings.dpi : 300;
      const opaqueOnly = settings.format === 'jpeg' || settings.format === 'bmp';
      const transparent = !opaqueOnly && !!settings.transparentBackground;
      // Colour mode is applied to the artwork colours first (exact solid fills),
      // then the pixel buffer is converted / rotated without resampling.
      const g = mode === 'rgb' || mode === 'cmyk' ? geometry : {
        ...geometry,
        options: { ...geometry.options, fgColor: displayHex(settings, 'fg', geometry.options.fgColor), bgColor: displayHex(settings, 'bg', geometry.options.bgColor) },
      };
      const raster = rasterizeBars(g, { ...settings, transparentBackground: transparent });
      notes.push(...raster.notes);
      if (dpi < 200) {
        notes.push('A resolution of at least 300 DPI is recommended for print; 600 DPI for small symbols.');
      }
      if (mode === 'cmyk') notes.push(`${settings.format.toUpperCase()} is written in RGB — CMYK applies to PDF / AI / EPS only.`);
      const bgHex = g.options.bgColor.replace('#', '');
      const bgv = parseInt(/^[0-9a-f]{6}$/i.test(bgHex) ? bgHex : 'ffffff', 16);
      const rotation = normRotation(settings.rotation);
      const marginPx = ((Number(settings.canvasMarginMm) || 0) / 25.4) * dpi;
      const post = postProcessRaster(raster.rgba, raster.width, raster.height, {
        marginPx, rotation, colorMode: mode,
        bg: transparent ? [0, 0, 0, 0] : [(bgv >> 16) & 255, (bgv >> 8) & 255, bgv & 255, 255],
      });
      if (marginPx > 0) notes.push(`Canvas margin ${Number(settings.canvasMarginMm).toFixed(2)} mm (${Math.round(marginPx)} px) added.`);
      if (rotation) notes.push(`Rotated ${rotation}° clockwise (lossless pixel transpose).`);
      const gray = mode === 'grayscale' || mode === 'monochrome';
      if (settings.format === 'png') {
        bytes = encodePng(post.rgba, post.width, post.height, dpi, transparent, { gray, level: settings.pngCompression });
      } else if (settings.format === 'tiff') {
        bytes = encodeTiff(post.rgba, post.width, post.height, dpi, transparent, { gray, compression: settings.tiffCompression });
      } else if (settings.format === 'bmp') {
        if (settings.transparentBackground) notes.push('BMP is written opaque — the background colour was used instead of transparency.');
        bytes = encodeBmp(post.rgba, post.width, post.height, dpi);
      } else {
        if (settings.transparentBackground) {
          notes.push('JPEG does not support transparency — the background colour was used instead.');
        }
        bytes = setJpegDpi(encodeJpeg(post.rgba, post.width, post.height, settings.jpegQuality ?? 90), dpi);
      }
      result.pixelWidth = post.width;
      result.pixelHeight = post.height;
      result.pxPerModule = raster.pxPerModule;
      result.physicalWidthMm = (post.width / dpi) * 25.4;
      result.physicalHeightMm = (post.height / dpi) * 25.4;
      break;
    }
  }

  result.bytes = bytes.length;

  let verification: ExportOutput['verification'];
  if (verify) {
    if (isDecodeVerified(geometry.symbology)) {
      const raster: RasterResult = rasterizeBars(geometry, { ...settings, transparentBackground: false, dpi: Math.max(settings.dpi ?? 600, 600) });
      const v = verifyRgba(geometry.symbology, geometry.encodedData, raster.rgba, raster.width, raster.height);
      verification = { ok: v.ok, message: v.message, decoded: v.decoded, decodedFormat: v.decodedFormat, expected: v.expected, details: v.details };
    } else {
      // Honest structural verification: no software decoder exists for this
      // symbology in the verification engine. The encoder itself enforced
      // charset, length and (where applicable) check characters.
      const name = SYMBOLOGIES[geometry.symbology]?.name ?? geometry.symbology;
      verification = {
        ok: true,
        message: `Structural verification: ${name} was encoded by the standards engine (charset, length and internal check characters enforced), but the verification engine has no software decoder for this symbology — no independent decode was performed. Test a physical print with a real scanner.`,
        decoded: null,
        decodedFormat: null,
        expected: geometry.encodedData,
      };
    }
  }

  return { bytes, result, geometry, verification };
}

/**
 * Batch export (1–20 barcodes at once).
 * - mode 'multipage-pdf': one multi-page PDF with one page per barcode.
 * - mode 'individual':   one file per barcode, sequentially numbered.
 * Each item is independently verified where a decoder exists.
 */
/** Maximum barcodes per batch run (v1.2: 50, matching the reference web generator). */
export const BATCH_LIMIT = 50;

export async function runBatchExport(
  items: BatchItem[],
  request: { mode: 'multipage-pdf' | 'individual'; format: ExportFormatId; directory: string; baseName: string; dpi?: number; jpegQuality?: number; transparentBackground?: boolean; verify: boolean; cmyk?: boolean; cmykFg?: [number, number, number, number]; cmykBg?: [number, number, number, number] },
  rawFn: RawFn,
): Promise<BatchItemResult[]> {
  if (items.length > BATCH_LIMIT) throw new Error(`A batch can hold at most ${BATCH_LIMIT} barcodes (received ${items.length}).`);
  const results: BatchItemResult[] = [];
  const geoms: BarcodeGeometry[] = [];
  for (const item of items) {
    geoms.push(computeGeometry({
      symbology: item.symbology,
      encodedData: item.encodedData,
      options: item.options,
      gs1Elements: item.gs1Elements,
      hrtPrefix: item.hrtPrefix,
      rawFn,
    }));
  }

  if (request.mode === 'multipage-pdf') {
    const settings: ExportSettings = {
      format: 'pdf',
      fileName: request.baseName,
      directory: request.directory,
      dpi: request.dpi,
      transparentBackground: request.transparentBackground,
      cmyk: request.cmyk, cmykFg: request.cmykFg, cmykBg: request.cmykBg,
    };
    const out = await exportMultiPagePdf(geoms, settings);
    const path = require('node:path');
    const fs = require('node:fs');
    const dest = path.join(request.directory, `${request.baseName}.pdf`);
    fs.mkdirSync(request.directory, { recursive: true });
    fs.writeFileSync(dest, Buffer.from(out.bytes));
    for (let i = 0; i < items.length; i++) {
      const g = geoms[i];
      let verification: BatchItemResult['verification'] = null;
      if (request.verify) {
        verification = await verifyGeometry(g, request.dpi);
      }
      results.push({ index: i, ok: true, path: dest, verification });
    }
    return results;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const seq = String(i + 1).padStart(2, '0');
    const settings: ExportSettings = {
      format: request.format,
      fileName: `${request.baseName}-${seq}`,
      directory: request.directory,
      cmyk: request.cmyk, cmykFg: request.cmykFg, cmykBg: request.cmykBg,
      dpi: request.dpi,
      jpegQuality: request.jpegQuality,
      transparentBackground: request.transparentBackground,
    };
    try {
      const out = await runExportWithGeometry(geoms[i], settings, request.verify);
      const ext = FORMAT_EXTENSIONS[request.format] ?? '.bin';
      const path = require('node:path');
      const fs = require('node:fs');
      const dest = path.join(request.directory, `${settings.fileName}${ext}`);
      fs.mkdirSync(request.directory, { recursive: true });
      fs.writeFileSync(dest, Buffer.from(out.bytes));
      results.push({
        index: i,
        ok: true,
        path: dest,
        verification: out.verification ?? null,
      });
    } catch (err) {
      results.push({ index: i, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

export async function verifyGeometry(geometry: BarcodeGeometry, dpi?: number): Promise<ExportOutput['verification']> {
  if (!isDecodeVerified(geometry.symbology)) {
    const name = SYMBOLOGIES[geometry.symbology]?.name ?? geometry.symbology;
    return {
      ok: true,
      message: `Structural verification: ${name} was encoded by the standards engine, but the verification engine has no software decoder for this symbology.`,
      decoded: null,
      decodedFormat: null,
      expected: geometry.encodedData,
    };
  }
  const raster: RasterResult = rasterizeBars(geometry, { format: 'png', fileName: 'v', directory: '', transparentBackground: false, dpi: Math.max(dpi ?? 600, 600) });
  const v = verifyRgba(geometry.symbology, geometry.encodedData, raster.rgba, raster.width, raster.height);
  return { ok: v.ok, message: v.message, decoded: v.decoded, decodedFormat: v.decodedFormat, expected: v.expected, details: v.details };
}
