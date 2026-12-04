/**
 * Build edition switches (v1.3-free).
 *
 * The free build has NO license system: no activation, key check, trial date,
 * chip, watermark or "license required" text. That code was removed, not hidden.
 *
 * Customer details (Customer Name Recall: customer chip, Company Logo slot,
 * customer step in the first-run wizard, customer form in Settings, recent
 * customers, customer header on reports, customer code in file names and
 * report IDs) are switched OFF in this build by the flag below. The code and
 * any stored customer data are kept, so setting the flag to `true` and
 * rebuilding brings the feature back unchanged.
 */
export const EDITION = 'free' as const;
export const FEATURE_CUSTOMER_DETAILS = false;
