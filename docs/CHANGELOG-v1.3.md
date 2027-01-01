# rsL Barcode Studio — v1.3 2026 (build 20261129)

Adds the **Batch Export Manager**: one dialog that exports one or many barcodes
to AI, SVG, PDF, EPS, DXF, PNG, JPEG, TIFF and BMP in a single click, with a
shared file name, a persistent destination folder, folder organisation,
duplicate protection and a read-back integrity check of every file.

Everything that existed in v1.2 is still there (the exporter changes are listed below): single export (Ctrl+E), the old
batch list, reports, languages, identity, licence. The v1.2 test suite (99
tests) still passes unchanged.

## After build 20261226: numbering and new platforms

- The build number is now `date.counter`, for example `20261226.51`. The counter goes up with every build, so two builds on one day no longer look the same.
- New versions from the same code: Android, iPhone and iPad (project only, needs a Mac to build), browser, and a light desktop installer. See `CROSS-PLATFORM.md`.

## How to open it

- Toolbar button **Batch Export Manager…**, the side-rail icon, **Ctrl+Shift+E**,
  or the command palette (Ctrl+K → "Batch Export Manager").
- From the old Batch dialog: **Multiple formats… (Batch Export Manager)** carries the list over.

## New

| Area | What it does |
|---|---|
| Formats | 9 formats with checkboxes, Select All / Deselect All, a gear per format for its settings. The selection is remembered as the default. **BMP is new** (24-bit, with DPI). |
| Naming | One base name for all formats, or a template with `{GTIN} {PRODUCT} {SKU} {SYMBOL} {DATE} {TIME} {REV} {SEQ}`. Live preview of the real file names, invalid characters replaced and reported, Windows reserved names (CON, NUL, CONIN$…) protected, names longer than 150 characters shortened at whole characters, a full path longer than 259 characters (including room for `_RevNN`) refused before the export starts, an empty template refused, duplicates inside the batch detected. |
| Destination | Persistent default folder (first run: `Documents\Barcode Library`), Browse (local, external, network), recent folders, New folder, Make default, Restore original default, "Remember last-used folder", write test with a clear message (a missing folder is created when you export; a read-only folder or a disconnected drive gives a message and nothing is written), full path shown. |
| Organisation | Sub-folders by project, symbology, product, GTIN, SKU, date, format or record, in any combination. |
| Duplicates | New revision (`_Rev01`, `_Rev02`…, default), rename (` (2)`), skip, overwrite (only after an explicit "Replace N files" confirmation), or ask per file with "apply to all". Nothing is overwritten silently: an existing file is replaced only after you choose Overwrite and confirm it, and a file that another program or PC creates under the same name while the export runs is kept (skip) or the new file gets the next free name (revision / rename). |
| Per-format settings | DPI 72 / 150 / 300 / 600 / 1200 / custom (36–4800), colour RGB / CMYK / grayscale / monochrome, background white / transparent / custom colour, orientation 0 / 90 / 180 / 270°, PNG / TIFF compression, JPEG quality, editable or outlined text (vector), export boundary barcode-only or canvas with margin. Symbol overrides: HRI, magnification, quiet zone (never below the standard minimum), bar width reduction. |
| Records | Add current barcode, add rows, paste lists, import **CSV** (comma / semicolon / tab, quoted fields; an unclosed quote is reported) and **Excel .xlsx** (first sheet). Format GTIN columns as Text in Excel: number cells lose leading zeros and digits beyond 15, so such rows are flagged and not exported (a check digit is never added to them). Columns recognised by header (GTIN, Product, SKU, Symbology, Revision…). Each record is validated; invalid ones are listed and skipped, valid ones still export. Up to 5,000 records / 20,000 files per run. |
| Run | Progress bar and per-file status, Cancel (stops after the current file; the summary still records what was saved), Retry failed (only the failed files, with the same overwrite / ask confirmation), Open Destination Folder, Show file. Optional ZIP of the whole batch and CSV / JSON summary report (cells starting with = + - @ are neutralised for Excel). Runs in the app's main process, not in the window, so the window stays responsive. |
| Integrity | Every file is written to a temporary name and flushed. With **Verify every saved file** on (the default) it is then **read back from disk and checked**: container, size and DPI, aspect ratio, bar-by-bar geometry for vectors, and decoding of the barcode from the file for the 23 symbologies that have a software decoder (the others get the structural checks; the status and summary say which). Only then is it published under its final name. A failed check leaves no file under the final name. With verification off, the summary says "not checked". |
| Presets | Packaging Artwork and Prepress, Commercial Printing, GS1 Barcode Library, Digital and Web Graphics, High-Resolution Raster, Custom User Preset; create, update, duplicate, rename, delete, import and export (.json). |
| Logging | `batch-export.log` in the app's data folder. |

## Fixed

- **TIFF header (present since v1.0):** the StripByteCounts tag held cumulative
  offsets instead of each strip's length. Most viewers coped, strict readers
  reported the file as truncated. Now correct; checked with ImageMagick.

## Also changed in the exporters (all formats, single and batch)

- Grayscale PNG / TIFF are now true grey files (smaller); monochrome is thresholded to pure black and white.
- JPEG files carry the chosen DPI (JFIF density).
- Rotation is exact (vector transform, lossless raster rotation).
- Outlined text converts the HRI to glyph paths (SVG, PDF, AI, EPS, DXF), so the receiving computer needs no font.

## Not changed

Symbology engines, validation rules, GS1 checks, reports, licensing, identity
and the 18 language catalogues. New screen text is in English; the other 17
languages show English for it until their catalogues are reviewed.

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
