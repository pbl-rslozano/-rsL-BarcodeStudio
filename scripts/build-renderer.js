// Bundles the renderer (TypeScript) into a single browser-safe IIFE bundle
// and copies static assets (index.html, styles, vendored fonts) next to it.
// Offline-first: every font and library is vendored and pinned — no CDN.
// Runs after `tsc -p tsconfig.main.json` as part of `npm run build`.
const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'dist', 'renderer');
fs.mkdirSync(outDir, { recursive: true });

for (const f of ['index.html', 'styles.css', 'rsl.css', 'batch-manager.css']) {
  fs.copyFileSync(path.join(root, 'src', 'renderer', f), path.join(outDir, f));
}

fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(outDir, 'icon.png')); // window icon

// Vendored fonts (SIL OFL 1.1) — @fontsource packages pinned in package.json.
const fontDir = path.join(outDir, 'fonts');
fs.mkdirSync(fontDir, { recursive: true });
const FONTS = [
  ['@fontsource/inter', ['inter-latin-300-normal.woff2', 'inter-latin-400-normal.woff2', 'inter-latin-600-normal.woff2', 'inter-latin-ext-400-normal.woff2', 'inter-cyrillic-400-normal.woff2', 'inter-cyrillic-600-normal.woff2']],
  ['@fontsource/space-grotesk', ['space-grotesk-latin-500-normal.woff2', 'space-grotesk-latin-700-normal.woff2']],
  ['@fontsource/jetbrains-mono', ['jetbrains-mono-latin-400-normal.woff2', 'jetbrains-mono-latin-600-normal.woff2']],
  ['@fontsource/noto-naskh-arabic', ['noto-naskh-arabic-arabic-400-normal.woff2', 'noto-naskh-arabic-arabic-600-normal.woff2']],
  ['@fontsource/noto-nastaliq-urdu', ['noto-nastaliq-urdu-arabic-400-normal.woff2']],
];
for (const [pkg, files] of FONTS) {
  for (const f of files) {
    const src = path.join(root, 'node_modules', pkg, 'files', f);
    if (!fs.existsSync(src)) { console.error(`missing font ${src}`); process.exit(1); }
    fs.copyFileSync(src, path.join(fontDir, f));
  }
}

esbuild
  .build({
    entryPoints: [path.join(root, 'src', 'renderer', 'app.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: path.join(outDir, 'app.js'),
    logLevel: 'info',
    minify: false,
    legalComments: 'eof',
    // Renderer runs with contextIsolation; no Node APIs are used.
    platform: 'browser',
  })
  .catch(() => process.exit(1));
