// Builds the Android app (.apk) from dist-web/. Run after `npm run build:web`.
// Needs JDK 21, the Android SDK (ANDROID_HOME) and Node 24 (for the Capacitor tool).
// BS_KEYSTORE and BS_KEYSTORE_PASSWORD sign it; without them the file cannot be installed.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const mobile = path.join(root, 'apps', 'mobile');
const { BUILD_NUMBER, SHORT_VERSION } = require(path.join(root, 'dist', 'generated', 'build-info.js'));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

run(process.execPath, [path.join(root, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'), 'sync', 'android'], mobile);
run(path.join(mobile, 'android', 'gradlew'), ['--no-daemon', 'assembleRelease'], path.join(mobile, 'android'));

const dir = path.join(mobile, 'android', 'app', 'build', 'outputs', 'apk', 'release');
const apk = fs.readdirSync(dir).find((f) => f.endsWith('.apk'));
const out = path.join(root, 'release', `rsL-BarcodeStudio-${SHORT_VERSION}-build${BUILD_NUMBER}-android${/unsigned/.test(apk) ? '-UNSIGNED' : ''}.apk`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(path.join(dir, apk), out);
console.log(out);
