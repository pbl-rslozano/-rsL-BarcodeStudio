# rsL Barcode Studio v1.3-free 2026 (build 20261231.49)

App for Windows and Linux to create, check and export production-ready barcodes
(EAN/UPC, GS1-128, ITF-14, QR, Data Matrix and more). Batch Export Manager
writes SVG, PDF, EPS, AI, DXF, PNG, JPEG, TIFF and BMP in one run.

## New in build 20261231.49

- **Create from a GS1 link:** paste a product link and the app makes the barcode, offline.
- **Get product details:** asks GS1 Saudi Arabia for the name, brand, company and size. The app
  goes online only when you press it and sends only the product number. It uses the service
  behind their public catalogue page, which can change or stop. This app is not affiliated
  with or endorsed by GS1.
- **Second-level check:** the verification report compares the barcode with a GS1 link.

The Windows installer of this build has not been tested on Windows yet.

## Download for Windows

- **rsL-BarcodeStudio-v1.3-free-build49-windows-full-setup.exe**: Windows installer (64-bit).
  Installs for the current user only (no admin rights needed), adds Start
  menu and desktop shortcuts, and an uninstaller in Settings > Apps.
- SHA-256: `16cd690f8be1dcef38eac9c9d6de4e68944feb082b5e25d5a5745b6e0ddeadfa`

The installer is not code-signed, so Windows SmartScreen may show
"Windows protected your PC" the first time. Click **More info > Run anyway**.

## Download for Linux (64-bit Intel/AMD)

**Ubuntu, Debian, Linux Mint:** download
`rsL-BarcodeStudio-v1.3-free-build49-linux-amd64.deb`, then in the download folder run:

```
sudo apt install ./rsL-BarcodeStudio-v1.3-free-build49-linux-amd64.deb
```

The app is then in your applications menu as **rsL Barcode Studio**. To remove
it: `sudo apt remove rsl-barcode-studio`.

SHA-256: `aee8437c0d8cb41747c3a9e44bcef5a6affb6915a7e9c1cc148c009007e1e3ce`

**Other distributions (Fedora, Arch, openSUSE and so on):** download
`rsL-BarcodeStudio-v1.3-free-build49-linux-x86_64.AppImage`, then run:

```
chmod +x rsL-BarcodeStudio-v1.3-free-build49-linux-x86_64.AppImage
./rsL-BarcodeStudio-v1.3-free-build49-linux-x86_64.AppImage
```

It needs FUSE 2 (`fuse-libs` on Fedora, `fuse2` on Arch).

SHA-256: `9643d600436de2d29b37f6b73aca3b297b7b93092cf3e7a7637ee0f7fcb45f89`

All three files are complete downloads: click the file above, then **Download raw file**.
The Linux version is tested on Ubuntu 24.04 only.

## What's in this edition

- Free edition: no license key needed.
- Customer details are switched off in this build.
- Works offline, no telemetry. Only **Get product details** goes online, when you press it.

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
