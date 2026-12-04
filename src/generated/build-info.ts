/**
 * GENERATED FILE — do not edit. Regenerated on every build by scripts/bump-build.js.
 */
export const APP_NAME = 'Barcode Studio';
export const APP_CODE = 'BarcodeStudio';
export const APP_VERSION = "1.3.0";
export const DISPLAY_VERSION = "v1.3-free 2026";
export const SHORT_VERSION = "v1.3-free";
export const BUILD_NUMBER = 34;
export const BUILD_ID = "20261130";
export const BUILT_AT = "2026-12-04T06:59:52.765Z";
export const APP_AUTHOR = "rsLozano";
export const CONTACT_EMAIL = 'rslozano@gmail.com';

/** rsL build stamp, always shown after the brand: "v1.2 2026 · build 20261101.4". */
export function buildStamp(): string {
  return `${DISPLAY_VERSION} · build ${BUILD_ID}`;
}

/** "Powered by rsL Barcode Studio · v1.2 2026 · build …" (footers, reports). */
export function poweredBy(): string {
  return `Powered by rsL ${APP_NAME} · ${buildStamp()}`;
}

/** Full creator string used in export metadata. */
export function creatorString(): string {
  return `rsL ${APP_NAME} ${DISPLAY_VERSION} (build ${BUILD_ID} #${BUILD_NUMBER}) — created by ${APP_AUTHOR}`;
}
