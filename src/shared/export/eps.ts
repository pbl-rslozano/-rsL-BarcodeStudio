/**
 * EPS exporter (EPSF-3.0). Exact PostScript rectangles; text set in
 * Helvetica with real text operators (editable in prepress workflows).
 */
import type { BarcodeGeometry, ExportSettings } from '../types';
import { buildLayout, hexToRgb01, psEscape, layoutOptionsFor, colorModeOf, luminance01, type VectorExtras, type PathCmd } from './layout';
import { creatorString } from '../branding';

const MM_TO_PT = 72 / 25.4;

/** setrgbcolor, or setcmykcolor when the export asks for CMYK (v1.2). */
function colorOp(settings: ExportSettings, which: 'fg' | 'bg', rgb01: { r: number; g: number; b: number }): string {
  const mode = colorModeOf(settings);
  if (mode === 'grayscale') return `${n(0.299 * rgb01.r + 0.587 * rgb01.g + 0.114 * rgb01.b)} setgray`;
  if (mode === 'monochrome') return `${which === 'fg' ? 0 : 1} setgray`;
  if (mode === 'cmyk') {
    const v = (which === 'fg' ? settings.cmykFg : settings.cmykBg) ?? (which === 'fg' ? [0, 0, 0, 100] : [0, 0, 0, 0]);
    const k = (x: number) => (Math.min(100, Math.max(0, Number(x) || 0)) / 100).toFixed(4);
    return `${k(v[0])} ${k(v[1])} ${k(v[2])} ${k(v[3])} setcmykcolor`;
  }
  return `${c(rgb01)} setrgbcolor`;
}

export function exportEps(geom: BarcodeGeometry, settings: ExportSettings, extras: VectorExtras = {}): { data: string; notes: string[] } {
  const layout = buildLayout(geom, layoutOptionsFor(settings));
  const notes = [...layout.notes];
  void luminance01;

  const W = layout.totalWidthMm * MM_TO_PT;
  const H = layout.totalHeightMm * MM_TO_PT;
  const bg = hexToRgb01(layout.bgColor);
  const fg = hexToRgb01(layout.fgColor);
  const date = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');

  const L: string[] = [];
  L.push('%!PS-Adobe-3.0 EPSF-3.0');
  L.push(`%%Creator: ${creatorString()}`);
  L.push(`%%Title: (${settings.fileName})`);
  L.push(`%%CreationDate: ${date}`);
  L.push(`%%BoundingBox: 0 0 ${Math.round(W)} ${Math.round(H)}`);
  L.push(`%%HiResBoundingBox: 0 0 ${n(W)} ${n(H)}`);
  L.push(`%%DocumentData: Clean7Bit`);
  L.push(`%%LanguageLevel: 2`);
  L.push(`%%Pages: 1`);
  L.push(`%%EndComments`);
  L.push(`%%Page: 1 1`);
  L.push(`gsave`);

  // Background
  if (!settings.transparentBackground) {
    L.push(colorOp(settings, 'bg', bg));
    L.push(`0 0 ${n(W)} ${n(H)} rectfill`);
  }

  // Bars (y-down → PostScript y-up)
  L.push(colorOp(settings, 'fg', fg));
  for (const b of layout.bars) {
    const y = H - (b.y + b.h) * MM_TO_PT;
    L.push(`${n(b.x * MM_TO_PT)} ${n(y)} ${n(b.w * MM_TO_PT)} ${n(b.h * MM_TO_PT)} rectfill`);
  }

  // v1.3: outlined text (filled glyph paths, no font dependency).
  let outlined = false;
  if (layout.texts.length > 0 && settings.outlineText && extras.outline) {
    const all: PathCmd[][] = [];
    for (const t of layout.texts) {
      const cmds = extras.outline(t, layout);
      if (!cmds) { all.length = 0; break; }
      all.push(cmds);
    }
    if (all.length === layout.texts.length) {
      outlined = true;
      L.push('% HRI outlined (Liberation Sans glyph paths)');
      L.push(colorOp(settings, 'fg', fg));
      for (const cmds of all) {
        L.push('newpath');
        for (const c of cmds) {
          const q = c.pts.map((v, i) => n(i % 2 === 0 ? v * MM_TO_PT : H - v * MM_TO_PT));
          if (c.type === 'M') L.push(`${q[0]} ${q[1]} moveto`);
          else if (c.type === 'L') L.push(`${q[0]} ${q[1]} lineto`);
          else if (c.type === 'C') L.push(`${q.join(' ')} curveto`);
          else if (c.type === 'Q') L.push(`${q[2]} ${q[3]} lineto`); // opentype TrueType quads are converted to cubics upstream; fallback
          else if (c.type === 'Z') L.push('closepath');
        }
        L.push('fill');
      }
      notes.push('Human-readable text converted to outlined paths (Liberation Sans) — no font needed.');
    } else {
      notes.push('Outlined text was requested but the bundled font is unavailable — text was kept editable.');
    }
  }

  // Text — Helvetica, exact baseline placement, centered via stringwidth.
  if (layout.texts.length > 0 && !outlined) {
    L.push(`/Helvetica findfont ${n(layout.texts[0].fontSizeMm * MM_TO_PT)} scalefont setfont`);
    L.push(colorOp(settings, 'fg', fg));
    for (const t of layout.texts) {
      const y = H - t.y * MM_TO_PT; // baseline
      const esc = psEscape(t.text);
      const x = n(t.x * MM_TO_PT);
      const shift = t.align === 'center' ? ' dup stringwidth pop 2 div neg 0 rmoveto' : t.align === 'right' ? ' dup stringwidth pop neg 0 rmoveto' : '';
      if (t.rotation) {
        L.push(`gsave ${x} ${n(y)} translate ${-t.rotation} rotate 0 0 moveto (${esc})${shift} show grestore`);
      } else {
        L.push(`${x} ${n(y)} moveto (${esc})${shift} show`);
      }
    }
  }

  L.push(`grestore`);
  L.push(`showpage`);
  L.push(`%%EOF`);
  return { data: L.join('\n'), notes };
}

function c(rgb: { r: number; g: number; b: number }): string {
  return `${n(rgb.r)} ${n(rgb.g)} ${n(rgb.b)}`;
}

function n(v: number): string {
  return (Math.round(v * 1e4) / 1e4).toString();
}
