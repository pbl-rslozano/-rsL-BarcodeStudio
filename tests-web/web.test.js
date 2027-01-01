// Drives dist-web/ in Chromium: `npm run build:web && npm run test:web` (needs Playwright).
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.join(__dirname, '..', 'dist');
const { readZip } = require(path.join(dist, 'shared', 'batch', 'zip.js'));
const { runJob } = require(path.join(dist, 'shared', 'batch', 'engine.js'));
const { decodePng } = require(path.join(dist, 'shared', 'batch', 'readback.js'));
const { rawFnNode } = require(path.join(dist, 'main', 'bwip-raw.js'));

const root = path.join(__dirname, '..', 'dist-web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const FORMATS = ['ai', 'svg', 'pdf', 'eps', 'dxf', 'png', 'jpeg', 'tiff', 'bmp'];
const RECORDS = [
  { data: '9520002000019', symbology: 'ean13', product: 'Demo Item 100g', sku: 'DI-100', selected: true },
  { data: '(01)19520002000016(10)LOT42', symbology: 'gs1-128', product: 'Demo Item case', selected: true },
  { data: '(01)09520002000019(17)271231', symbology: 'gs1datamatrix', product: 'Demo Item DM', selected: true },
];
let server, browser, url;

before(async () => {
  server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser.close(); server.close(); });

/** A fresh browser profile with the first-run setup skipped. */
async function open(options = {}) {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 768 }, ...options });
  await context.addInitScript(() => { delete window.showSaveFilePicker; try { sessionStorage.setItem('rsl-splash', '1'); } catch { /* */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.problems = [];
  page.on('console', (m) => { if (m.type() === 'error') page.problems.push(m.text()); });
  page.on('pageerror', (e) => page.problems.push(String(e)));
  await page.goto(url);
  await page.click('#wz-skip');
  await page.waitForFunction(() => document.querySelector('#symbology')?.options.length > 10);
  return page;
}
const saved = async (page, act) => {
  const [d] = await Promise.all([page.waitForEvent('download'), act()]);
  return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) };
};

test('batch export: the ZIP holds the same files the desktop app writes', async () => {
  const page = await open();
  const job = await page.evaluate(async ({ RECORDS, FORMATS }) => {
    const { settings } = await window.barcodeAPI.bem.getSettings();
    return { ...settings, records: RECORDS, formats: FORMATS, destination: '/Barcode Library', organize: ['symbology'], template: '{GTIN}_{PRODUCT}', zip: false, at: '2026-12-26T08:00:00.000Z' };
  }, { RECORDS, FORMATS });
  let result;
  const zip = await saved(page, async () => { result = await page.evaluate((j) => window.barcodeAPI.bem.run(j, {}), job); });
  assert.ok(result.ok, result.error);
  assert.equal(result.result.files.length, 27);
  for (const f of result.result.files) assert.ok(f.status === 'written' && f.integrity.ok, `${f.key} ${f.status} ${f.error ?? ''}`);
  const web = readZip(zip.data);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-web-'));
  const desk = await runJob({ ...job, destination: dir }, { rawFn: rawFnNode });
  assert.ok(desk.ok);
  const same = [];
  for (const f of desk.files) {
    const rel = path.relative(dir, f.path).replace(/\\/g, '/');
    assert.ok(web.has(rel), `missing ${rel}`);
    // PDF, AI and EPS carry the time they were made. PNG is compared by its pixels, because browsers compress differently.
    if (/\.(pdf|ai|eps)$/.test(rel)) continue;
    const a = web.get(rel), b = fs.readFileSync(f.path);
    if (rel.endsWith('.png')) assert.deepEqual(decodePng(a), decodePng(b), `different ${rel}`);
    else assert.ok(a.equals(b), `different ${rel}`);
    same.push(rel);
  }
  assert.equal(same.length, 18);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('single export from the export window, then the report', async () => {
  const page = await open();
  await page.evaluate(() => { const d = document.querySelector('#data'); d.value = '9520002000019'; d.dispatchEvent(new Event('input')); });
  await page.click('#btn-export');
  assert.equal(await page.isVisible('#btn-browse'), false);
  const file = await saved(page, () => page.click('#btn-export-run'));
  assert.ok(file.data.length > 500, file.name);
  await page.waitForSelector('#btn-report:not([disabled])');
  await page.click('#btn-report');
  await page.waitForSelector('.web-viewer iframe');
  assert.match(await page.frameLocator('.web-viewer iframe').locator('body').innerText(), /9520002000019/);
  const report = await saved(page, () => page.click('.web-viewer .dlg-foot >> text=Save'));
  assert.match(report.name, /\.html$/);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('a GS1 link makes the barcode; the details button is only in the full desktop app', async () => {
  const page = await open();
  await page.fill('#gs1link', 'https://example.com/01/19520002000016');
  await page.press('#gs1link', 'Enter');
  assert.equal(await page.inputValue('#data'), '19520002000016');
  assert.equal(await page.inputValue('#symbology'), 'itf14');
  assert.ok(await page.isHidden('#btn-gs1link-get'));
  assert.match(await page.innerText('.status-offline'), /no network access/);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('projects stay after a restart, and a backup restores them on another device', async () => {
  const page = await open();
  await page.evaluate(() => { const d = document.querySelector('#data'); d.value = '9520002000019'; d.dispatchEvent(new Event('input')); });
  await page.click('#btn-save');
  await page.fill('.web-dialog input', 'Demo Item');
  await page.click('.web-dialog >> text=Save >> nth=-1');
  await page.waitForFunction(() => document.querySelector('#recents')?.textContent.includes('Demo Item.bsproj'));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#recents')?.textContent.includes('Demo Item.bsproj'));
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  await page.click('#btn-open');
  const backup = await saved(page, () => page.click('text=Back up everything'));
  await page.click('.web-open');
  await page.waitForFunction(() => document.querySelector('#data').value === '9520002000019');
  await page.context().close();

  const other = await open();
  const restore = async (buffer) => {
    await other.click('#btn-open');
    const [chooser] = await Promise.all([other.waitForEvent('filechooser'), other.click('text=Restore a backup')]);
    await chooser.setFiles({ name: 'b.rslbak', mimeType: 'application/json', buffer });
    await other.click('.web-dialog[aria-label="Restore this backup?"] >> text="Restore"');
  };
  await restore(Buffer.from(backup.data.toString().replace('952000200001', '952000200002')));
  await other.waitForSelector('.web-dialog [role=status]:has-text("damaged")');
  await other.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  await restore(backup.data);
  await other.waitForSelector('.web-dialog [role=status]:has-text("Backup restored")');
  await other.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  await other.click('#btn-open');
  assert.match(await other.innerText('.web-projects'), /Demo Item/);
  await other.context().close();
});

test('unsaved work is not replaced without asking', async () => {
  const page = await open();
  await page.evaluate(() => { const d = document.querySelector('#data'); d.value = '9520002000019'; d.dispatchEvent(new Event('input')); });
  await page.click('#btn-new');
  await page.click('.web-dialog >> text=Cancel');
  assert.equal(await page.inputValue('#data'), '9520002000019');
  await page.click('#btn-new');
  await page.click(".web-dialog >> text=Don't save");
  await page.waitForFunction(() => document.querySelector('#data').value !== '9520002000019');
  await page.context().close();
});

test('works without a connection after the first visit', async () => {
  const page = await open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#symbology')?.options.length > 10);
  assert.match(await page.title(), /build \d{8}\.\d+/);
  await page.context().close();
});

for (const [name, width, height] of [['phone', 390, 844], ['tablet', 820, 1180], ['laptop', 1366, 768]]) {
  test(`${name}: nothing runs off the side, and buttons are big enough to touch`, async () => {
    const page = await open({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 });
    const check = async (where) => {
      const wide = await page.evaluate(() => {
        const top = [...document.querySelectorAll('dialog[open]')].pop();
        const box = top ?? document.documentElement;
        return { page: document.documentElement.scrollWidth - innerWidth, box: box.scrollWidth - box.clientWidth,
          small: matchMedia('(pointer: coarse)').matches ? [...(top ?? document).querySelectorAll('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).map((b) => `${b.id || b.className}:${Math.round(b.getBoundingClientRect().height)}`) : [] };
      });
      assert.ok(wide.page <= 0 && wide.box <= 0, `${where}: ${JSON.stringify(wide)}`);
      assert.deepEqual(wide.small, [], `${where}: small buttons`);
    };
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-main.png`) });
    await check('main');
    for (const [id, open] of [['export', '#btn-export'], ['batch', '#btn-bem'], ['projects', '#btn-open']]) {
      await page.evaluate((s) => document.querySelector(s).click(), open);
      await page.waitForSelector('dialog[open]');
      await page.waitForTimeout(300);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${id}.png`) });
      await check(id);
      await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    }
    await page.context().close();
  });
}
