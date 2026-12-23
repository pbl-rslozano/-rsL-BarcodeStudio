# rsL Barcode Studio v1.3-free 2026 (build 20261223)

Offline app for Windows and Linux to create, check and export production-ready barcodes
(EAN/UPC, GS1-128, ITF-14, QR, Data Matrix and more). Batch Export Manager
writes SVG, PDF, EPS, AI, DXF, PNG, JPEG, TIFF and BMP in one run.

## Download for Windows

- **rsL-BarcodeStudio-v1.3-free-2026-Setup.exe**: Windows installer (64-bit).
  Installs for the current user only (no admin rights needed), adds Start
  menu and desktop shortcuts, and an uninstaller in Settings > Apps.
- SHA-256: `eaf3824e9dddc0eae10a6cf7d843a17135b7640e5a9226ece34206c4e7dfe3e2`

The installer is not code-signed, so Windows SmartScreen may show
"Windows protected your PC" the first time. Click **More info > Run anyway**.

## Download for Linux (64-bit Intel/AMD)

**Ubuntu, Debian, Linux Mint:** download
`rsL-BarcodeStudio-v1.3-free-2026-linux-amd64.deb`, then in the download folder run:

```
sudo apt install ./rsL-BarcodeStudio-v1.3-free-2026-linux-amd64.deb
```

The app is then in your applications menu as **rsL Barcode Studio**. To remove
it: `sudo apt remove rsl-barcode-studio`.

SHA-256: `2fc75a860f82de49bf820ac86dfeb626f1a2dfbb945eb317a722cb6cf4624a50`

**Other distributions (Fedora, Arch, openSUSE and so on):** download
`rsL-BarcodeStudio-v1.3-free-2026-linux-x86_64.AppImage`, then run:

```
chmod +x rsL-BarcodeStudio-v1.3-free-2026-linux-x86_64.AppImage
./rsL-BarcodeStudio-v1.3-free-2026-linux-x86_64.AppImage
```

It needs FUSE 2 (`fuse-libs` on Fedora, `fuse2` on Arch).

SHA-256: `176ea380f97a5bb646b1f1a3d886a73cc2c696446073cff8a0f62ab2665bb434`

Both files are complete downloads: click the file above, then **Download raw file**.
Tested on Ubuntu 24.04 only.

## What's in this edition

- Free edition: no license key needed.
- Customer details are switched off in this build.
- Runs fully offline: no network access, no telemetry.

## New in build 20261223

- **Save before closing:** closing the app, New, Open and Recent projects now ask
  before unsaved work is lost.
- **English only for now:** the other languages are switched off until their
  translations are reviewed.

## New in build 20261222

- **Approved-number check:** the verification report and the Batch Export
  Manager compare the barcode number with the approved number you enter or
  import, and show Match, Does not match, Not checked or Cannot compare.
  Batch rows that do not match are blocked.

## Fixed in build 20261213

- GS1 data is checked more strictly (calendar dates, check digits and allowed
  characters), and the GS1 names in reports are corrected.

## Fixed in build 20261210

- The Batch Export Manager now closes with ✕, Esc or a click outside it.
  Before, it closed but its panel stayed on screen.

## How to download the Windows installer from this branch

The Windows installer is split into four parts. Download all five files below into one folder
(click each file, then the **Download raw file** button):

1. `rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part00`
2. `rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part01`
3. `rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part02`
4. `rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part03`
5. `JOIN-SETUP.cmd`

Then double-click **JOIN-SETUP.cmd**. It rebuilds
`rsL-BarcodeStudio-v1.3-free-2026-Setup.exe` and prints its SHA-256 so you can
check it matches the one above.
