/**
 * Generates THIRD-PARTY-NOTICES.md from the installed dependencies'
 * package.json metadata (name, version, license, homepage, author).
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');
const modulesDir = path.join(root, 'node_modules');

interface Pkg { name: string; version: string; license?: string; homepage?: string; author?: string | { name?: string } }

function* walkModules(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      yield* walkModules(path.join(dir, entry.name));
      continue;
    }
    yield path.join(dir, entry.name);
  }
}

function authorName(a: Pkg['author']): string {
  if (!a) return 'unknown';
  return typeof a === 'string' ? a : a.name ?? 'unknown';
}

const rows: string[] = [];
for (const dir of walkModules(modulesDir)) {
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) continue;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as Pkg;
    if (!pkg.name || !pkg.license) continue;
    rows.push(`| ${pkg.name} | ${pkg.version} | ${pkg.license} | ${authorName(pkg.author)} | ${pkg.homepage ?? '—'} |`);
  } catch {
    // skip malformed
  }
}

const out = `# Third-party notices

This application uses the following open-source packages. Each is used under
the license indicated in its package metadata. This file lists them for
attribution and license-compliance purposes.

| Package | Version | License | Author | Homepage |
|---|---|---|---|---|
${rows.sort().join('\n')}

## Fonts

| Font | License |
|---|---|
| Liberation Sans (bundled for human-readable text rasterisation) | SIL Open Font License 1.1 |

## Notes

- **bwip-js** embeds the Barcode Writer in Pure PostScript (BWIPP) encoder.
  BWIPP is made available for any purpose; the project requests that users
  who benefit from it consider supporting the author — see the bwip-js
  repository for details.
- The application itself is distributed under the MIT license (see LICENSE).
`;

fs.writeFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), out);
console.log(`THIRD-PARTY-NOTICES.md written with ${rows.length} packages`);
