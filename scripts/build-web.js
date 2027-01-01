// Builds dist-web/: one folder that runs as the web app and inside the Tauri
// and Capacitor shells. Runs after `npm run build`, with the same build number.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const from = path.join(root, 'dist', 'renderer');
const out = path.join(root, 'dist-web');
const web = (...p) => path.join(root, 'src', 'web', ...p);
const { APP_NAME, BUILD_ID, DISPLAY_VERSION } = require(path.join(root, 'dist', 'generated', 'build-info.js'));

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(from, out, { recursive: true });
fs.copyFileSync(web('web.css'), path.join(out, 'web.css'));

/** 'ipc:' and 'http://ipc.localhost' are Tauri's own bridge inside the app, not the network. */
const CONNECT = "connect-src 'self' ipc: http://ipc.localhost";
function replaceOnce(html, a, b) {
  if (html.split(a).length !== 2) throw new Error(`index.html: expected exactly one ${a}`);
  return html.replace(a, b);
}
let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
html = replaceOnce(html, "connect-src 'none'", CONNECT);
html = replaceOnce(html, '<script src="app.js"></script>', '<script src="bridge.js"></script>\n  <script src="app.js"></script>');
html = replaceOnce(html, '</head>', '  <link rel="stylesheet" href="web.css" />\n  <link rel="manifest" href="manifest.webmanifest" />\n  <link rel="apple-touch-icon" href="icon-192.png" />\n  <meta name="theme-color" content="#0B1B33" />\n</head>');
html = html.replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />');
fs.writeFileSync(path.join(out, 'index.html'), html);

for (const size of [192, 512]) fs.copyFileSync(path.join(root, 'assets', 'app-icon', `icon-${size}.png`), path.join(out, `icon-${size}.png`));
fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
  name: `rsL ${APP_NAME}`, short_name: APP_NAME, description: `Offline barcode generator ${DISPLAY_VERSION}`,
  start_url: './', scope: './', display: 'standalone', background_color: '#0B1B33', theme_color: '#0B1B33',
  icons: [192, 512].map((s) => ({ src: `icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png' })),
}, null, 2));

esbuild.buildSync({
  entryPoints: [web('bridge.ts')],
  outfile: path.join(out, 'bridge.js'),
  bundle: true, format: 'iife', platform: 'browser', target: 'es2022', legalComments: 'eof', logLevel: 'info',
  loader: { '.ttf': 'binary', '.md': 'text' },
  inject: [web('shims', 'globals.ts')],
  define: { __dirname: '"/~app"', global: 'globalThis' },
  alias: {
    'node:fs': web('shims', 'fs.ts'), fs: web('shims', 'fs.ts'),
    'node:fs/promises': web('shims', 'fs-promises.ts'),
    'node:path': web('shims', 'path.ts'),
    'node:zlib': web('shims', 'zlib.ts'),
    'node:crypto': web('shims', 'crypto.ts'),
  },
});

const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => path.relative(out, path.join(f.parentPath, f.name)).replace(/\\/g, '/')).sort();
fs.writeFileSync(path.join(out, 'sw.js'), fs.readFileSync(web('sw.js'), 'utf8')
  .replace('__BUILD__', BUILD_ID).replace('__FILES__', JSON.stringify(['./', ...files])));
console.log(`dist-web: build ${BUILD_ID}, ${files.length + 1} files`);
