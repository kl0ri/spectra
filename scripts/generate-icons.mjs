#!/usr/bin/env node
/**
 * Zero-dependency PNG icon generator for SPECTRA PWA & iOS Home Screen.
 * Renders a crisp, minimal futuristic industrial optical aperture glyph on OLED obsidian.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = join(__dirname, '..', 'icons');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, height, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
  const idx = (y * width + x) * 4;
  const alpha = Math.min(1, Math.max(0, a));
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function renderSpectraIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const unit = size / 512;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Subtle machined dark obsidian radial background
      const radial = Math.max(0, 1 - dist / (size * 0.72));
      const bg = Math.round(7 + radial * 14);
      const idx = (y * size + x) * 4;
      rgba[idx] = bg;
      rgba[idx + 1] = bg + 1;
      rgba[idx + 2] = bg + 3;
      rgba[idx + 3] = 255;

      // Outer precision ring
      const outerR = 166 * unit;
      const outerThick = 3.5 * unit;
      const dOuter = Math.abs(dist - outerR);
      if (dOuter < outerThick + 1) {
        const cov = Math.max(0, Math.min(1, outerThick + 0.5 - dOuter));
        blendPixel(rgba, size, size, x, y, 242, 244, 247, cov * 0.28);
      }

      // Inner optical ring with horizontal gap
      const innerR = 112 * unit;
      const innerThick = 6 * unit;
      const dInner = Math.abs(dist - innerR);
      const inGap = Math.abs(dy) < 22 * unit && Math.abs(dx) > 70 * unit;
      if (!inGap && dInner < innerThick + 1) {
        const cov = Math.max(0, Math.min(1, innerThick + 0.5 - dInner));
        blendPixel(rgba, size, size, x, y, 242, 244, 247, cov * 0.92);
      }

      // Corner optical viewfinder brackets
      const bHalf = 196 * unit;
      const bLen = 44 * unit;
      const bThick = 5 * unit;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      const onHorizBracket =
        Math.abs(ay - bHalf) < bThick && ax >= bHalf - bLen && ax <= bHalf + bThick;
      const onVertBracket =
        Math.abs(ax - bHalf) < bThick && ay >= bHalf - bLen && ay <= bHalf + bThick;
      if (onHorizBracket || onVertBracket) {
        blendPixel(rgba, size, size, x, y, 242, 244, 247, 0.55);
      }

      // Horizontal reticle ticks
      const onAxisTick =
        Math.abs(dy) < 2.5 * unit && ax > 42 * unit && ax < 84 * unit;
      if (onAxisTick) {
        blendPixel(rgba, size, size, x, y, 242, 244, 247, 0.72);
      }

      // Precision aerospace amber optical center dot
      const centerR = 15 * unit;
      if (dist < centerR + 1.5) {
        const cov = Math.max(0, Math.min(1, centerR + 0.5 - dist));
        blendPixel(rgba, size, size, x, y, 229, 169, 59, cov);
      }
    }
  }

  return encodePNG(size, size, rgba);
}

mkdirSync(ICONS_DIR, { recursive: true });
for (const size of [180, 192, 512]) {
  const png = renderSpectraIcon(size);
  writeFileSync(join(ICONS_DIR, `icon-${size}.png`), png);
}
console.log('Generated SPECTRA icons in icons/ (180, 192, 512).');
