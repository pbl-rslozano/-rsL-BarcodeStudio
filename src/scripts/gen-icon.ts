/**
 * Generates build/icon.ico (Windows) and build/icon.png from a programmatically
 * drawn 256x256 barcode motif. ICO embeds the PNG directly (Vista+ format).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = 256;

function crc32(buf: Buffer): number {
  let table = crc32 as unknown as { table?: Uint32Array };
  if (!table.table) {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    table.table = t;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table.table![(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  return Buffer.concat([len, Buffer.from(type, 'ascii'), data, (() => {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
    return c;
  })()]);
}

function encodePng(rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  let o = 0;
  for (let y = 0; y < SIZE; y++) {
    raw[o++] = 0;
    rgba.copy(raw, o, y * SIZE * 4, (y + 1) * SIZE * 4);
    o += SIZE * 4;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawIcon(): Buffer {
  const px = Buffer.alloc(SIZE * SIZE * 4);
  const set = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
  };
  const roundRect = (x0: number, y0: number, w: number, h: number, rad: number, col: [number, number, number]) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const dx = Math.max(x0 + rad - x, x - (x0 + w - 1 - rad), 0);
        const dy = Math.max(y0 + rad - y, y - (y0 + h - 1 - rad), 0);
        if (dx * dx + dy * dy <= rad * rad + 1) set(x, y, col[0], col[1], col[2]);
      }
    }
  };
  // Background tile (rounded, blue gradient-ish flat).
  roundRect(8, 8, SIZE - 16, SIZE - 16, 36, [29, 78, 216]);
  // Barcode bars (white) with varying widths.
  const bars: Array<[number, number]> = [
    [0, 3], [5, 2], [9, 1], [12, 4], [18, 2], [22, 1], [25, 3], [30, 2], [34, 1], [37, 4], [43, 2],
  ];
  const x0 = 44;
  const y0 = 60;
  const h = 100;
  for (const [off, w] of bars) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0 + off * 3; x < x0 + off * 3 + w * 3; x++) {
        set(x, y, 255, 255, 255);
      }
    }
  }
  // Digits row (white strip with blue "digits" = dashes).
  for (let y = 178; y < 196; y++) {
    for (let x = 44; x < 212; x++) set(x, y, 255, 255, 255);
  }
  for (let i = 0; i < 10; i++) {
    const dx = 52 + i * 16;
    for (let y = 183; y < 191; y++) {
      for (let x = dx; x < dx + 9; x++) set(x, y, 29, 78, 216);
    }
  }
  return px;
}

function pngToIco(png: Buffer): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);  // reserved
  header.writeUInt16LE(1, 2);  // type: icon
  header.writeUInt16LE(1, 4);  // image count
  const entry = Buffer.alloc(16);
  entry[0] = 0; // width 256 (0 = 256)
  entry[1] = 0; // height 256
  entry[2] = 0; // palette
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // offset
  return Buffer.concat([header, entry, png]);
}

const buildDir = path.join(__dirname, '..', '..', 'build');
fs.mkdirSync(buildDir, { recursive: true });
const png = encodePng(drawIcon());
fs.writeFileSync(path.join(buildDir, 'icon.ico'), pngToIco(png));
fs.writeFileSync(path.join(buildDir, 'icon.png'), png);
console.log('icon.ico + icon.png written to', buildDir);
