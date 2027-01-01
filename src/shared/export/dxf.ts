/**
 * DXF exporter (R12 ASCII — the most widely compatible DXF dialect).
 * Bars become closed LWPOLYLINE outlines on layer BARCODE; human-readable
 * text becomes TEXT entities on layer BARCODE_TEXT. Units are millimetres
 * ($INSUNITS=4). Y is flipped to CAD convention (origin bottom-left).
 *
 * Barcode geometry is exactly representable in DXF: bars are rectangles and
 * 2D modules are rectangles — no curves are involved, so the DXF output is
 * accurate (the "only if the library can represent it accurately" condition
 * in the product spec is met).
 */
import type { BarcodeGeometry, ExportSettings } from '../types';
import { buildLayout, layoutOptionsFor, type VectorExtras, type PathCmd } from './layout';
import { creatorString } from '../branding';

export function exportDxf(geom: BarcodeGeometry, settings: ExportSettings, extras: VectorExtras = {}): { data: string; notes: string[] } {
  const layout = buildLayout(geom, layoutOptionsFor(settings));
  const extraNotes: string[] = [];

  const W = layout.totalWidthMm;
  const H = layout.totalHeightMm;
  const L: string[] = [];
  const p = (code: number | string, value: string | number) => L.push(String(code), String(value));

  // ---- HEADER (minimal, R12-safe) ----
  p(999, creatorString()); // DXF comment
  p(0, 'SECTION');
  p(2, 'HEADER');
  p(9, '$INSUNITS'); p(70, 4); // 4 = millimetres
  p(9, '$MEASUREMENT'); p(70, 1); // metric
  p(9, '$EXTMIN'); p(10, 0); p(20, 0); p(30, 0);
  p(9, '$EXTMAX'); p(10, W.toFixed(6)); p(20, H.toFixed(6)); p(30, 0);
  p(0, 'ENDSEC');

  // ---- TABLES (layers) ----
  p(0, 'SECTION');
  p(2, 'TABLES');
  p(0, 'TABLE');
  p(2, 'LAYER');
  p(70, 2);
  layer(L, 'BARCODE', 7);        // white/black
  layer(L, 'BARCODE_TEXT', 7);
  p(0, 'ENDTAB');
  p(0, 'ENDSEC');

  // ---- ENTITIES ----
  p(0, 'SECTION');
  p(2, 'ENTITIES');

  if (!settings.transparentBackground) {
    // Background as a SOLID on layer BARCODE (CAD users can freeze it).
    solid(L, 'BARCODE', 0, 0, 0, W, 0, W, H, 0, H);
  }

  for (const b of layout.bars) {
    const y0 = H - (b.y + b.h); // flip to y-up
    const x1 = b.x + b.w;
    const y1 = y0 + b.h;
    polyline(L, 'BARCODE', 7, [
      [b.x, y0],
      [x1, y0],
      [x1, y1],
      [b.x, y1],
    ]);
  }

  // v1.3: outlined text → closed polylines (flattened glyph contours) on BARCODE_TEXT.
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
      for (const cmds of all) {
        for (const contour of flattenContours(cmds)) {
          if (contour.length >= 3) polyline(L, 'BARCODE_TEXT', 7, contour.map(([x, y]) => [x, H - y] as [number, number]));
        }
      }
      extraNotes.push('Human-readable text converted to outlined contours (closed polylines on layer BARCODE_TEXT; DXF R12 has no hatch fill).');
    } else {
      extraNotes.push('Outlined text was requested but the bundled font is unavailable — text was kept as TEXT entities.');
    }
  }

  for (const t of outlined ? [] : layout.texts) {
    const y = H - t.y; // baseline
    const h = t.fontSizeMm;
    // Alignment: 72 = horizontal (1=center, 2=right), 73 = vertical (2=middle? baseline default 0)
    const halign = t.align === 'center' ? 1 : t.align === 'right' ? 2 : 0;
    p(0, 'TEXT');
    p(8, 'BARCODE_TEXT');
    p(62, 7);
    if (halign === 0) {
      p(10, t.x.toFixed(6)); p(20, y.toFixed(6)); p(30, '0.0');
    } else {
      p(10, '0.0'); p(20, '0.0'); p(30, '0.0');
      p(11, t.x.toFixed(6)); p(21, y.toFixed(6)); p(31, '0.0');
    }
    p(40, h.toFixed(6));
    p(1, t.text);
    if (t.rotation) p(50, String(-t.rotation)); // DXF angles are counter-clockwise
    p(72, halign);
    p(73, 0);
    p(7, 'STANDARD');
  }

  p(0, 'ENDSEC');
  p(0, 'EOF');
  return {
    data: L.join('\r\n') + '\r\n',
    notes: [
      'DXF R12 ASCII with millimetre units; bars are exact closed polylines.',
      'Text uses CAD font rendering (STANDARD style); check appearance in your CAD tool.',
      ...layout.notes,
      ...extraNotes,
    ],
  };
}

/** v1.3: flatten M/L/Q/C/Z commands into closed polygon contours (mm). */
function flattenContours(cmds: PathCmd[]): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  let cur: Array<[number, number]> = [];
  let px = 0, py = 0;
  const STEPS = 8;
  for (const c of cmds) {
    const q = c.pts;
    if (c.type === 'M') { if (cur.length) out.push(cur); cur = [[q[0], q[1]]]; px = q[0]; py = q[1]; }
    else if (c.type === 'L') { cur.push([q[0], q[1]]); px = q[0]; py = q[1]; }
    else if (c.type === 'Q') {
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS, u = 1 - t;
        cur.push([u * u * px + 2 * u * t * q[0] + t * t * q[2], u * u * py + 2 * u * t * q[1] + t * t * q[3]]);
      }
      px = q[2]; py = q[3];
    } else if (c.type === 'C') {
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS, u = 1 - t;
        cur.push([
          u * u * u * px + 3 * u * u * t * q[0] + 3 * u * t * t * q[2] + t * t * t * q[4],
          u * u * u * py + 3 * u * u * t * q[1] + 3 * u * t * t * q[3] + t * t * t * q[5],
        ]);
      }
      px = q[4]; py = q[5];
    } else if (c.type === 'Z') { if (cur.length) out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  // Drop a duplicated closing vertex.
  for (const c of out) {
    const a = c[0], b = c[c.length - 1];
    if (c.length > 1 && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) c.pop();
  }
  return out;
}

function layer(L: string[], name: string, color: number) {
  const p = (code: number | string, value: string | number) => L.push(String(code), String(value));
  p(0, 'LAYER');
  p(2, name);
  p(70, 0);
  p(62, color);
  p(6, 'CONTINUOUS');
}

function polyline(L: string[], layerName: string, color: number, pts: Array<[number, number]>) {
  const p = (code: number | string, value: string | number) => L.push(String(code), String(value));
  p(0, 'POLYLINE');
  p(8, layerName);
  if (color !== 256) p(62, color);
  p(66, 1); // entities follow
  p(70, 1); // closed
  for (const [x, y] of pts) {
    p(0, 'VERTEX');
    p(8, layerName);
    p(10, x.toFixed(6));
    p(20, y.toFixed(6));
    p(30, '0.0');
  }
  p(0, 'SEQEND');
  p(8, layerName);
}

function solid(L: string[], layerName: string, color: number, ...corners: number[]) {
  const p = (code: number | string, value: string | number) => L.push(String(code), String(value));
  p(0, 'SOLID');
  p(8, layerName);
  if (color !== 256) p(62, color);
  const names = [10, 20, 11, 21, 12, 22, 13, 23];
  corners.forEach((v, i) => p(names[i], v.toFixed(6)));
}
