/**
 * Makes the 2D logo react: it tilts towards the pointer, and a click turns the
 * atom into a barcode and back. Decoration only, so it is not a keyboard stop. At
 * rest the artwork is unchanged, and nothing moves under reduced motion.
 */
import { LOGO_SMALL, logoBody, logoPlay } from '../../shared/logo';

const MAX_TILT = 18; // degrees; the logo is small, so less would not show
const PLAY_MS = 4500;
const playing = new WeakSet<Element>();

function play(logo: Element): void {
  if (playing.has(logo)) return;
  playing.add(logo);
  const t0 = performance.now();
  const tick = (now: number) => {
    const u = Math.min(1, Math.max(0, (now - t0) / PLAY_MS));
    logo.innerHTML = logoBody({ ...(u < 1 ? logoPlay(u) : {}), bold: LOGO_SMALL });
    if (u < 1 && logo.isConnected) requestAnimationFrame(tick); else playing.delete(logo);
  };
  requestAnimationFrame(tick);
}

export function wireLogo(reducedMotion: () => boolean): void {
  let tilted: SVGElement | null = null;
  const rest = () => { tilted?.style.removeProperty('transform'); tilted = null; };

  document.addEventListener('pointermove', (e) => {
    const block = (e.target as Element | null)?.closest?.('.rsl-brand');
    const logo = block?.querySelector<SVGElement>('.rsl-mono') ?? null;
    if (logo !== tilted) rest();
    if (!block || !logo || reducedMotion()) { rest(); return; }
    const r = block.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 2 - 1;
    const y = ((e.clientY - r.top) / r.height) * 2 - 1;
    logo.style.transform = `perspective(160px) rotateX(${(-y * MAX_TILT).toFixed(1)}deg) rotateY(${(x * MAX_TILT).toFixed(1)}deg) scale(1.1)`;
    tilted = logo;
  });
  document.documentElement.addEventListener('pointerleave', rest);

  document.addEventListener('click', (e) => {
    const logo = (e.target as Element | null)?.closest?.('.rsl-mono');
    if (!logo || reducedMotion()) return;
    play(logo);
  });
}
