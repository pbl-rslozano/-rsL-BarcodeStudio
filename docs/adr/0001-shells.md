# ADR 0001: one web core, native shells

Date: 2026-12-26. Status: accepted, except where marked open.

## Decision

- The page (`src/renderer`) and the engine (`src/shared`) are one code base for every platform.
- `src/web/bridge.ts` answers `window.barcodeAPI` where Electron is absent. It runs the same engine in the page.
- Desktop: **Tauri 2** (`apps/desktop`). Phone and tablet: **Capacitor 9** (`apps/mobile`). Browser: the same `dist-web/` as an installable web app.
- Native plugins are imported only in `src/web/adapters/`.
- Records of the new shells live in SQLite (rsL Core Kit storage). The browser uses IndexedDB.

## What differs from the usual rsL layout, and why

| Usual | Here | Reason |
|---|---|---|
| No Electron | The Electron app stays the main Windows and Linux version | It is installed and tested. The light version has not run on a real Windows PC yet. Open: retire Electron after that test. |
| Monorepo with an `apps/<app>/web` folder | The existing `src/` stays; only `apps/` and `packages/core` are new | Moving every file would make the history hard to read and change nothing for the user. |
| All Core Kit modules | Storage, crypto and platform only | The app already has its own identity, languages and licensing. |
| pnpm | npm | The project already has an npm lockfile. |
| Move old data | None | The light version installs beside the full one and starts empty. Settings can be exported and imported. |

## Port audit

| Feature | Windows (WebView2) | Mac, iPhone (WKWebView) | Android | How it works in the new shells |
|---|---|---|---|---|
| Write files to a chosen folder | Yes | Mac yes, iPhone no | No | Desktop writes through Rust and never replaces a file unless asked. Phones and browsers get one file, or one ZIP. |
| Native save and open windows | Yes | Mac yes | No | Desktop: Tauri dialog. Phone: share sheet and file picker. |
| Settings and identity | Kept | WebKit may clear browser storage | Kept | SQLite in every shell. |
| Projects | Files | Mac files | No file system | Phone and browser keep them in the app, with backup and restore. |
| Print a report | Opens in the browser | Not reliable on iPhone | Not available | Desktop opens the browser. Phones share the HTML file. |
| PNG compression, hashes (Node modules) | No | No | No | Small replacements in `src/web/shims/`. |
| Dialogs that block (`confirm`, `prompt`) | Avoided | Avoided | Avoided | In-app dialogs (`src/web/dialogs.ts`). |
