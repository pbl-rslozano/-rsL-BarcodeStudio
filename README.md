<p align="center"><img src="assets/app-icon/barcode-studio-logo.webp" width="220" alt="The rsL Barcode Studio logo: an atom that turns into a barcode and back"></p>

# rsL Barcode Studio

**A free, offline app for making, checking and exporting barcodes. By rsLozano.**

rsL Barcode Studio turns your product data into barcodes that are ready for packaging and
labels. It supports 38 barcode types and checks the data against the rules of each type. For 23 of
them it also reads the exported barcode back, to confirm that it holds what you typed. It is free of charge, for Windows and Linux.

![rsL Barcode Studio with an EAN-13 barcode in the live preview](docs/images/main-window.png)

## The idea behind the logo

Everything around an atom is held by its nucleus. A barcode works the same way: a
few bars hold the identity of a whole product.

The logo shows that idea. It is an atom with a nucleus made of red bars. When it
moves, the dots travel round the orbits, then the orbits, dots and nucleus straighten into a
barcode, a red scan line passes over it, and the atom opens again. That is also
what the app does: it starts with the core data and gives it a form that a
scanner can read.

You see the animation when the app starts and when you open About. Click the logo to play it
again. It stays still when your computer is set to reduce motion. The bars in the logo are a
picture and do not hold a number.

## What you can do with it

- **Make** retail, carton, shipping, healthcare, postal and 2D barcodes, including EAN-13, UPC-A,
  ITF-14, GS1-128, GS1 DataMatrix and QR Code.
- **Check** check digits, GS1 data, sizes, quiet zones and contrast before you
  print. Messages say in plain language what to change.
- **Export** to AI, SVG, PDF, EPS, DXF, PNG, JPEG and TIFF at exact sizes.
- **Work in batches** and get a printable verification report.
- **Start from a GS1 link**: paste it, and the app makes the barcode from its product number.
- **Stay offline.** There is no account and no tracking. The app goes online only when you press
  *Get product details*, and then sends only the product number to GS1 Saudi Arabia.

The checks in the app help before printing. They do not replace testing a printed
sample with a real scanner or a barcode verifier.

## New logo

From build 52 the app has this logo of its own. The name, the owner and the functions are
the same, and your projects and settings keep working when you update.

rsL Barcode Studio is an independent product. It is not connected with other products
called Barcode Studio. It is built with Electron, and is not affiliated with or
endorsed by the Electron project or the OpenJS Foundation. Product names
mentioned here belong to their owners.

## About this edition

The free edition (v1.3-free) has no license system. Customer details are switched off by
`FEATURE_CUSTOMER_DETAILS` in `src/shared/edition.ts` (set it to `true` and rebuild
to turn them back on). Ready-made installers are on the `downloads` branch. The build number is in
`build.json`, and the changes are in `docs/CHANGELOG-v1.3-free.md`.

## Feature summary

- **38 barcode types**, grouped in the UI like a generator menu:
  - **Retail** — EAN-13, EAN-8, UPC-A, UPC-E, ISBN (Bookland EAN-13), ISSN.
  - **Logistics & GS1** — ITF-14, EAN-14 (GTIN-14), SSCC-18 (EAN-18),
    GS1-128 (EAN-128), GS1 DataBar Omnidirectional (RSS-14), DataBar Stacked,
    DataBar Limited, DataBar Expanded.
  - **Linear** — Code 128, Code 39, Code 93, Code 11, Codabar,
    Codabar (rationalized), Interleaved 2 of 5, Standard 2 of 5 (Industrial),
    Matrix 2 of 5, MSI Plessey, Code 16K.
  - **Postal, pharma & other** — Code 32 (Italian Pharmacode), Deutsche Post
    Identcode, Deutsche Post Leitcode, Pharmacode (one track),
    Pharmacode (two track), POSTNET, PLANET, Royal Mail RM4SCC.
  - **2D** — QR Code, Data Matrix, GS1 DataMatrix, PDF417, Aztec Code.
- **Batch generation (1–20 barcodes at once)** — paste one data value per line,
  preview every symbol as a card grid, then export either a multi-page PDF
  (one page per barcode) or individually numbered files in any export format,
  with per-item verification and a printable batch verification report.
- **Standard barcode sizes are the defaults.** Every symbology ships with its
  standard size profile (GS1 nominal magnification, reference module widths,
  recommended quiet zones — shown in the properties panel). *Restore default
  sizes* reapplies that profile at any time; custom sizes remain fully
  available and saved projects keep their own settings.
- **Validation you can trust**
  - Check digits are generated and verified (GS1 mod-10, ITF-14, Code 39
    mod-43, Code 93 C/K, Code 11 C/K, MSI mod-10, Deutsche Post 4/9, ISBN-10,
    ISSN, POSTNET/PLANET, RM4SCC). A wrong check digit is an error, never
    silently corrected — the only automatic change is *adding* a missing check
    digit, and a strict "validate my check digit" mode disables even that.
  - GS1 Application Identifiers are parsed and validated against a curated
    table (fixed/variable lengths, date and decimal formats). Unknown AIs are
    rejected, FNC1 separators are placed exactly per the GS1 General
    Specifications, and plain Code 128 is clearly distinguished from GS1-128.
  - Every error message explains what to change in plain language. User data
    is never truncated or reinterpreted.
- **Live preview** with quiet-zone guides, guard-bar extensions and
  human-readable text laid out per symbology (ISBN/ISSN print their "ISBN …"/
  "ISSN …" line above the bars).
- **Scannability warnings** — low contrast, red bars, module size below spec,
  quiet zones too small, bar height below 15% of width, low raster DPI.
- **Presets** — retail packaging, carton label (ITF-14), shipping label
  (GS1-128), QR web link, part marking, healthcare GS1 DataMatrix.
- **Export formats**
  - Vector: **.AI** (Illustrator-compatible PDF-based workflow), SVG, PDF,
    EPS, DXF (R12, millimetre units).
  - Raster: PNG (transparent or solid), JPEG (quality setting + compression
    warning), TIFF (DPI metadata).
  - A settings summary (encoded data, module size, physical size, background,
    format-specific options) is shown before every export.
- **Verification** — after each export the symbol is rasterised at high
  resolution and decoded with the ZXing engine; the decoded data is compared
  with the original input element-by-element (GS1 included) and shown in the
  app. For symbologies without a software decoder in the verification engine,
  the app reports an honest *structural verification* result instead of
  pretending to decode. A printable **verification report** opens in your
  browser (single exports and batches).
- **Project files** — versioned `.bsproj` JSON documents (data + settings,
  separate from exported artwork) with a migration-aware loader and a
  recent-projects list.
- **Offline & private** — no telemetry, no account. The full desktop app goes online only when you press
  **Get product details**, and then sends only the product number to GS1 Saudi Arabia.
  **Open in browser** in the second-level check opens a registry page in your own browser. Keyboard accessible throughout (menu accelerators, Enter on the
  preview opens the export dialog, focus-visible states, ARIA live regions).
- **Provenance in every file** — export metadata (PDF producer/creator, EPS
  `%%Creator`, SVG `<desc>`, DXF comment) embeds
  `rsL Barcode Studio <version> (build <date>.<counter>) — created by rsLozano`. The
  counter goes up with every compile and never repeats (`build.json`,
  `scripts/build-number.js`) and is shown in the title bar, the About dialog and
  the top bar.

## Development

```bash
npm ci          # install dependencies
npm run build   # bump build number + tsc + esbuild renderer bundle
npm test        # 196 unit/structural/round-trip tests
npm start       # run the Electron app
npm run verify:samples   # export one sample per symbology in all formats + verification
npm run dist    # Windows NSIS installer (requires Windows or wine; see below)
npm run dist:linux   # Linux .deb and AppImage (run on 64-bit Linux)
```

## Phone, tablet, browser and light desktop

The same app also builds for Android, iPhone and iPad, the browser, and as a small
desktop installer for Windows and Mac. See `docs/CROSS-PLATFORM.md`.

## Windows packaging

Two supported paths:

1. **On Windows (or any machine):** push this project to a GitHub repository —
   the included workflow `.github/workflows/build-windows.yml` builds the
   NSIS installer (`rsL-BarcodeStudio-Setup-<version>.exe`) on `windows-latest` and
   uploads it as an artifact.
2. **Locally on Windows:** `npm ci && npm run build && npx electron-builder --win nsis --x64`.
   The output is written to `release/`.

A ready-made **portable build** (`release/win-unpacked/rsL Barcode Studio.exe`) is
also produced by the same pipeline; it runs on Windows 10/11 x64 without
installation.

> The build is intentionally unsigned. Windows SmartScreen shows a one-time
> warning on first run — choose *More info → Run anyway*. Code signing only
> becomes necessary for enterprise deployment.

## Linux packaging

`npm ci && npm run dist:linux` on 64-bit Linux writes two files to `release/`:

- a `.deb` for Ubuntu, Debian, Linux Mint and other Debian-based systems
  (installs to `/opt/rsL Barcode Studio`, adds a menu entry and the command
  `rsl-barcode-studio`);
- an `AppImage`, a single file for other distributions. It needs FUSE 2.

Ready-made files are on the `downloads` branch.

## Architecture

```
src/
  shared/            # engine (used by main, renderer and tests)
    symbologies.ts   # registry: 38 symbologies, standard size profiles
    validators.ts    # plain-language validation, check-digit policy
    check-digits.ts  # GS1 mod-10, mod-43/47, Code 11 C/K, MSI, 4/9, ISBN/ISSN…
    gs1-ais.ts       # AI table + parser (paren & raw forms, FNC1 rules)
    geometry.ts      # bwip-js raw output -> exact module geometry + HRI layout
    branding.ts      # generated build identity (version, build number, author)
    export/          # layout, svg, pdf (+AI, +multi-page), eps, dxf, raster
    verify.ts        # ZXing decode + element-wise comparison + coverage table
    project.ts       # versioned project files
  main/              # Electron main process (window, secure IPC, batch, recents)
  preload/           # contextBridge API (no Node in the renderer)
  renderer/          # UI (vanilla TypeScript, bundled with esbuild)
  tests/             # node:test suites + verify-samples generator
assets/fonts/        # Liberation Sans (SIL OFL 1.1) for raster HRI text
```

Every export format is generated from the **same** geometry model (never from
screenshots): bars are exact rectangles in module coordinates, 2D symbols are
module grids, human-readable text is placed per symbology (guard-bar
extensions for EAN/UPC, bearer-bar frame for ITF-14, encoder-provided postal
formatting).

## Licensing

Application code: MIT (see `LICENSE`). Third-party packages and the bundled
font are listed in `THIRD-PARTY-NOTICES.md` (regenerate with
`npm run gen:licenses`).
