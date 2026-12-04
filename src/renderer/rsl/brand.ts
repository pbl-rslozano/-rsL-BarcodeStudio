/**
 * rsL brand layer — monogram (exact canonical paths, never redrawn) and the
 * brand block. The customer layer (logo/colours) is kept separate.
 */
import { APP_NAME, SHORT_VERSION, DISPLAY_VERSION, BUILD_ID } from '../../shared/branding';

let gradSeq = 0;

/** Canonical rsL monogram SVG; each copy gets a unique gradient id. */
export function monogramSvg(cls = 'rsl-mono', label = 'rsLozano monogram'): string {
  const id = `rslg${++gradSeq}`;
  return `<svg class="${cls}" viewBox="0 0 420 330" role="img" aria-label="${label}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0755F5"/><stop offset="1" stop-color="#7524F4"/></linearGradient></defs><g transform="translate(40 40)"><g fill="url(#${id})"><path d="M0 250V112C0 69 27 42 70 42H172V85H70C52 85 43 96 43 114V250Z"/><path d="M69 129C69 115 79 107 92 107H124C166 107 193 137 193 179C193 222 167 250 124 250H69V207H122C140 207 150 197 150 179C150 161 140 150 122 150H92C79 150 69 143 69 129Z"/><path d="M199 0H245V160L199 114Z"/><path d="M199 177H245V207H340V250H244C215 250 199 234 199 205Z"/></g><path fill="#00D9F5" d="M147 120H190L236 165H193Z"/></g></svg>`;
}

/** Monogram path data for 3D extrusion: [d, isAccent]. */
export const MONOGRAM_PATHS: Array<[string, boolean]> = [
  ['M0 250V112C0 69 27 42 70 42H172V85H70C52 85 43 96 43 114V250Z', false],
  ['M69 129C69 115 79 107 92 107H124C166 107 193 137 193 179C193 222 167 250 124 250H69V207H122C140 207 150 197 150 179C150 161 140 150 122 150H92C79 150 69 143 69 129Z', false],
  ['M199 0H245V160L199 114Z', false],
  ['M199 177H245V207H340V250H244C215 250 199 234 199 205Z', false],
  ['M147 120H190L236 165H193Z', true],
];

/**
 * Canonical brand block: monogram → "rsL <App>" → "by rsLozano" → build stamp.
 * Nothing goes between them, the build never comes first. dir=ltr in RTL too.
 */
export function brandBlockHtml(onLight = false): string {
  const full = `${APP_NAME} ${DISPLAY_VERSION} (build ${BUILD_ID})`;
  return `<div class="rsl-brand${onLight ? ' on-light' : ''}" dir="ltr">${monogramSvg()}<div class="rsl-brand-text">` +
    `<strong class="rsl-name"><span class="rsl-r">rsL</span> <span class="rsl-app">${APP_NAME}</span></strong>` +
    `<span class="rsl-meta"><span class="rsl-by">by rsLozano</span><span class="rsl-sep" aria-hidden="true"> · </span>` +
    `<span class="rsl-build" title="${full}">${SHORT_VERSION}<span class="rsl-build-full"> ${DISPLAY_VERSION.split(' ')[1]} · build ${BUILD_ID}</span></span></span>` +
    `</div></div>`;
}
