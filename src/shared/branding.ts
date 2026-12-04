/**
 * Application branding (rsL App Identity System): re-exports the generated
 * build identity. The brand order is always monogram → "rsL Barcode Studio"
 * → "by rsLozano" → build stamp.
 */
export {
  APP_NAME, APP_CODE, APP_VERSION, DISPLAY_VERSION, SHORT_VERSION,
  BUILD_NUMBER, BUILD_ID, BUILT_AT, APP_AUTHOR, CONTACT_EMAIL,
  buildStamp, poweredBy, creatorString,
} from '../generated/build-info';
