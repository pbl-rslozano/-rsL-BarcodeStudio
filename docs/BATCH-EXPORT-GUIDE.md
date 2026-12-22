# Batch Export Manager — user guide and FAQ (v1.3 2026)

## 1. Export one barcode to several formats

1. Create the barcode in the editor as usual.
2. Press **Ctrl+Shift+E** (or the **Batch Export Manager…** toolbar button).
   The current barcode is already in the list.
3. Tick the formats you need (or **Select All**).
4. Type the base file name, for example `9520002000019_Demo_Item_100g`, or use a
   template such as `{GTIN}_{PRODUCT}`. The preview shows the exact file names.
5. Check the destination folder (green = writable) and press **Export All**.

Every format gets the same base name: `…_100g.ai`, `…_100g.svg`, `…_100g.pdf`, and so on.

## 2. Export many barcodes

1. Open the **Barcode records** tab.
2. **Import CSV / Excel…**, paste a list, or add rows by hand.
   Headers such as GTIN, Barcode, Data, Product, SKU, Symbology, Type, Revision
   are recognised. Without headers, column 1 is the data, column 2 the product,
   column 3 the SKU, column 4 the symbology.
3. Every row is validated (check digit, length, GS1 rules). Invalid rows are
   marked and are not exported; the others are.
   **Excel:** format the GTIN column as Text before typing the numbers. A number
   cell loses leading zeros (UPC-A `012345678905` becomes `12345678905`) and
   digits beyond 15, so the app marks such rows invalid instead of guessing.
   **Approved number (recommended):** add the columns *Approved number*, *Variant*
   and *Record source* to compare each row with the approved product record. Take
   the approved number from the product master, not from the GTIN column; a copy
   always matches and proves nothing. A row that does not match, or whose approved
   number cannot be used, is blocked. A row without one is exported and marked
   "not checked". GTINs are compared at 14 digits; in GS1 data only the GTIN (01)
   is compared. "Retry failed" does not include blocked rows: correct the row,
   select only the corrected rows and export again. The summary report records the
   result in *approval_check*.
4. Back on **Export**, choose formats, template and sub-folders, then **Export All**.

Example: 100 records × 7 formats = 700 files, each read back and decoded
(about 45 seconds on the test machine).

## 3. File-name placeholders

| Placeholder | Value |
|---|---|
| `{GTIN}` | The encoded data (digits only for GS1 element strings) |
| `{PRODUCT}` | Product name from the record |
| `{SKU}` | SKU / item code |
| `{SYMBOL}` | Symbology, e.g. `EAN-13`, `GS1-128`, `QR-Code` |
| `{DATE}` / `{TIME}` | Export date `YYYYMMDD` / time `HHMMSS` (the same for the whole batch) |
| `{REV}` | Revision from the record, e.g. `Rev01` |
| `{SEQ}` | Running number `001`, `002`… |

Empty values are removed together with their separator. Characters Windows
does not allow (`< > : " / \ | ? *`) become `_` and you are told. If several
records would get the same plain name, `_{SEQ}` is added automatically.

## 4. Destination folder

- The first default is `Documents\Barcode Library`.
- **Browse…** works for local, USB and network folders. **New folder…** creates
  a sub-folder. **Make default** keeps the folder for next time;
  **Restore original default** goes back to `Documents\Barcode Library`.
- A different folder for one export does not change the default unless
  "Set as default destination" is ticked.
- A folder that does not exist yet is created when you export. If the folder is
  read-only or the drive is disconnected, you get a message saying so and
  nothing is written. Reconnect or pick another folder.

## 5. When files already exist

| Choice | Result |
|---|---|
| Create new revision (default) | `name_Rev01.svg`, then `_Rev02`… |
| Rename automatically | `name (2).svg` |
| Skip | Existing file kept, new one not written |
| Overwrite | Only after you confirm "Replace N file(s)" |
| Ask me | A list of the conflicting files with a choice for each, plus "apply to all" |

## 6. Format settings (gear icon or the Format settings tab)

- **Vector (AI, SVG, PDF, EPS, DXF):** exact geometry in millimetres. Text can stay
  editable or be outlined (no font needed at the printer). CMYK writes 100 % K.
- **Raster (PNG, JPEG, TIFF, BMP):** choose the DPI. Module widths are snapped to
  whole pixels; at low DPI the app warns if X falls below GS1 limits.
- **Boundary:** "Barcode only" includes the quiet zones; "Canvas" adds a margin.
- **Apply to all formats** copies the settings to every format where they apply.

## 7. Presets

Pick a profile from **Export presets…**. **Manage presets** lets you save the
current settings as a new preset, update, duplicate, rename, delete, export it
to a .json file (to share with colleagues) or import one.

## 8. FAQ

**Is the .ai file a real Illustrator file?**
It is a single-page PDF with Illustrator-style `%AI5` comments and vector bars,
saved with the .ai extension — not a renamed PNG or a copy of the PDF. Files
saved by Illustrator itself also contain a private data stream (AIPrivateData);
this file does not, so Illustrator opens it as PDF artwork (paths you can
select and edit), without Illustrator-only data such as named layers or
multiple artboards. Illustrator 2026 opened it on the test PC; see
ACCEPTANCE-v1.3.md.

**Does "verified" mean the barcode will scan on the pack?**
No. The check is digital: the file is read back from disk and the barcode is
decoded in software, and the bar geometry is compared to the specification.
Print quality (ISO/IEC 15416 / 15415 grade) depends on the printer, substrate
and ink and must be checked with a barcode verifier on a printed sample.

**What happens if the PC crashes during an export?**
Files are written under a hidden temporary name and renamed only after the
check passes, so a crash never leaves a half-written file under the real name.
Leftover temporary files older than one hour are cleaned up on the next export
(younger ones may belong to another PC exporting to the same shared folder).
If another program creates a file with the same name during the export, that
file is kept and never replaced.

**Can I stop a large batch?**
Yes, **Cancel** stops after the file being written. **Retry failed** re-exports
only the files that failed.

**Why is DXF black and white only?**
DXF has no reliable colour model across CAD programs; bars are on layer
`BARCODE`, text on `BARCODE_TEXT`.

**Can JPEG or BMP be transparent?**
No, those formats have no transparency; a white background is used.

**Where are my settings stored?**
In `batch-export-settings.json` in the app's data folder
(`%APPDATA%\rsL Barcode Studio`). If the file is damaged it is set aside and
defaults are used. The log is `batch-export.log` in the same folder.

**Old Excel (.xls) files?**
Save them as .xlsx or CSV first.
