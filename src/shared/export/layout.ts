/**
 * Physical layout: converts module geometry into millimetre-space artwork
 * shared by every exporter. Origin = top-left of the artwork (including
 * quiet zones), y grows downward.
 */
import type { BarcodeGeometry, ExportSettings } from '../types';

export const NOMINAL_EAN_MODULE_MM = 0.330; // 100% magnification for EAN/UPC

export interface LayoutBar {
  x: number; y: number; w: number; h: number; // mm
}

export interface LayoutText {
  x: number;          // mm; anchor point (interpretation depends on align)
  y: number;          // mm; baseline
  text: string;
  fontSizeMm: number;
  align: 'left' | 'center' | 'right';
  /** v1.3: clockwise rotation of the text run in degrees (follows the artwork rotation). */
  rotation: number;
  /** v1.3: anchor in the un-rotated artwork frame (mm), used to build outlined text. */
  ux: number;
  uy: number;
}

export interface Layout {
  mmPerModule: number;
  totalWidthMm: number;
  totalHeightMm: number;
  bars: LayoutBar[];
  texts: LayoutText[];
  bgColor: string;          // #RRGGBB
  fgColor: string;          // #RRGGBB
  transparent: boolean;
  /** True when magnification/scaling was adjusted (e.g. raster snapping). */
  notes: string[];
  /** v1.3: clockwise rotation applied (0/90/180/270). */
  rotation: number;
  /** v1.3: canvas margin added on every side (mm). */
  marginMm: number;
  /** v1.3: maps a point of the un-rotated artwork frame (mm, y down) to the final frame. */
  transform: (x: number, y: number) => [number, number];
}

export interface LayoutOptions {
  /** Explicit artwork width in mm (overrides module size). */
  targetTotalWidthMm?: number;
  /** Magnification percent relative to the EAN/UPC nominal 0.330 mm module. */
  magnificationPercent?: number;
  /** v1.3: clockwise rotation (0/90/180/270). */
  rotation?: number;
  /** v1.3: canvas margin around the artwork, mm. */
  canvasMarginMm?: number;
}

/** v1.3: normalise any angle to 0/90/180/270 (anything else is rejected → 0). */
export function normRotation(r: unknown): 0 | 90 | 180 | 270 {
  const n = ((Math.round(Number(r) || 0) % 360) + 360) % 360;
  return n === 90 || n === 180 || n === 270 ? n : 0;
}

/**
 * v1.3: clockwise rotation of a W×H frame (y down) by 0/90/180/270°.
 * Returns the point mapper and the rotated frame size. Pure axis swaps — no
 * resampling, so module widths stay exact and scaling stays uniform.
 */
export function rotationMapper(rot: number, W: number, H: number): { map: (x: number, y: number) => [number, number]; W: number; H: number } {
  switch (normRotation(rot)) {
    case 90: return { map: (x, y) => [H - y, x], W: H, H: W };
    case 180: return { map: (x, y) => [W - x, H - y], W, H };
    case 270: return { map: (x, y) => [y, W - x], W: H, H: W };
    default: return { map: (x, y) => [x, y], W, H };
  }
}

export function buildLayout(geom: BarcodeGeometry, opts: LayoutOptions = {}): Layout {
  let mmPerModule = geom.options.moduleWidthMm;
  const notes: string[] = [];

  if (opts.magnificationPercent !== undefined && opts.magnificationPercent > 0) {
    // Magnification applies to retail symbologies (EAN/UPC family); for other
    // types it scales the current module size proportionally.
    if (['ean13', 'ean8', 'upca', 'upce'].includes(geom.symbology)) {
      mmPerModule = (opts.magnificationPercent / 100) * NOMINAL_EAN_MODULE_MM;
    } else {
      mmPerModule = (opts.magnificationPercent / 100) * geom.options.moduleWidthMm;
    }
  }
  if (opts.targetTotalWidthMm !== undefined && opts.targetTotalWidthMm > 0) {
    mmPerModule = opts.targetTotalWidthMm / geom.totalWidthModules;
    notes.push(`Scaled to ${opts.targetTotalWidthMm.toFixed(2)} mm total width (module ${(mmPerModule * 1000).toFixed(0)} µm).`);
  }

  const margin = Math.max(0, Number(opts.canvasMarginMm) || 0);
  const toX = (m: number) => (m - geom.originXModules + geom.quietLeft) * mmPerModule + margin;
  const toY = (m: number) => (m - geom.originYModules + geom.quietTop) * mmPerModule + margin;

  const W0 = geom.totalWidthModules * mmPerModule + 2 * margin;
  const H0 = geom.totalHeightModules * mmPerModule + 2 * margin;
  const rotation = normRotation(opts.rotation);
  const rot = rotationMapper(rotation, W0, H0);

  const bars: LayoutBar[] = geom.dark.map((r) => {
    const [ax, ay] = rot.map(toX(r.x), toY(r.y));
    const [bx, by] = rot.map(toX(r.x) + r.w * mmPerModule, toY(r.y) + r.h * mmPerModule);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
  });

  const texts: LayoutText[] = geom.text.map((t) => {
    const ux = toX(t.x), uy = toY(t.y); // baseline stored at box bottom in geometry
    const [x, y] = rot.map(ux, uy);
    return {
      x, y, ux, uy,
      text: t.text,
      fontSizeMm: t.fontSizeModules * mmPerModule,
      align: t.align,
      rotation,
    };
  });
  if (margin > 0) notes.push(`Canvas margin ${margin.toFixed(2)} mm added around the quiet zones.`);
  if (rotation) notes.push(`Artwork rotated ${rotation}° clockwise (exact axis swap — no resampling).`);

  return {
    mmPerModule,
    totalWidthMm: rot.W,
    totalHeightMm: rot.H,
    bars,
    texts,
    bgColor: geom.options.bgColor,
    fgColor: geom.options.fgColor,
    transparent: false,
    notes,
    rotation,
    marginMm: margin,
    transform: rot.map,
  };
}

/** v1.3: LayoutOptions from export settings (size + rotation + canvas). */
export function layoutOptionsFor(settings: ExportSettings): LayoutOptions {
  return {
    targetTotalWidthMm: settings.symbolWidthMm,
    magnificationPercent: settings.magnificationPercent,
    rotation: settings.rotation,
    canvasMarginMm: settings.canvasMarginMm,
  };
}

/** v1.3: effective colour mode (legacy cmyk flag honoured). */
export function colorModeOf(settings: ExportSettings): 'rgb' | 'cmyk' | 'grayscale' | 'monochrome' {
  if (settings.colorMode) return settings.colorMode;
  return settings.cmyk ? 'cmyk' : 'rgb';
}

/** v1.3: ITU-R BT.601 luminance of a #RRGGBB colour, 0..1. */
export function luminance01(hex: string): number {
  const c = hexToRgb01(hex);
  return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
}

/** v1.3: colour as written to RGB-only formats (SVG, raster) for a colour mode. */
export function displayHex(settings: ExportSettings, which: 'fg' | 'bg', hex: string): string {
  const mode = colorModeOf(settings);
  if (mode === 'grayscale') {
    const v = Math.round(luminance01(hex) * 255);
    const h = v.toString(16).padStart(2, '0');
    return `#${h}${h}${h}`;
  }
  if (mode === 'monochrome') {
    // Bars are always solid black and the background solid white in 1-bit artwork.
    return which === 'fg' ? '#000000' : '#ffffff';
  }
  return hex;
}

/** #RRGGBB → {r,g,b} 0..1 components; black on failure. */
export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { r: 0, g: 0, b: 0 };
  const v = parseInt(m[1], 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 };
}

/** Escape text for XML/SVG. */
export function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;');
}

/** Escape strings for PostScript/DXF (parentheses for PS strings). */
export function psEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** Physical size helpers for export settings. */
export function resolveLayoutOptions(settings: ExportSettings, geom: BarcodeGeometry): LayoutOptions {
  const out: LayoutOptions = {};
  if (settings.magnificationPercent !== undefined && settings.magnificationPercent > 0) {
    out.magnificationPercent = settings.magnificationPercent;
  } else if (settings.symbolWidthMm !== undefined && settings.symbolWidthMm > 0) {
    // The user sets the total artwork width (incl. quiet zones) — most intuitive.
    out.targetTotalWidthMm = settings.symbolWidthMm;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* v1.3: outlined text support (vector exporters)                      */
/* ------------------------------------------------------------------ */

/** One path command in final-frame millimetres (y down). */
export interface PathCmd {
  type: 'M' | 'L' | 'Q' | 'C' | 'Z';
  /** Flat coordinate list: M/L → [x,y]; Q → [x1,y1,x,y]; C → [x1,y1,x2,y2,x,y]; Z → []. */
  pts: number[];
}

/** Optional hooks the main-process exporter passes to vector writers. */
export interface VectorExtras {
  /** Returns glyph outlines for a text run (final frame, mm) or null when no font is available. */
  outline?: (t: LayoutText, layout: Layout) => PathCmd[] | null;
}

/** SVG path data for a command list. */
export function pathCmdsToSvg(cmds: PathCmd[], f: (n: number) => string): string {
  return cmds.map((c) => c.type + c.pts.map(f).join(' ')).join('');
}
