import fs from "node:fs";
import { createRequire } from "node:module";
import type { BBox } from "./types.js";

const png = (createRequire(import.meta.url)("@pdf-lib/upng") as {
  default: typeof import("@pdf-lib/upng");
}).default;

export function readPng(file: string): { pixels: Uint8Array; width: number; height: number } {
  const bytes = Uint8Array.from(fs.readFileSync(file));
  const decoded = png.decode(bytes.buffer);
  return { width: decoded.width, height: decoded.height, pixels: new Uint8Array(png.toRGBA8(decoded)[0]) };
}

function bounds(image: ReturnType<typeof readPng>, [x1, y1, x2, y2]: BBox) {
  return [Math.floor(x1 * image.width), Math.floor(y1 * image.height),
    Math.ceil(x2 * image.width), Math.ceil(y2 * image.height)] as const;
}

export function cropPng(file: string, bbox: BBox, deglare: boolean): Buffer {
  const image = readPng(file);
  const [left, top, right, bottom] = bounds(image, bbox);
  const width = Math.ceil((right - left) * 2.5);
  const height = Math.ceil((bottom - top) * 2.5);
  const pixels = new Uint8Array(width * height * 4);
  const histogram = new Uint32Array(256);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const offset = (y * image.width + x) * 4;
      histogram[luma(image.pixels, offset)]++;
    }
  }
  const total = (right - left) * (bottom - top);
  const low = percentile(histogram, total, 0.01);
  const high = percentile(histogram, total, 0.99);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sourceX = left + Math.floor(x * (right - left) / width);
      const sourceY = top + Math.floor(y * (bottom - top) / height);
      const source = (sourceY * image.width + sourceX) * 4;
      const dest = (y * width + x) * 4;
      const enhance = deglare && high > low && luma(image.pixels, source) < 246;
      for (let c = 0; c < 3; c++) {
        const value = image.pixels[source + c];
        const stretched = Math.min(244, Math.max(0, (value - low) * 255 / Math.max(1, high - low)));
        pixels[dest + c] = enhance ? Math.round(value * 0.55 + stretched * 0.45) : value;
      }
      pixels[dest + 3] = image.pixels[source + 3];
    }
  }
  return Buffer.from(png.encode([pixels.buffer], width, height, 0));
}

function luma(pixels: Uint8Array, offset: number): number {
  return Math.round(pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114);
}

function percentile(histogram: Uint32Array, count: number, fraction: number): number {
  let cumulative = 0;
  for (let i = 0; i < histogram.length; i++) {
    cumulative += histogram[i];
    if (cumulative > (count - 1) * fraction) return i;
  }
  return 255;
}

// Same synthetic plate layout and stroke checks as the vision worker.
export function hasCrossedBin(file: string, [x1, y1, x2, y2]: BBox): boolean {
  const width = x2 - x1;
  const height = y2 - y1;
  const bbox: BBox = [x2 + width * 0.4, y1 - height * 0.2, x2 + width * 1.18, y2 + height * 0.63];
  if (bbox.some(value => value < 0 || value > 1)) return false;
  const image = readPng(file);
  const [left, top, right, bottom] = bounds(image, bbox);
  const cols = right - left;
  const rows = bottom - top;
  if (Math.min(cols, rows) < 10) return false;
  const levels = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, (_, x) => luma(image.pixels, ((y + top) * image.width + x + left) * 4)));
  const histogram = new Uint32Array(256);
  for (const row of levels) for (const value of row) histogram[value]++;
  const low = percentile(histogram, cols * rows, 0.1);
  const high = percentile(histogram, cols * rows, 0.95);
  if (high - low < 45) return false;
  const threshold = (low + high) / 2;
  for (const reverse of [false, true]) {
    let hits = 0;
    for (let i = 0; i < 20; i++) {
      const y = Math.round((0.04 + 0.82 * i / 19) * (rows - 1));
      const x = Math.round((0.04 + 0.92 * (reverse ? 19 - i : i) / 19) * (cols - 1));
      if (levels.slice(Math.max(0, y - 2), y + 3)
        .some(row => row.slice(Math.max(0, x - 2), x + 3).some(value => value > threshold))) hits++;
    }
    if (hits < 15) return false;
  }
  return levels.slice(Math.round(rows * 0.91)).some(row => row.filter(value => value > threshold).length / cols >= 0.65);
}
