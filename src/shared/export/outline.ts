/**
 * v1.3 — outlined human-readable text for vector exports (main process only).
 *
 * Glyph outlines come from the bundled Liberation Sans (SIL OFL 1.1, metric-
 * compatible with Helvetica/Arial — the same face the raster writer uses).
 * The run is laid out in the un-rotated artwork frame, then every point goes
 * through the layout's rotation mapper, so outlines rotate with the bars.
 * TrueType quadratic segments are converted exactly to cubic Béziers, so the
 * output only contains M / L / C / Z commands.
 */
import { loadFont } from './raster';
import type { Layout, LayoutText, PathCmd, VectorExtras } from './layout';

export function outlineText(t: LayoutText, layout: Layout): PathCmd[] | null {
  const font = loadFont();
  if (!font) return null;
  const size = t.fontSizeMm;
  let x = t.ux;
  const adv = font.getAdvanceWidth(t.text, size);
  if (t.align === 'center') x -= adv / 2;
  else if (t.align === 'right') x -= adv;
  const p = font.getPath(t.text, x, t.uy, size);
  const map = layout.transform;
  const out: PathCmd[] = [];
  let cx = 0, cy = 0;
  for (const c of p.commands) {
    if (c.type === 'M' || c.type === 'L') {
      const [X, Y] = map(c.x!, c.y!);
      out.push({ type: c.type, pts: [X, Y] });
      cx = c.x!; cy = c.y!;
    } else if (c.type === 'Q') {
      // Exact degree elevation: quadratic (p0, q1, p) → cubic (p0, c1, c2, p).
      const c1x = cx + (2 / 3) * (c.x1! - cx), c1y = cy + (2 / 3) * (c.y1! - cy);
      const c2x = c.x! + (2 / 3) * (c.x1! - c.x!), c2y = c.y! + (2 / 3) * (c.y1! - c.y!);
      const a = map(c1x, c1y), b = map(c2x, c2y), e = map(c.x!, c.y!);
      out.push({ type: 'C', pts: [a[0], a[1], b[0], b[1], e[0], e[1]] });
      cx = c.x!; cy = c.y!;
    } else if (c.type === 'C') {
      const a = map(c.x1!, c.y1!), b = map(c.x2!, c.y2!), e = map(c.x!, c.y!);
      out.push({ type: 'C', pts: [a[0], a[1], b[0], b[1], e[0], e[1]] });
      cx = c.x!; cy = c.y!;
    } else if (c.type === 'Z') {
      out.push({ type: 'Z', pts: [] });
    }
  }
  return out;
}

export const VECTOR_EXTRAS: VectorExtras = { outline: outlineText };
