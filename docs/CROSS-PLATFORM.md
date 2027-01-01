# Phone, tablet, browser and light desktop versions

The same page and the same export engine as the full desktop app. See `docs/adr/0001-shells.md` for the design.

## Build numbers

- Every build shows `yyyymmdd.counter`, for example `20261226.51`. The counter goes up by one with every `npm run build` and never starts again.
- The next number is one above the highest number in `build.json` and in the git branches on this computer. Run `git fetch` first when others have built.
- If `build.json` is missing or damaged, the build stops instead of starting again at 1.
- The date never goes back, also when the computer clock is wrong.
- Android compares the counter as its version code, and the light desktop installer has it as the last part of its version (`1.3.51`), so an update always counts as newer.
- `RSL_KEEP_BUILD=1` builds the committed number again. GitHub uses it so that all platforms carry one number.

## Commands

```bash
npm run build:web     # dist-web/: the browser version, needed by the others
npm run test:web      # drives it in Chromium; needs Playwright (NODE_PATH=$(npm root -g))
npm run dist:android  # release/*.apk
npm run dist:light    # light desktop installer for this computer
node scripts/dist-desktop.js --target x86_64-pc-windows-gnu --bundles nsis   # Windows, from Linux
```

Needed: Node 24, Rust; for Android also JDK 21 and the Android SDK 37; for Windows from Linux also `mingw-w64` and `nsis`.
Mac and iPhone need a Mac: start **Actions > Build all platforms** on GitHub.

Android signing: set `BS_KEYSTORE` and `BS_KEYSTORE_PASSWORD`. Use the same key every time. A phone refuses an update signed with another key. The key is not in this repository.

## Limits

- Browser version: put `dist-web/` on an HTTPS address. Opening `index.html` from a folder does not work.
- Phone and browser build the export in memory, at most 400 MB for one export.
- A large batch keeps the page busy until it is done, because the export runs in the page.
- The new windows (project list, backup, file questions) are in English only.
- A phone cannot print a report from the app. Share the report file and print it from there.
- The light version does not read the projects list or settings of the full app. Open `.bsproj` files as usual.
- The light version has no menu bar and does not open `.bsproj` files by double-click.
- The Windows installers are not signed, so Windows shows a warning on first run.
