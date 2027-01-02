# Barcode Studio — v1.3-free 2026 (build 20261130)

A free build of v1.3. Everything in v1.3, including the Batch Export Manager,
works as before. Two things changed.

## Build 52: new app logo

- New logo: an atom whose nucleus is made of bars, in the app bar, splash, About and every icon. It turns into a barcode and back when the app starts, when you open About, and when you click it. In About you can also drag it round. Nothing moves when the computer is set to reduce motion.
- The name stays rsL Barcode Studio. The Windows program file now shows this name and logo in its details too.
- Projects, settings and updates work as before.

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

## GS1 fixes (build 20261213)

- Dates in AIs 11–17 accept day 00 ("end of month"), as GS1 allows. Impossible
  dates such as 31 February or 29 February in a non-leap year are rejected.
- Check digits inside GS1 data are verified (AIs 00, 01, 02, 253, 255, 402,
  410–417, 8003, 8017, 8018), with the correct digit named in the message.
- Text fields such as lot (10) and serial (21) accept only the GS1 character
  set 82; a space, #, $, @ and similar are named in the message.
- Brackets inside a value get a clear message (they cannot be encoded).
- Encoder errors no longer show raw "bwipp.GS1…" codes.
- AI names corrected: (00) is the SSCC, (400) the customer's purchase order
  number, (401) the GINC, and the 33nn–36nn measure AIs now carry their GS1
  titles (for example 330n = logistic weight, kg). 4-digit measure AIs that
  were not in the table, such as (3312), are now accepted.
- Verification report: the GS1 table has an AI / Value / Meaning header, and
  the Arabic report shows the AI names in Arabic.
- Batch verification report lists each code's GS1 elements; the Batch Export
  Manager summary has a new last CSV column `gs1_elements` and a
  `gs1Elements` list per record in the JSON.
- Report files older than a day are removed from the temp folder.
- The main process re-checks GS1 data from the editor before writing a file.
- 6 new tests (136 in total), including one that runs every GS1 test case
  through the bwip-js linter and expects the same verdict.

## Going back to v1.3

Close the app. In `rsL Barcode Studio\resources`, replace `app.asar` with the
one inside `app.asar.v1.3-backup.zip`.

## Approved-number check (build 20261222)

- **Verification report:** a new "Approved record check" section shows the product or
  variant, the approved number, its source and the result: Match, Does not match, Not
  checked or Cannot compare. A blank sign-off follows, with a line for the number scanned
  from the final pack artwork. Type the values in the Export dialog; they are cleared
  each time it opens. The simple batch report has a blank column and one sign-off.
- **Batch Export Manager:** new columns Variant, Approved number and Record source. A row
  whose number does not match, or whose approved number cannot be used, is blocked even
  when validation is off. Rows without one are exported as "not checked".
- **Import:** an approved-number column with an unknown heading now gives a warning;
  before, any such column was ignored silently.
- **Summary report:** four CSV columns were added at the end: variant, approved_number,
  approval_source, approval_check. JSON has the same data.

## Save before closing (build 20261223)

- Closing the window, New, Open and Recent projects now ask "Save before closing?" when
  there are unsaved changes, with Save, Don't save and Cancel. Before, the changes were
  lost without a warning.
- If the save is cancelled or fails, nothing is closed or replaced.
- A number typed in a property field but not yet applied counts as a change, and it is
  included when you save.
- A new, untouched project is no longer marked "Unsaved changes".

## English only until the translations are reviewed (build 20261223)

- The app and its reports are in English only. The other 17 languages, including the
  Arabic report, are switched off because their translations are not reviewed yet.
- The language button, the language step of the first-run setup, the language setting
  and the language command are hidden. If another language was selected before, the app
  opens in English.
- The translations are kept in the source. A language comes back when its file in
  `src/renderer/i18n` is marked "APPROVED" and the app is rebuilt.

## Linux version (build 20261223)

The free edition is now also packaged for 64-bit Linux: a `.deb` for Ubuntu, Debian
and Mint, and an AppImage for other distributions (`npm run dist:linux`).

- **Saved names on Linux:** the Linux save window does not add the file ending, so a
  project saved as `myproj` was hidden in the Open window. The app now adds it, and
  asks before replacing a file that already has the full name.
- **Reports on Linux** are written to `Documents/Barcode Studio Reports` and stay
  there. Ubuntu's default browser cannot read the temp folder used on Windows.
- Two labels in Settings and one folder hint no longer mention Windows on Linux. The
  Settings labels say "System" on both; Windows gets this with its next build.
- Tests: 176 of 176 pass.

## Sample numbers and readme (build 20261223)

- The UPC-A example shown in the app is now the dummy number 012345678905. The tests
  and samples no longer use numbers that belong to real products.
- The `README.txt` in the Windows installer describes the installer, not the old zip.

## Second-level check: GS1 link and registry (build 20261226)

- The export dialog has a new section for the verification report. Paste a GS1 link
  (for example `https://id.gs1.org/01/09520002000019`) and the app reads the product
  number from it, checks its check digit and compares it with the barcode.
- **Open in browser** opens the link, or Verified by GS1, the GS1 US database, UPCitemdb
  or Open Food Facts, in your own browser. For a UPC or EAN without a link, choose one
  of these. The barcode number is copied, ready to paste. The app itself stays offline.
- You record what the page shows: found and same product, found and different product,
  or not found, with the product and company name.
- The report shows one result. "Confirmed by registry lookup" needs a GS1 source, the
  same product and no failed comparison. A different number or product is "Problem
  found". Everything else is "Not confirmed" or "Not checked".
- Changing the link or the source clears the recorded result.

## Create from a GS1 link (build 20261231)

- New box at the top of the editor. Paste a product link and the app makes the barcode from
  the number in it: EAN-13, EAN-8, UPC-A or ITF-14, by the length of the number. If GS1-128
  or GS1 DataMatrix is already chosen, that type is kept and gets the batch and dates too.
- **Get product details** (full desktop app only) asks GS1 Saudi Arabia for the name, brand,
  company and size. The app goes online only when you press it and sends only the number.
- **Use these details** puts the name in the Batch Export Manager and the details in the
  verification report. You still record the registry result yourself.
