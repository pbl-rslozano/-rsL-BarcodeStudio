// Draws every icon and start screen from src/shared/logo.ts. The results are committed.
// Run after `npm run build`; needs Playwright (NODE_PATH=$(npm root -g)).
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const { LOGO_SIZE: S, LOGO_DISC, LOGO_SMALL, logoParts, logoSvg } = require(path.join(root, 'dist', 'shared', 'logo.js'));
const svg = (w, h, body, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"${attrs}>${body}</svg>`;
const desktopIcon = logoSvg();
// Small sizes get thicker lines, or the orbits fade away.
const bolder = (s) => (s > 64 ? 1 : s > 32 ? 1.25 : s > 24 ? LOGO_SMALL : 1.8);
const icon = (s) => logoSvg('', { bold: bolder(s) });
const on = (body, scale) => svg(S, S, `${body}<g transform="translate(${S * (1 - scale) / 2} ${S * (1 - scale) / 2}) scale(${scale})">${logoParts()}</g>`);
const square = on(`<rect width="${S}" height="${S}" fill="${LOGO_DISC.color}"/>`, 1); // iOS rounds the corners itself
const round = on(`<circle cx="${S / 2}" cy="${S / 2}" r="${S / 2}" fill="${LOGO_DISC.color}"/>`, 0.84);
const foreground = on('', 0.66); // Android cuts off the outer third
const splash = (w, h) => {
  const s = Math.min(w, h) * 0.3;
  return svg(w, h, `<rect width="${w}" height="${h}" fill="#0B1B33"/>${logoSvg(` x="${(w - s) / 2}" y="${(h - s) / 2}" width="${s}" height="${s}"`)}`);
};

function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(([size, png], i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = size % 256; // 0 means 256
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(([, png]) => png)]);
}

function icns(images) {
  const parts = images.map(([type, png]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const draw = async (source, w, h = w, opaque = false) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${source.replace('<svg ', `<svg width="${w}" height="${h}" `)}`);
    return page.screenshot({ omitBackground: !opaque });
  };
  const save = (file, data) => fs.writeFileSync(path.join(root, file), data);

  const sizes = [];
  for (const s of [16, 24, 32, 48, 64, 128, 256]) sizes.push([s, await draw(icon(s), s)]);
  const by = Object.fromEntries(sizes);
  save('build/icon.ico', ico(sizes));
  save('build/icon.png', await draw(desktopIcon, 256));
  save('assets/app-icon/logo.svg', logoSvg());
  for (const s of [192, 512, 1024]) save(`assets/app-icon/icon-${s}.png`, await draw(desktopIcon, s));

  const tauri = 'apps/desktop/src-tauri/icons/';
  save(`${tauri}32x32.png`, by[32]);
  save(`${tauri}128x128.png`, by[128]);
  save(`${tauri}128x128@2x.png`, by[256]);
  save(`${tauri}icon.png`, await draw(desktopIcon, 512));
  save(`${tauri}icon.ico`, ico(sizes));
  save(`${tauri}icon.icns`, icns([['ic07', by[128]], ['ic08', by[256]], ['ic09', await draw(desktopIcon, 512)], ['ic10', await draw(desktopIcon, 1024)]]));

  const res = 'apps/mobile/android/app/src/main/res/';
  for (const [name, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
    save(`${res}mipmap-${name}/ic_launcher.png`, await draw(desktopIcon, 48 * k));
    save(`${res}mipmap-${name}/ic_launcher_round.png`, await draw(round, 48 * k));
    save(`${res}mipmap-${name}/ic_launcher_foreground.png`, await draw(foreground, 108 * k));
  }
  save(`${res}values/ic_launcher_background.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${LOGO_DISC.color}</color>\n</resources>\n`);
  for (const dir of fs.readdirSync(path.join(root, res)).filter((d) => d.startsWith('drawable') && fs.existsSync(path.join(root, res, d, 'splash.png')))) {
    const old = fs.readFileSync(path.join(root, res, dir, 'splash.png'));
    const [w, h] = [old.readUInt32BE(16), old.readUInt32BE(20)];
    save(`${res}${dir}/splash.png`, await draw(splash(w, h), w, h, true));
  }

  const ios = 'apps/mobile/ios/App/App/Assets.xcassets/';
  save(`${ios}AppIcon.appiconset/AppIcon-512@2x.png`, await draw(square, 1024, 1024, true));
  const big = await draw(splash(2732, 2732), 2732, 2732, true);
  for (const n of ['', '-1', '-2']) save(`${ios}Splash.imageset/splash-2732x2732${n}.png`, big);
  await browser.close();
  console.log('icons and start screens written');
})();
