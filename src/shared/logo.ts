/**
 * The rsL Barcode Studio logo: an atom whose nucleus is made of bars. Its orbits, dots and
 * nucleus can straighten into a barcode. This is the one source for the app bar,
 * splash, About and every icon file: original artwork, drawn here in code.
 * After a change run `npm run build && npm run gen:icon`.
 */
export const LOGO_SIZE = 256;
export const LOGO_DISC = { c: 128, r: 122, rim: 6, color: '#0D1B3D', rimColor: '#2F6BFF' };
/** Line weight for the small logo in the app bar. */
export const LOGO_SMALL = 1.4;
const LINE = '#F2F6FF', DOT = '#39C6FF', SCAN = '#FF3B4E';
const C = LOGO_DISC.c, TOP = 70, BOTTOM = 186;

/** m: 0 = atom, 1 = barcode. turn: how far the dots are round their orbits. scan: 0..1 down the bars, -1 = none. */
export interface LogoFrame { m?: number; turn?: number; scan?: number; bold?: number }
export type LogoPoint = [x: number, y: number];
export type LogoShape =
  | { kind: 'line'; points: LogoPoint[]; width: number; color: string }
  | { kind: 'dot' | 'nucleus' | 'scan'; x: number; y: number; w: number; h: number; r: number; color: string; opacity: number };

interface Orbit { tilt: number; rx: number; ry: number; width: number }
const ORBITS: Orbit[] = [{ tilt: 33, rx: 98, ry: 41, width: 7 }, { tilt: 147, rx: 98, ry: 41, width: 11 }];
const DOTS = [
  { orbit: 0, r: 13, turns: 1, start: 0.02 },
  { orbit: 1, r: 17, turns: -1, start: 0.04 },
  { orbit: 0, r: 10, turns: 1, start: 0.56 },
];
const NUCLEUS = [{ x: -25, w: 6, h: 26 }, { x: -13, w: 10, h: 42 }, { x: 0, w: 6, h: 54 }, { x: 12, w: 9, h: 42 }, { x: 25, w: 6, h: 26 }];
/** The barcode, left to right: what each bar is made of, its width and the gap after it. */
const BARS: { from: 'half' | 'dot' | 'nucleus'; i: number; second?: boolean; w: number; gap: number }[] = [
  { from: 'half', i: 0, w: 5, gap: 5 }, { from: 'dot', i: 0, w: 12, gap: 7 }, { from: 'half', i: 1, w: 5, gap: 5 },
  { from: 'nucleus', i: 0, w: 8, gap: 9 }, { from: 'nucleus', i: 1, w: 5, gap: 5 }, { from: 'dot', i: 1, w: 14, gap: 6 },
  { from: 'nucleus', i: 2, w: 8, gap: 5 }, { from: 'nucleus', i: 3, w: 5, gap: 8 }, { from: 'nucleus', i: 4, w: 11, gap: 5 },
  { from: 'half', i: 1, second: true, w: 5, gap: 7 }, { from: 'dot', i: 2, w: 8, gap: 5 }, { from: 'half', i: 0, second: true, w: 5, gap: 0 },
];
const WIDTH = BARS.reduce((sum, b) => sum + b.w + b.gap, 0);

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixColor = (a: string, b: string, t: number) => '#' + [1, 3, 5]
  .map((i) => Math.round(mix(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t)).toString(16).padStart(2, '0')).join('');
const onOrbit = ({ tilt, rx, ry }: Orbit, t: number): LogoPoint => {
  const a = t * 2 * Math.PI, r = tilt * Math.PI / 180, x = rx * Math.cos(a), y = ry * Math.sin(a);
  return [C + x * Math.cos(r) - y * Math.sin(r), C + x * Math.sin(r) + y * Math.cos(r)];
};

/** Everything on the disc for one frame: always the same number of shapes, in the same order, the scan line last. */
export function logoShapes({ m = 0, turn = 0, scan = -1, bold = 1 }: LogoFrame = {}): LogoShape[] {
  const thick = 1 + (bold - 1) / 2; // dots and nucleus grow less than lines do
  let left = C - WIDTH / 2;
  const shapes = BARS.map((bar, k): LogoShape => {
    const x = left + bar.w / 2;
    left += bar.w + bar.gap;
    const s = clamp(m * 1.3 - 0.3 * k / (BARS.length - 1)), t = s * s * (3 - 2 * s); // the left bars arrive first
    if (bar.from === 'half') {
      const orbit = ORBITS[bar.i];
      const down = onOrbit(orbit, 0)[1] < onOrbit(orbit, 0.5)[1];
      const points = Array.from({ length: 41 }, (_, j): LogoPoint => {
        const u = j / 40, p = onOrbit(orbit, bar.second ? 1.004 - 0.508 * u : 0.508 * u - 0.004); // the halves overlap a little
        return [mix(p[0], x, t), mix(p[1], down ? mix(TOP, BOTTOM, u) : mix(BOTTOM, TOP, u), t)];
      });
      return { kind: 'line', points, width: mix(orbit.width * bold, bar.w, t), color: LINE };
    }
    let from: { x: number; y: number; w: number; h: number; r: number };
    if (bar.from === 'dot') {
      const d = DOTS[bar.i], [px, py] = onOrbit(ORBITS[d.orbit], d.start + turn * d.turns), r = d.r * thick;
      from = { x: px, y: py, w: 2 * r, h: 2 * r, r };
    } else {
      const n = NUCLEUS[bar.i];
      from = { x: C + n.x, y: C, w: n.w * thick, h: n.h, r: 2 };
    }
    const w = mix(from.w, bar.w, t);
    return {
      kind: bar.from, x: mix(from.x, x, t), y: mix(from.y, C, t), w, h: mix(from.h, BOTTOM - TOP, t), r: Math.min(mix(from.r, 0, t), w / 2),
      color: mixColor(bar.from === 'dot' ? DOT : SCAN, LINE, t), opacity: 1,
    };
  });
  const order = { line: 0, nucleus: 1, dot: 2, scan: 3 };
  return [
    ...shapes.sort((a, b) => order[a.kind] - order[b.kind]),
    { kind: 'scan', x: C, y: mix(TOP - 4, BOTTOM + 4, clamp(scan)), w: 188, h: 5, r: 2.5, color: SCAN, opacity: scan < 0 ? 0 : clamp(Math.min(scan, 1 - scan) * 8) },
  ];
}

/** The animation, u 0..1: the atom folds into bars, a scan line passes, and it opens again. Ends as it began. */
export function logoPlay(u: number): LogoFrame {
  const part = (a: number, b: number) => clamp((u - a) / (b - a));
  return { m: part(0.03, 0.28) - part(0.72, 0.97), turn: u, scan: u > 0.33 && u < 0.67 ? part(0.33, 0.67) : -1 };
}

const n = (v: number) => String(Math.round(v * 10) / 10);
/** Logo artwork without the disc (Android foreground). */
export const logoParts = (frame?: LogoFrame): string => logoShapes(frame).map((s) => {
  if (s.kind === 'line') return `<path d="M${s.points.map((p) => `${n(p[0])} ${n(p[1])}`).join('L')}" fill="none" stroke="${s.color}" stroke-width="${n(s.width)}" stroke-linejoin="round"/>`;
  if (!s.opacity) return '';
  return `<rect x="${n(s.x - s.w / 2)}" y="${n(s.y - s.h / 2)}" width="${n(s.w)}" height="${n(s.h)}" rx="${n(s.r)}" fill="${s.color}"${s.opacity < 1 ? ` opacity="${n(s.opacity)}"` : ''}/>`;
}).join('');

/** Everything inside the logo's <svg>. */
export const logoBody = (frame?: LogoFrame): string => {
  const { c, r, rim, color, rimColor } = LOGO_DISC;
  return `<circle cx="${c}" cy="${c}" r="${r - 1}" fill="${color}"/><circle cx="${c}" cy="${c}" r="${r - rim / 2}" fill="none" stroke="${rimColor}" stroke-width="${rim}"/>${logoParts(frame)}`;
};

/** Complete logo as an SVG element. */
export const logoSvg = (attrs = '', frame?: LogoFrame): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_SIZE} ${LOGO_SIZE}"${attrs}>${logoBody(frame)}</svg>`;
