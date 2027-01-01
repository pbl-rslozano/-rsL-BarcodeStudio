# Known limitations

This file is the Stage-8 deliverable: an honest list of what the application
does, does not, and cannot guarantee. Everything here was verified during the
build (see `verification-summary.json` and the session verification report).

## Verification is software-only

The built-in verification renders the symbol at high resolution and decodes it
with the ZXing engine (pure software). This proves the symbol encodes the
intended data with correct structure (check digits, FNC1 placement, parity,
guard patterns). It does **not** replace:

- printing a physical sample on the actual substrate (ink spread, dot gain,
  colour, material), and
- testing that print with the real scanners in the real environment.

GS1 explicitly requires physical print-quality verification (ISO/IEC
15416 / 15426 grade) for retail marks. Treat the software result as a
pre-press sanity check, not a compliance certificate.

## .AI export (Illustrator-compatible PDF workflow)

- The `.ai` file is a purpose-built PDF (PDF 1.7, exact artwork MediaBox,
  editable vector paths, real text, AI workflow markers, no object streams).
  This is the same PDF-based structure Illustrator itself uses for
  "PDF-compatible" .ai files, and it is **not** a renamed generic file.
- Verified in this environment: valid per `qpdf --check`, parsed and rendered
  by poppler (`pdfinfo`, `pdftoppm`) and Ghostscript 10, re-parsed by pdf-lib.
- **Adobe Illustrator itself was not available in the build environment**, so
  the final Illustrator spot-check (open → select paths → edit text) must be
  done once on a machine with Illustrator. EPS and SVG are reliable fallbacks
  and open in Illustrator via their native importers.
- Illustrator-private data (layer history, native AI operators) is not
  embedded. Re-saving from Illustrator restores full native features.

## Human-readable text

- Raster exports and the PDF/EPS render HRI text in **Liberation Sans**
  (SIL OFL 1.1), metrically compatible with Arial/Helvetica. GS1 recommends
  OCR-B for EAN/UPC HRI; OCR-B could not be bundled because no redistribution-
  clean version was available offline. The text content, position and guard
  extensions follow the layout rules; the typeface differs. SVG keeps text as
  editable `<text>` elements.
- DXF writes text as TEXT entities in the STANDARD style; the exact appearance
  depends on the CAD font used by the viewer.

## GS1 coverage

- The AI table is a curated subset of GS1 General Specifications 24.0 (the
  common logistics/retail/healthcare AIs, measure AIs 31nn–36nn, amount AIs
  390n/392n, internal 90–99). Other registered AIs are rejected with a clear
  error rather than silently encoded.
- GS1 Digital Link URIs (on QR/GS1 DataMatrix) are not parsed; encode them as
  ordinary QR content.
- GS1 checks match the bwip-js GS1 linter for the supported AIs: exact or
  maximum length, digits-only fields, mod-10 check digits in AIs 00, 01, 02,
  253, 255, 402, 410–417, 8003, 8017 and 8018, real calendar dates (leap years;
  day 00 = end of month) and the GS1 character set 82 for text fields.
- A value cannot contain "(" or ")" even though character set 82 allows them:
  brackets mark AIs in the input, and the bundled encoder (bwip-js) cannot
  take them inside a value. The app says so instead of encoding the wrong AI.

## Symbology options

- Code 39: full-ASCII (Extended Code 39) is not offered — the standard
  43-character set only.
- PDF417: no macro-PDF417, no Truncated PDF417, no GS1-flavoured PDF417.
- Data Matrix: ECC 200 only (square and rectangular sizes), no structured
  append.
- ITF-14: bearer bars use the application-standard 3:1 wide-element ratio;
  interleaved-2-of-5 at other ratios is not exposed.
- UPC-E: input as 6/7/8 digits; the check digit is computed from the expanded
  UPC-A. Compression from UPC-A to UPC-E exists internally but is not exposed
  as a conversion tool.

## Raster specifics

- Bars always land on whole-pixel module boundaries; when the requested DPI
  does not divide the module evenly, the module size is snapped (the note is
  shown in the export result). Physical size therefore changes by up to half
  a pixel per side.
- JPEG export always uses a solid background (JPEG has no alpha channel) and
  the app warns that compression blurs edges.
- TIFF is baseline RGB/RGBA with PackBits compression and X/Y resolution
  tags — compatible with all mainstream viewers and RIPs.

## Platform

- Windows 10/11 x64 (NSIS installer or portable build) is the target; the
  application also runs on Linux/macOS from source because Electron is
  cross-platform, but Windows packaging is what is configured and tested.
- The build is unsigned by design (no certificate in this project), so
  SmartScreen shows a one-time warning.

## Verification infrastructure

- Decode verification uses @zxing/library 0.21.x with three runtime patches
  for its UPC-E port (decodeMiddle return shape, checksum path, end-guard
  pattern). Other symbologies use the library unmodified.
- Round-trip results for all 12 symbologies are in
  `verification-summary.json`; each sample was also opened/rendered with
  Ghostscript and poppler (vector formats) and structurally validated
  (PNG/TIFF/JPEG headers, DXF sections, SVG XML parse).

## v1.1.0 additions — extended symbology coverage, batch, size profiles

### Decode-verification coverage (honest split)

The verification engine (ZXing) has software decoders for a subset of the 38
symbologies. Decode verification runs for: EAN-13/8, UPC-A/E, ISBN, ISSN,
Code 128, GS1-128, Code 39, ITF-14, EAN-14, SSCC-18, GS1 DataBar
Omnidirectional and Stacked, Code 93, Codabar (incl. rationalized),
Interleaved 2 of 5, QR Code, Data Matrix, GS1 DataMatrix, PDF417, Aztec.

For the remaining types the app reports **structural verification** (the
standards engine enforced charset, length and internal check characters; no
independent software decode was performed): Code 11, Standard 2 of 5,
Matrix 2 of 5, MSI Plessey, Code 16K, Code 32, Deutsche Post Identcode and
Leitcode, Pharmacode (one and two track), POSTNET, PLANET, Royal Mail RM4SCC,
GS1 DataBar Limited and GS1 DataBar Expanded (the bundled ZXing port cannot
decode these two). This is shown explicitly in the export result and in the
verification report — never presented as a successful decode.

### New-symbology notes

- EAN-14 / SSCC-18 / GS1 DataBar Omnidirectional/Stacked/Limited are encoded
  as their GS1 carrier forms — AI (01) GTIN-14, AI (00) SSCC — with the
  check digit validated per GS1 mod-10. DataBar composite (2D) components are
  not supported; DataBar Limited accepts indicator digits 0/1 only.
- ISBN is rendered as its Bookland EAN-13 (prefix 978/979); ISBN-10 input is
  converted automatically. The "ISBN …"/"ISSN …" line above the bars uses the
  text as entered; full ISBN hyphenation tables (registration groups) are not
  applied. The ISSN issue sequence is fixed at "00" in this version.
- Codabar and "Codabar (rationalized)" share the same encoder; the
  rationalized variant requests the standardised 2:1 element ratio. Codabar
  requires A–D start/stop characters (the app explains this instead of adding
  them silently).
- POSTNET/PLANET/RM4SCC render with the encoder's own 4-state geometry
  (normalised from point/inch units); Pharmacode two-track uses the
  encoder's track geometry. Human-readable text for these types mirrors the
  encoder's own output (including postal formatting such as "56.310 243.041 4").
- Code 93: the encoder's raw output omits the mandatory C/K check characters,
  so Barcode Studio computes and appends them itself (verified by decode
  round-trip). The human-readable line shows the data without the checks.
- Batch generation is limited to 20 lines per run (matching the reference
  generator). Multi-page PDF pages are sized per-symbol; batch items share
  the symbology and property settings of the main editor.

### Build identity

- The build number increments on every compile (`build.json` + prebuild
  script). It is embedded in export metadata, the About dialog and the title
  bar. Re-running builds on development machines increases the counter; the
  shipped build number is recorded in the delivery README.

## v1.2 2026 additions — rsL identity system, EAN-13 parity, known limits

### Not changed / still limited
- **Windows executable metadata**: the portable build reuses the v1.1.0 Electron 33.4.11
  runtime with a new `app.asar`. The `.exe` file was renamed to `rsL Barcode Studio.exe`,
  but its embedded Windows version resource and icon still say "Barcode Studio 1.1.0"
  (rewriting them needs `rcedit`/Wine, unavailable in the build environment). Run the
  included GitHub Actions workflow on a Windows runner to produce a fully re-stamped
  NSIS installer.
- **Not code-signed** (unchanged) — SmartScreen shows a one-time warning.
- **Translations**: the app and its reports are in English only (from build 20261223).
  The other 17 catalogs, including Arabic, are machine-drafted and stay switched off
  until a human reviewer signs them off. Symbology names, validation and verification
  messages and GS1 prefix notes stay in English in every language.
- **CJK / Devanagari / Bengali fonts** use the Windows system fonts (Microsoft YaHei,
  Yu Gothic, Malgun Gothic, Nirmala UI); Arabic (Noto Naskh) and Urdu (Noto Nastaliq)
  fonts are vendored.
- **Company Logo**: the official company SVG was not available, so the
  default slot shows a plain text tile. Replace it in Settings → Identity, or place the
  official file at `assets/customer/default-logo.svg` before building.
- **Add-on verification**: EAN-2/EAN-5 add-ons are encoded by the standards engine and
  checked structurally; the software decoder verifies the main symbol only.
- **GS1 details still to confirm against the R26 PDF** (not downloadable here): exact
  wording of the 5X guard extension, §5.2.6.6 placement of `>`, GSCN 26-144 bar-height
  reduction, and the EAN-2 parity rule. **SFDA barcode requirement: NOT VERIFIED** —
  the app claims GS1 conformance, not SFDA compliance.
- **Not implemented from the reference site**: GS1 "digit 1/2/7/8 bar adjustment",
  label-sheet printing, CSV/Excel batch import.
- **License** (v1.2–v1.3): those builds showed a free-use period and a "license required"
  watermark after 2028-10-13. The v1.3-free build removes this (see below).
- **3D performance** was measured with software WebGL (57–59 fps); real GPUs are faster.
  The tab-hidden pause was code-reviewed, not observed headless.
- `write-file` IPC still accepts any absolute path chosen by the renderer (from v1.1).

## v1.3 2026 additions — Batch Export Manager

- **Illustrator (.ai)** is a PDF with Illustrator-style `%AI5` comments; it lacks the
  AIPrivateData stream that Illustrator writes, so Illustrator opens it as PDF artwork
  without Illustrator-only data (multiple artboards, named layers, appearances).
- **Verification is digital.** Each file is read back and decoded in software and its
  geometry compared to the specification. Print quality must still be graded with a
  verifier on a printed sample (ISO/IEC 15416 / 15415).
- **Decode coverage** in the read-back check follows the engine's decoder (the same
  23 symbologies as v1.2: EAN/UPC, ISBN/ISSN, Code 128, GS1-128, Code 39/93, ITF-14,
  EAN-14, SSCC-18, GS1 DataBar Omni/Stacked, Codabar, Interleaved 2 of 5, Aztec, QR,
  Data Matrix, GS1 DataMatrix, PDF417). For the others the check is container,
  dimensions, aspect and geometry only, and the status list says so.
- **DXF** is monochrome (layers `BARCODE` and `BARCODE_TEXT`); colour, background and
  transparency settings do not apply.
- **JPEG and BMP** cannot be transparent; a white background is written.
- **Excel**: .xlsx only (first worksheet, values not formulas). Save legacy .xls as
  .xlsx or CSV. GTINs typed into number cells lose leading zeros and digits beyond 15;
  such rows are flagged and not exported — format the column as Text.
- **Verification can be switched off** ("Verify every saved file"); the summary then
  says "not checked" for those files.
- **Limits per run:** 5,000 records and 20,000 files.
- **Network folders**: the write test runs when the folder is chosen and again at
  export; if the connection drops during a run, the files already written stay and
  the rest fail with "Retry failed" available.
- **Packaging:** unused alternate builds of the bundled libraries (browser/ESM copies)
  were removed from app.asar to bring it from 38 MB to 14.5 MB; the full test suite
  passes against the pruned set.

## Approved-number check

- It compares the numbers it is given. It cannot confirm that the approved number is
  right, current or taken from an independent record; the reviewer must do that.
- It does not read finished pack artwork. The single report checks an image of the
  barcode drawn by the app; the Batch Export Manager checks the saved barcode file.
  Scan the final pack and write that number in the report's sign-off.
- In GS1 data only the GTIN (01) is compared, not batch, dates or serial numbers. EAN-2 /
  EAN-5 add-on digits are not compared either.
- Compared types: EAN-13, EAN-8, UPC-A, UPC-E, ISBN, ISSN, ITF-14, EAN-14, GS1 DataBar,
  GS1-128, GS1 DataMatrix, and exact text in Code 128, QR Code, Data Matrix, PDF417 and
  Aztec. Other types are exported and marked "not compared (type not supported)".
- Reviewer, decision, date and signature are blank lines on the printed report. The app
  does not store approvals, and the approved number is not saved in project files.
- The Arabic wording of this section is switched off until an Arabic reader reviews it.

## v1.3-free build

- **License**: the free build has no license system and no end date. The
  separate licensed v1.3 build still exists; do not mix up the two when sharing.
- **Customer details** are switched off by `FEATURE_CUSTOMER_DETAILS = false`
  in `src/shared/edition.ts`. Customer data already saved on a PC is kept but
  not shown or used. Turning the feature back on needs a rebuild (it is not a
  setting in the app).
- Windows-only checks from v1.3 (long paths, network/USB drives, missing drive,
  .ai visual check in Illustrator) still apply; the free build was tested on
  Linux with the same Electron runtime.

## Linux version

- 64-bit Intel/AMD (x86-64) only; no ARM build.
- Tested on Ubuntu 24.04 with a basic X11 window manager. Not tested on a full GNOME or
  KDE desktop, on Wayland, or on Debian, Mint, Fedora, Arch or openSUSE.
- The AppImage needs FUSE 2 (`libfuse2`). On Ubuntu 23.10 and later use the `.deb`:
  Ubuntu blocks the sandbox of AppImage apps.
- File and folder names follow the Windows rules (reserved characters, path length) on
  Linux too, so exported files can be copied to Windows shares.
- Packages are not signed, and the app does not update itself.

## Create from a GS1 link

- **Get product details** uses the service behind the GS1 Saudi catalogue page. It has no
  public documentation or terms that we found, so it can change or stop at any time. Ask
  GS1 Saudi Arabia before you give this function to customers. Its official API needs a key:
  https://gs1.org.sa/ar/services/api
- Only GS1 Saudi Arabia is asked. A product registered elsewhere can be missing.
- The details are shown as received. A unit given only as a number is left out.
- The button is in the full desktop app only. The light, phone and browser versions make
  the barcode from the link but do not fetch details.
- The link and the details are not saved in project files.
- The Arabic wording is switched off until an Arabic reader reviews it.

## Second-level check (GS1 link and registry)

- The registry result is entered by the reviewer. The app cannot confirm it. "Looked up by / date" is a blank line to complete.
- A link that matches the barcode shows only that both carry the same number, not that
  the number belongs to the product.
- Only the GTIN is compared. Batch, serial and dates in the link are listed, not compared.
  Compressed GS1 links are not read.
- The app knows the sites of some GS1 offices. A link on any other site, UPCitemdb and
  Open Food Facts count as supporting information and never give "Confirmed".
- Registry sites have their own terms and daily limits, for example 30 free lookups a day
  on Verified by GS1. When a page opens, its website sees the link or number you look up.
- The check is in the single-barcode report only, not in batch reports. It is not saved
  in project files.
