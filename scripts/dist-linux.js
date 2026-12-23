// Packages the compiled app (dist/) for Linux: a .deb and an AppImage, both 64-bit.
// The build ID becomes the .deb revision (1.3.0-<yyyymmdd>), so a newer build upgrades an older one.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { BUILD_ID, SHORT_VERSION } = require(path.join(root, 'dist', 'generated', 'build-info.js'));
const name = `rsL-BarcodeStudio-${SHORT_VERSION}-${BUILD_ID.slice(0, 4)}-linux`;

execFileSync(process.execPath, [
  require.resolve('electron-builder/cli.js'), '--linux', '--x64', '--publish', 'never',
  '-c.productName=rsL Barcode Studio',
  `-c.buildNumber=${BUILD_ID}`,
  `-c.linux.artifactName=${name}-\${arch}.\${ext}`,
], { cwd: root, stdio: 'inherit' });
