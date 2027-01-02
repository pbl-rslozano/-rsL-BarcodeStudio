/**
 * GENERATED FILE — do not edit. Regenerated on every build by scripts/bump-build.js.
 */
export const APP_NAME = 'rsL Barcode Studio';
export const APP_CODE = 'BarcodeStudio';
export const APP_VERSION = "1.3.0";
export const DISPLAY_VERSION = "v1.3-free 2027";
export const SHORT_VERSION = "v1.3-free";
export const BUILD_NUMBER = 52;
export const BUILD_ID = "20270102.52";
export const BUILT_AT = "2027-01-02T07:09:05.501Z";
export const APP_AUTHOR = "rsLozano";
export const CONTACT_EMAIL = 'rslozano@gmail.com';

/** Build stamp, always shown after the brand: "v1.3 2026 · build 20261226.47". */
export function buildStamp(): string {
  return `${DISPLAY_VERSION} · build ${BUILD_ID}`;
}

/** "rsL Barcode Studio by rsLozano · v1.2 2026 · build …" (footers, reports). */
export function poweredBy(): string {
  return `${APP_NAME} by ${APP_AUTHOR} · ${buildStamp()}`;
}

/** Full creator string used in export metadata. */
export function creatorString(): string {
  return `${APP_NAME} ${DISPLAY_VERSION} (build ${BUILD_ID}) — created by ${APP_AUTHOR}`;
}
