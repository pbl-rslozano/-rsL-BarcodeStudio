// Builds the light desktop app (Tauri) from dist-web/. Run after `npm run build:web`.
//   node scripts/dist-desktop.js                             for this computer
//   node scripts/dist-desktop.js --target x86_64-pc-windows-gnu   Windows, from Linux (needs mingw-w64 and nsis)
// Extra arguments go to `tauri build`.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const desktop = path.join(root, 'apps', 'desktop');
const pkg = require(path.join(root, 'package.json'));
const { BUILD_ID, BUILD_NUMBER, DISPLAY_VERSION } = require(path.join(root, 'dist', 'generated', 'build-info.js'));

// Windows and macOS compare versions number by number, so the build number is the last part: 1.3.47.
const [major, minor] = pkg.version.split('.');
const edition = pkg.rslEdition ? { productName: 'rsL Barcode Studio Light Free', identifier: `com.barcodestudio.light.${pkg.rslEdition}` } : {};
const conf = path.join(desktop, 'src-tauri', 'tauri.build.conf.json');
fs.writeFileSync(conf, JSON.stringify({ version: `${major}.${minor}.${BUILD_NUMBER}`, ...edition,
  app: { windows: [{ ...require(path.join(desktop, 'src-tauri', 'tauri.conf.json')).app.windows[0], title: `rsL Barcode Studio · ${DISPLAY_VERSION} · build ${BUILD_ID}` }] } }, null, 2));

execFileSync(process.execPath, [path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--config', conf, ...process.argv.slice(2)], { cwd: desktop, stdio: 'inherit' });
