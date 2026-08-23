/* gen-icons.js — 生成 PWA 图标（纯 Node，无第三方依赖）。
 * 用法：node tools/gen-icons.js
 * 输出：icons/icon-32.png、icon-180.png、icon-192.png、icon-512.png
 * 图案：渐变底 + 两张层叠的记忆卡片（白卡 + 三条彩色横杠）。 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/* ---------- PNG 编码 ---------- */

function crc32(buf) {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function encodePNG(size, pixelFn) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 4)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x, y);
      const off = y * (1 + size * 4) + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- 图形 ---------- */

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v) => Math.max(0, Math.min(1, v));

/** 圆角矩形覆盖率（点 px,py 相对矩形中心 x,y，宽 w 高 h，圆角 r） */
function roundRect(px, py, x, y, w, h, r) {
  const dx = Math.abs(px - x);
  const dy = Math.abs(py - y);
  const hw = w / 2 - r;
  const hh = h / 2 - r;
  if (dx <= hw || dy <= hh) return 1;
  const cx = dx - hw;
  const cy = dy - hh;
  const d = Math.sqrt(cx * cx + cy * cy) - r;
  return clamp(0.5 - d);
}

/** 带 alpha 的源色覆盖到目标色上（标准 over 合成） */
function over(sr, sg, sb, sa, dr, dg, db, da) {
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (sr * sa + dr * da * (1 - sa)) / outA,
    (sg * sa + dg * da * (1 - sa)) / outA,
    (sb * sa + db * da * (1 - sa)) / outA,
    outA,
  ];
}

function sample(px, py, size) {
  const t = (px + py) / (2 * size);
  const bg = [lerp(0x4f, 0x06, t), lerp(0x46, 0xb6, t), lerp(0xe5, 0xd4, t)];

  let dst = [0, 0, 0, 0];
  // 背景圆角方块（渐变）
  dst = over(bg[0], bg[1], bg[2], roundRect(px, py, size / 2, size / 2, size * 0.92, size * 0.92, size * 0.2), ...dst);
  // 后层卡片（半透明白，偏移）
  dst = over(255, 255, 255, 0.30 * roundRect(px, py, size * 0.46, size * 0.56, size * 0.5, size * 0.6, size * 0.09), ...dst);
  // 前层卡片（白）
  dst = over(255, 255, 255, roundRect(px, py, size * 0.54, size * 0.44, size * 0.5, size * 0.6, size * 0.09), ...dst);

  // 三条横杠（靛蓝 / 青 / 靛蓝），画在前层卡片上
  const bars = [
    { y: size * 0.44 - size * 0.13, c: [0x4f, 0x46, 0xe5] },
    { y: size * 0.44, c: [0x06, 0xb6, 0xd4] },
    { y: size * 0.44 + size * 0.13, c: [0x4f, 0x46, 0xe5] },
  ];
  for (const b of bars) {
    const a = roundRect(px, py, size * 0.54, b.y, size * 0.32, size * 0.055, size * 0.0275);
    if (a > 0) dst = over(b.c[0], b.c[1], b.c[2], a, ...dst);
  }
  return dst;
}

function icon(size) {
  const buf = encodePNG(size, (x, y) => {
    let r = 0, g = 0, b = 0, a = 0;
    // 2x2 超采样抗锯齿
    for (const sy of [0.25, 0.75]) {
      for (const sx of [0.25, 0.75]) {
        const c = sample(x + sx, y + sy, size);
        r += c[0]; g += c[1]; b += c[2]; a += c[3];
      }
    }
    return [Math.round(r / 4), Math.round(g / 4), Math.round(b / 4), Math.round((a / 4) * 255)];
  });
  return buf;
}

const outDir = path.join(__dirname, '..', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [32, 180, 192, 512]) {
  const buf = icon(size);
  const file = path.join(outDir, 'icon-' + size + '.png');
  fs.writeFileSync(file, buf);
  console.log('生成', file, '(' + buf.length + ' bytes)');
}
console.log('完成。');
