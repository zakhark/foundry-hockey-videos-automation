import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { APP_ROOT_DIR } from '../src/paths.mjs';

function blendPixel(png, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height || a <= 0) return;
  const idx = (png.width * y + x) << 2;
  const srcA = a / 255;
  const dstA = png.data[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  png.data[idx] = Math.round((r * srcA + png.data[idx] * dstA * (1 - srcA)) / outA);
  png.data[idx + 1] = Math.round((g * srcA + png.data[idx + 1] * dstA * (1 - srcA)) / outA);
  png.data[idx + 2] = Math.round((b * srcA + png.data[idx + 2] * dstA * (1 - srcA)) / outA);
  png.data[idx + 3] = Math.round(outA * 255);
}

function signedDistRoundedRect(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - (halfW - radius);
  const dy = Math.abs(py - cy) - (halfH - radius);
  const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inDist = Math.min(Math.max(dx, dy), 0);
  return outDist + inDist - radius;
}

function renderIconPng(size) {
  const png = new PNG({ width: size, height: size });
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;

  const bgHalf = size * 0.45;
  const bgRadius = size * 0.22;

  const rinkHalfW = size * 0.34;
  const rinkHalfH = size * 0.23;
  const rinkRadius = size * 0.09;
  const strokeHalf = Math.max(0.85, size * 0.036);

  const circleRadius = size * 0.085;
  const dotRadius = Math.max(1.2, size * 0.032);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Background rounded square (#101722 -> #182334 subtle vertical gradient)
      const dBg = signedDistRoundedRect(x, y, cx, cy, bgHalf, bgHalf, bgRadius);
      if (dBg < 1) {
        const alpha = Math.max(0, Math.min(1, 0.5 - dBg)) * 255;
        const t = y / Math.max(1, size - 1);
        const r = Math.round(16 + t * 8);
        const g = Math.round(23 + t * 12);
        const b = Math.round(35 + t * 18);
        blendPixel(png, x, y, r, g, b, alpha);
      }

      // Subtle inner rink ice fill
      const dRink = signedDistRoundedRect(x, y, cx, cy, rinkHalfW, rinkHalfH, rinkRadius);
      if (dRink < 0) {
        blendPixel(png, x, y, 56, 189, 248, 28);
      }

      // Center vertical line inside rink
      if (dRink < -strokeHalf * 0.4 && Math.abs(x - cx) <= Math.max(0.7, size * 0.018)) {
        blendPixel(png, x, y, 239, 68, 68, 220);
      }

      // Rink border (#38bdf8 sky blue)
      const dBorder = Math.abs(dRink) - strokeHalf;
      if (dBorder < 1) {
        const alpha = Math.max(0, Math.min(1, 0.5 - dBorder)) * 255;
        blendPixel(png, x, y, 56, 189, 248, alpha);
      }

      // Center faceoff circle (#38bdf8)
      const distCenter = Math.hypot(x - cx, y - cy);
      const dCircle = Math.abs(distCenter - circleRadius) - Math.max(0.7, size * 0.022);
      if (dCircle < 1) {
        const alpha = Math.max(0, Math.min(1, 0.5 - dCircle)) * 255;
        blendPixel(png, x, y, 125, 211, 252, alpha);
      }

      // Center puck dot (#f8fafc)
      const dDot = distCenter - dotRadius;
      if (dDot < 1) {
        const alpha = Math.max(0, Math.min(1, 0.5 - dDot)) * 255;
        blendPixel(png, x, y, 248, 250, 252, alpha);
      }
    }
  }

  return PNG.sync.write(png);
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(entries.length, 4);

  const dirSize = 16 * entries.length;
  let offset = 6 + dirSize;
  const dirEntries = [];

  for (const { size, pngBuf } of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(size >= 256 ? 0 : size, 0);
    dir.writeUInt8(size >= 256 ? 0 : size, 1);
    dir.writeUInt8(0, 2); // color palette
    dir.writeUInt8(0, 3); // reserved
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(pngBuf.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += pngBuf.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.pngBuf)]);
}

const outPath = path.join(APP_ROOT_DIR, 'windows', 'assets', 'icon.ico');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const sizes = [16, 32, 48, 256];
const entries = sizes.map((size) => ({ size, pngBuf: renderIconPng(size) }));
const icoBuf = buildIco(entries);
fs.writeFileSync(outPath, icoBuf);
console.log(`Generated ${outPath} (${icoBuf.length} bytes, sizes: ${sizes.join(', ')})`);
