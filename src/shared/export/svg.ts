/**
 * SVG exporter. Exact geometry in millimetre user units; bars are crisp
 * rectangles with shape-rendering=crispEdges. Human-readable text is kept as
 * real <text> elements so the artwork stays editable in design tools.
 */
import type { BarcodeGeometry, ExportSettings } from '../types';
import { buildLayout, xmlEscape, layoutOptionsFor, displayHex, pathCmdsToSvg, type VectorExtras } from './layout';
import { creatorString } from '../branding';

export function exportSvg(geom: BarcodeGeometry, settings: ExportSettings, extras: VectorExtras = {}): { data: string; notes: string[] } {
  const layout = buildLayout(geom, layoutOptionsFor(settings));
  const fg = displayHex(settings, 'fg', layout.fgColor);
  const bg = displayHex(settings, 'bg', layout.bgColor);
  const notes = [...layout.notes];

  const w = fmt(layout.totalWidthMm);
  const h = fmt(layout.totalHeightMm);
  const parts: string[] = [];

  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${w}mm" height="${h}mm" ` +
      `viewBox="0 0 ${w} ${h}">`,
  );
  parts.push(`<title>${xmlEscape(titleFor(geom, settings))}</title>`);
  parts.push(
    `<desc>${xmlEscape(creatorString())} — ${xmlEscape(geom.symbology)} — data: ${xmlEscape(geom.encodedData)} — ` +
      `quiet zones ${geom.quietLeft} modules. Vector geometry is exact; do not scale below the minimum module size.</desc>`,
  );

  // Background (SVG keeps transparency by omitting the rect only when the user
  // chose a transparent background — for SVG we always keep the option).
  if (!settings.transparentBackground) {
    parts.push(`<rect id="background" x="0" y="0" width="${w}" height="${h}" fill="${bg}"/>`);
  }

  // Bars — one path for all dark shapes keeps the file compact and edges exact.
  const d = layout.bars
    .map((b) => `M${fmt(b.x)} ${fmt(b.y)}H${fmt(b.x + b.w)}V${fmt(b.y + b.h)}H${fmt(b.x)}Z`)
    .join('');
  parts.push(`<path d="${d}" id="bars" fill="${fg}" shape-rendering="crispEdges"/>`);

  // Human-readable text: editable <text> (default) or outlined glyph paths (v1.3).
  let outlined = false;
  if (layout.texts.length > 0 && settings.outlineText && extras.outline) {
    const paths: string[] = [];
    for (const t of layout.texts) {
      const cmds = extras.outline(t, layout);
      if (!cmds) { paths.length = 0; break; }
      paths.push(pathCmdsToSvg(cmds, fmt));
    }
    if (paths.length === layout.texts.length) {
      outlined = true;
      parts.push(`<path id="hri-outlined" d="${paths.join('')}" fill="${fg}"/>`);
      notes.push('Human-readable text converted to outlined paths (Liberation Sans) — no font needed to open the file.');
    } else {
      notes.push('Outlined text was requested but the bundled font is unavailable — text was kept editable.');
    }
  }
  if (layout.texts.length > 0 && !outlined) {
    parts.push(
      `<g id="hri" fill="${fg}" font-family="'OCR-B', 'Helvetica Neue', Helvetica, Arial, sans-serif" ` +
        `font-size="${fmt(layout.texts[0].fontSizeMm)}">`,
    );
    for (const t of layout.texts) {
      const anchor = t.align === 'center' ? 'middle' : t.align === 'right' ? 'end' : 'start';
      const rot = t.rotation ? ` transform="rotate(${t.rotation} ${fmt(t.x)} ${fmt(t.y)})"` : '';
      parts.push(`<text x="${fmt(t.x)}" y="${fmt(t.y)}" text-anchor="${anchor}"${rot}>${xmlEscape(t.text)}</text>`);
    }
    parts.push('</g>');
  }

  parts.push('</svg>');
  return { data: parts.join('\n'), notes };
}

function titleFor(geom: BarcodeGeometry, settings: ExportSettings): string {
  return `Barcode ${geom.symbology} — ${settings.fileName}`;
}

function fmt(n: number): string {
  // 6 significant decimals is far below print resolution; avoids float noise.
  return (Math.round(n * 1e6) / 1e6).toString();
}
