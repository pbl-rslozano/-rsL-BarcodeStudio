# rsL Barcode Studio — v1.3-free 2026 (build 20261130)

A free build of v1.3. Everything in v1.3, including the Batch Export Manager,
works as before. Two things changed.

## 1. License system removed

The free build has no license system at all:

- No activation, no license key check, no trial or free-use end date.
- No license chip in the app bar, no "FREE USAGE DUE — LICENSE REQUIRED"
  watermark on screen or on reports, and no Settings → License tab.
- No "License" command in the command palette and no "Licensed to" line in About.
- Removed code: `src/main/license.ts` (Ed25519 key check and public key), the
  `license-state` / `license-install` IPC calls, the preload bridge, the
  renderer chip, watermark and settings tab, their CSS, the `FREE_USE_UNTIL`
  date and the 10 license strings in all 18 language files.
- A `license.json` left in the app data folder by an older build is ignored.

## 2. Customer details switched off (feature flag)

Customer details are off in this build, behind one switch:
`src/shared/edition.ts` → `FEATURE_CUSTOMER_DETAILS = false`.

With the switch off:

- The customer chip and Company Logo slot are hidden from the app bar.
- The first-run wizard has 2 steps (language, your name), not 3.
- Settings → Identity shows only your display name and role; Settings → Data
  shows no recent-customers list.
- The command palette has no "Switch customer" command or customer list.
- The splash shows "rsL Barcode Studio" instead of the customer name.
- Verification reports have no customer logo or customer line (operator is kept).
- File names and report IDs no longer contain the customer code:
  `BarcodeStudio_<doc>_<date>` and `BS-VR-<date>-<time>`.

The customer code and any customer data already saved on a PC are kept, not
deleted. To bring the feature back, set the flag to `true` and rebuild.
That was checked: with the flag on, the chip, logo, 3-step wizard and
customer name return unchanged.

## Version label

`package.json` has `"rslEdition": "free"`, so the build stamp reads
**v1.3-free 2026 · build 20261130** in the title bar, status line, About,
reports and export metadata.

## Verification

- 130 of 130 automated tests pass (`Verification-v1.3-free/test-run.txt`).
- The real UI was driven headlessly from the packed `app.asar` with a clean
  profile: no license text anywhere, the customer UI hidden, the 2-step wizard,
  the settings tabs and the palette checked (`Verification-v1.3-free/ui/`).
- Batch Export Manager: one EAN-13 exported to all 9 formats (AI, SVG, PDF,
  EPS, DXF, PNG, JPEG, TIFF, BMP), all saved and read back, plus a CSV summary.

## Not changed

Symbology engines, validation, GS1 checks, exporters, Batch Export Manager,
languages, theme and the runtime (Electron 33.4.11).

## 3. Company confidentiality notice removed

The company confidentiality notice is removed from the status bar, About,
verification reports, the docs and all 18 language files.

## 4. Department credit line removed

The department credit line is removed from the
status bar, About and the report footer. The app still shows "by rsLozano"
in its brand block.

## Going back to v1.3

Close the app. In `rsL Barcode Studio\resources`, replace `app.asar` with the
one inside `app.asar.v1.3-backup.zip`.
