// Targeted geometry measurements from bwip-js reference renders.
const bwipjs = require('bwip-js/node');
const zlib = require('zlib');

function decodePng(buf) {
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const rowOut = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? rowOut[x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      let v = rowIn[x];
      if (filter === 1) v = (v + a) & 0xff;
      else if (filter === 2) v = (v + b) & 0xff;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      rowOut[x] = v;
    }
  }
  return { width, height, channels, data: out };
}

const render = (bcid, text, opts) =>
  bwipjs.toBuffer({ bcid, text, ...opts }).then((b) => decodePng(Buffer.from(b)));

function isDark(img, x, y) {
  const i = (y * img.width + x) * img.channels;
  if (img.channels === 4 && img.data[i + 3] < 128) return false;
  if (img.channels === 1) return img.data[i] < 128;
  const l = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
  return l < 128;
}

// Vertical extent of dark pixels in a column
function colExtent(img, x) {
  let first = -1, last = -1;
  for (let y = 0; y < img.height; y++) {
    if (isDark(img, x, y)) { if (first < 0) first = y; last = y; }
  }
  return { first, last };
}

// Horizontal extent of dark pixels in a row
function rowExtent(img, y) {
  let first = -1, last = -1;
  for (let x = 0; x < img.width; x++) {
    if (isDark(img, x, y)) { if (first < 0) first = x; last = x; }
  }
  return { first, last };
}

function darkColsInRow(img, y) {
  const runs = [];
  let start = -1;
  for (let x = 0; x <= img.width; x++) {
    const d = x < img.width ? isDark(img, x, y) : false;
    if (d && start < 0) start = x;
    if (!d && start >= 0) { runs.push([start, x - 1]); start = -1; }
  }
  return runs;
}

(async () => {
  // ===== ITF-14 =====
  const itf = await render('itf14', '12345678901231', { scale: 10, height: 30 });
  console.log('itf14 img:', itf.width, 'x', itf.height);
  // scale=10 → 1 module = 10px? measure column extents:
  // pick x=5 (in left border extension), x=150 (inside bars), x=itf.width-5 (right border)
  console.log('col x=5:', JSON.stringify(colExtent(itf, 5)));
  console.log('col x=150:', JSON.stringify(colExtent(itf, 150)));
  console.log('col x=' + (itf.width - 5) + ':', JSON.stringify(colExtent(itf, itf.width - 5)));
  // Row runs at middle of bars area (to find where bars start horizontally)
  console.log('row y=150 runs(first6):', JSON.stringify(darkColsInRow(itf, 150).slice(0, 6)));
  // Bearer thickness: at column x=5 (left extension) count dark rows
  const ext = colExtent(itf, 5);
  console.log('bearer rows at x=5: first', ext.first, 'last', ext.last);
  // find the two bands at x=5
  const bands = [];
  let s = -1;
  for (let y = 0; y <= itf.height; y++) {
    const d = y < itf.height ? isDark(itf, 5, y) : false;
    if (d && s < 0) s = y;
    if (!d && s >= 0) { bands.push([s, y - 1]); s = -1; }
  }
  console.log('bands at x=5:', JSON.stringify(bands));

  // ===== EAN-13 =====
  const ean = await render('ean13', '5901234123457', { scale: 10, height: 60 });
  console.log('\nean13 img:', ean.width, 'x', ean.height);
  const midTop = darkColsInRow(ean, 10);       // bars near top
  const runsTop = midTop;
  // guard bars = bars that extend to bottom; check which columns are dark near bottom (text area)
  const yBottomText = ean.height - 30;         // inside text zone
  const bottomCols = darkColsInRow(ean, yBottomText);
  console.log('runs at y=10 (first4):', JSON.stringify(runsTop.slice(0, 4)), '... total', runsTop.length);
  console.log('dark runs at y=' + yBottomText + ':', JSON.stringify(bottomCols));
  // extent of first bar column and a data bar column
  const firstBarX = runsTop[0][0] + 1;
  console.log('col firstBar+1 extent:', JSON.stringify(colExtent(ean, firstBarX)));
  // find a bar that is NOT a guard: take runsTop[6]
  const dataBarX = runsTop[6][0] + 1;
  console.log('col dataBar extent:', JSON.stringify(colExtent(ean, dataBarX)));

  // ===== UPC-A =====
  const upca = await render('upca', '036000291452', { scale: 10, height: 60 });
  console.log('\nupca img:', upca.width, 'x', upca.height);
  const runsTopU = darkColsInRow(upca, 10);
  const bottomColsU = darkColsInRow(upca, upca.height - 30);
  console.log('runs at y=10 total', runsTopU.length, 'first3:', JSON.stringify(runsTopU.slice(0, 3)));
  console.log('dark runs at bottom-text zone:', JSON.stringify(bottomColsU));
  console.log('col firstBar extent:', JSON.stringify(colExtent(upca, runsTopU[0][0] + 1)));
  console.log('col dataBar(6) extent:', JSON.stringify(colExtent(upca, runsTopU[6][0] + 1)));

  // ===== EAN-8 / UPC-E =====
  const ean8 = await render('ean8', '96385074', { scale: 10, height: 60 });
  const runsE8 = darkColsInRow(ean8, 10);
  console.log('\nean8 img:', ean8.width, 'x', ean8.height, 'bars top:', runsE8.length, 'first:', JSON.stringify(runsE8.slice(0, 3)));
  console.log('dark runs at bottom:', JSON.stringify(darkColsInRow(ean8, ean8.height - 30)));
  const upce = await render('upce', '04252614', { scale: 10, height: 60 });
  const runsUE = darkColsInRow(upce, 10);
  console.log('\nupce img:', upce.width, 'x', upce.height, 'bars top:', runsUE.length, 'first:', JSON.stringify(runsUE.slice(0, 3)));
  console.log('dark runs at bottom:', JSON.stringify(darkColsInRow(upce, upce.height - 30)));
  console.log('upce col firstBar extent:', JSON.stringify(colExtent(upce, runsUE[0][0] + 1)));
  console.log('upce col dataBar(4) extent:', JSON.stringify(colExtent(upce, runsUE[4][0] + 1)));
})();
