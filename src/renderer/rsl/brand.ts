/**
 * Brand layer: the rsL Barcode Studio logo and the brand block. The app has its
 * own identity; rsLozano is named as its owner. The customer layer
 * (logo/colours) is kept separate.
 */
import { APP_NAME, APP_AUTHOR, SHORT_VERSION, DISPLAY_VERSION, BUILD_ID } from '../../shared/branding';
import { LOGO_SMALL, logoSvg } from '../../shared/logo';

export const LOGO_LABEL = `${APP_NAME} logo`;

export const logoHtml = (cls = 'rsl-mono'): string => logoSvg(` class="${cls}" role="img" aria-label="${LOGO_LABEL}"`, { bold: cls === 'rsl-mono' ? LOGO_SMALL : 1 });

/**
 * Brand block: logo → app name → "by rsLozano" → build stamp.
 * Nothing goes between them, the build never comes first. dir=ltr in RTL too.
 */
export function brandBlockHtml(onLight = false): string {
  const full = `${APP_NAME} ${DISPLAY_VERSION} (build ${BUILD_ID})`;
  return `<div class="rsl-brand${onLight ? ' on-light' : ''}" dir="ltr">${logoHtml()}<div class="rsl-brand-text">` +
    `<strong class="rsl-name"><span class="rsl-app">${APP_NAME}</span></strong>` +
    `<span class="rsl-meta"><span class="rsl-by">by ${APP_AUTHOR}</span><span class="rsl-sep" aria-hidden="true"> · </span>` +
    `<span class="rsl-build" title="${full}">${SHORT_VERSION}<span class="rsl-build-full"> ${DISPLAY_VERSION.split(' ')[1]} · build ${BUILD_ID}</span></span></span>` +
    `</div></div>`;
}
