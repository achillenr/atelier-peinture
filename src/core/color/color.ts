import type { PaletteMode } from '../types';
import type { SeededRng } from '../math/rng';

/** Precomputed sRGB [0..255] -> Linear [0..1] lookup table. */
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// D65 reference white
const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;
const LAB_EPSILON = 216 / 24389; // (6/29)^3
const LAB_KAPPA = 24389 / 27;

const LAB_LUT_SIZE = 4096;
const LAB_LUT_MAX = 1.1;
const LAB_LUT_SCALE = LAB_LUT_SIZE / LAB_LUT_MAX;
const LAB_F_LUT = new Float32Array(LAB_LUT_SIZE + 2);
for (let i = 0; i <= LAB_LUT_SIZE + 1; i++) {
  const t = i / LAB_LUT_SCALE;
  LAB_F_LUT[i] = t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
}

function labF(t: number): number {
  if (t <= 0) return 16 / 116;
  if (t >= LAB_LUT_MAX) return Math.cbrt(t);
  const f = t * LAB_LUT_SCALE;
  const idx = f | 0;
  const frac = f - idx;
  return LAB_F_LUT[idx] + (LAB_F_LUT[idx + 1] - LAB_F_LUT[idx]) * frac;
}

function labFInv(t: number): number {
  const t3 = t * t * t;
  return t3 > LAB_EPSILON ? t3 : (116 * t - 16) / LAB_KAPPA;
}

function linearToSrgbByte(c: number): number {
  const clamped = c < 0 ? 0 : c > 1 ? 1 : c;
  const srgb =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  const byte = Math.round(srgb * 255);
  return byte < 0 ? 0 : byte > 255 ? 255 : byte;
}

export function clampByte(v: number): number {
  const r = Math.round(v);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Convert sRGB [0..255] into CIELAB [L, a, b]. */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lr = SRGB_TO_LINEAR[r < 0 ? 0 : r > 255 ? 255 : r | 0];
  const lg = SRGB_TO_LINEAR[g < 0 ? 0 : g > 255 ? 255 : g | 0];
  const lb = SRGB_TO_LINEAR[b < 0 ? 0 : b > 255 ? 255 : b | 0];

  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / XN;
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb) / YN;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / ZN;

  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Zero-allocation sRGB -> CIELAB write directly into TypedArrays. */
export function rgbToLabInto(
  r: number,
  g: number,
  b: number,
  outL: Float32Array,
  outA: Float32Array,
  outB: Float32Array,
  idx: number
): void {
  const lr = SRGB_TO_LINEAR[r < 0 ? 0 : r > 255 ? 255 : r | 0];
  const lg = SRGB_TO_LINEAR[g < 0 ? 0 : g > 255 ? 255 : g | 0];
  const lb = SRGB_TO_LINEAR[b < 0 ? 0 : b > 255 ? 255 : b | 0];

  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / XN;
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb) / YN;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / ZN;

  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);

  outL[idx] = 116 * fy - 16;
  outA[idx] = 500 * (fx - fy);
  outB[idx] = 200 * (fy - fz);
}

/** Convert CIELAB [L, a, b] back to sRGB [0..255]. */
export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const x = XN * labFInv(fx);
  const y = YN * labFInv(fy);
  const z = ZN * labFInv(fz);

  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;

  return [linearToSrgbByte(lr), linearToSrgbByte(lg), linearToSrgbByte(lb)];
}

/** Perceptual Euclidean CIELAB ΔE76 distance. */
export function deltaE(
  L1: number,
  a1: number,
  b1: number,
  L2: number,
  a2: number,
  b2: number
): number {
  const dL = L1 - L2;
  const da = a1 - a2;
  const db = b1 - b2;
  return Math.sqrt(dL * dL + da * da + db * db);
}

/** Squared perceptual CIELAB ΔE76 distance (avoids sqrt in tight inner loops). */
export function deltaE2(
  L1: number,
  a1: number,
  b1: number,
  L2: number,
  a2: number,
  b2: number
): number {
  const dL = L1 - L2;
  const da = a1 - a2;
  const db = b1 - b2;
  return dL * dL + da * da + db * db;
}

/** Perceptual relative luminance in [0..1] from sRGB bytes. */
export function relativeLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Convert RGB [0..255] to HSL ([0..1], [0..1], [0..1]). */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;

  if (max === min) {
    return [0, 0, l];
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h /= 6;
  return [h, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

/** Convert HSL ([0..1]^3) to sRGB [0..255]. */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 1) + 1) % 1;
  const ss = clamp01(s);
  const ll = clamp01(l);
  if (ss === 0) {
    const v = clampByte(ll * 255);
    return [v, v, v];
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  return [
    clampByte(hueToRgb(p, q, hh + 1 / 3) * 255),
    clampByte(hueToRgb(p, q, hh) * 255),
    clampByte(hueToRgb(p, q, hh - 1 / 3) * 255),
  ];
}

/** Boost mid-saturation pigment vibrance without clipping neutrals or highlights. */
export function applyVibrance(
  r: number,
  g: number,
  b: number,
  vibrance: number
): [number, number, number] {
  if (vibrance <= 0.001) return [r, g, b];
  const v = vibrance > 1.2 ? 1.2 : vibrance;
  const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
  const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
  const avg = (r + g + b) / 3;
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
  const amt = (1 - sat) * (sat > 0.04 ? 1 : sat * 25) * v * 0.95;
  return [
    clampByte(r + (r - avg) * amt),
    clampByte(g + (g - avg) * amt),
    clampByte(b + (b - avg) * amt),
  ];
}

/** Apply controlled organic color jitter (hue, saturation, lightness). */
export function applyColorJitter(
  r: number,
  g: number,
  b: number,
  jitter: number,
  rng: SeededRng
): [number, number, number] {
  if (jitter <= 0.0001) return [r, g, b];
  const [h, s, l] = rgbToHsl(r, g, b);
  const dh = (rng.next() - 0.5) * jitter * 0.14;
  const ds = (rng.next() - 0.5) * jitter * 0.25;
  const dl = (rng.next() - 0.5) * jitter * 0.22;
  return hslToRgb(h + dh, s + ds, l + dl);
}

export function rgbToHex(r: number, g: number, b: number): string {
  const rr = clampByte(r).toString(16).padStart(2, '0');
  const gg = clampByte(g).toString(16).padStart(2, '0');
  const bb = clampByte(b).toString(16).padStart(2, '0');
  return `#${rr}${gg}${bb}`;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

type ColorTuple = [number, number, number];

function lerpColor(a: ColorTuple, b: ColorTuple, t: number): ColorTuple {
  const k = clamp01(t);
  return [
    clampByte(a[0] + (b[0] - a[0]) * k),
    clampByte(a[1] + (b[1] - a[1]) * k),
    clampByte(a[2] + (b[2] - a[2]) * k),
  ];
}

/** Fast median-cut color quantization on sampled image pixels. */
function buildMedianCutPalette(rgba: Uint8ClampedArray, targetCount: number): ColorTuple[] {
  const totalPixels = Math.floor(rgba.length / 4);
  if (totalPixels === 0) return [[0, 0, 0]];

  const maxSamples = 6000;
  const stride = Math.max(1, Math.floor(totalPixels / maxSamples));
  const samples: ColorTuple[] = [];
  for (let i = 0; i < totalPixels; i += stride) {
    const o = i * 4;
    samples.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }

  let boxes: ColorTuple[][] = [samples];
  while (boxes.length < targetCount) {
    // Pick box with largest channel range * log(size)
    let bestIdx = -1;
    let bestScore = -1;
    let bestChannel: 0 | 1 | 2 = 0;

    for (let bi = 0; bi < boxes.length; bi++) {
      const box = boxes[bi];
      if (box.length < 2) continue;
      let minR = 255, maxR = 0;
      let minG = 255, maxG = 0;
      let minB = 255, maxB = 0;
      for (let k = 0; k < box.length; k++) {
        const [r, g, b] = box[k];
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (g < minG) minG = g;
        if (g > maxG) maxG = g;
        if (b < minB) minB = b;
        if (b > maxB) maxB = b;
      }
      const rRange = maxR - minR;
      const gRange = maxG - minG;
      const bRange = maxB - minB;
      const maxRange = Math.max(rRange, gRange, bRange);
      const score = maxRange * Math.sqrt(box.length);
      if (maxRange > 0 && score > bestScore) {
        bestScore = score;
        bestIdx = bi;
        bestChannel = rRange >= gRange && rRange >= bRange ? 0 : gRange >= bRange ? 1 : 2;
      }
    }

    if (bestIdx === -1) break;
    const chosen = boxes[bestIdx];
    chosen.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(chosen.length / 2);
    const left = chosen.slice(0, mid);
    const right = chosen.slice(mid);
    boxes.splice(bestIdx, 1, left, right);
  }

  return boxes.map((box) => {
    let sr = 0, sg = 0, sb = 0;
    for (let i = 0; i < box.length; i++) {
      sr += box[i][0];
      sg += box[i][1];
      sb += box[i][2];
    }
    const n = Math.max(1, box.length);
    return [clampByte(sr / n), clampByte(sg / n), clampByte(sb / n)];
  });
}

function findNearestColorIndex(r: number, g: number, b: number, palette: ColorTuple[]): number {
  let bestDist = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const dr = r - p[0];
    const dg = g - p[1];
    const db = b - p[2];
    // Weighted RGB distance approximating perceptual sensitivity
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Create a pixel-level palette mapper function for any PaletteMode.
 */
export function buildPaletteQuantizer(
  rgba: Uint8ClampedArray,
  mode: PaletteMode
): (r: number, g: number, b: number) => ColorTuple {
  if (mode === 'faithful') {
    return (r, g, b) => [r, g, b];
  }

  if (mode === 'graphite') {
    return (r, g, b) => {
      const lum = relativeLuminance(r, g, b);
      // Slight cool graphite cast
      const v = 28 + lum * (244 - 28);
      return [clampByte(v - 2), clampByte(v), clampByte(v + 4)];
    };
  }

  if (mode === 'charcoal') {
    return (r, g, b) => {
      const lum = relativeLuminance(r, g, b);
      // Deep contrast S-curve for velvety blacks and crisp paper whites
      const s = lum * lum * (3 - 2 * lum);
      const v = 14 + s * (238 - 14);
      const byte = clampByte(v);
      return [byte, clampByte(v - 1), clampByte(v - 3)];
    };
  }

  if (mode === 'sanguine-chalk') {
    const deepSepia: ColorTuple = [45, 24, 18];
    const sanguine: ColorTuple = [168, 76, 48];
    const midPaper: ColorTuple = [198, 168, 142];
    const whiteChalk: ColorTuple = [246, 240, 228];
    return (r, g, b) => {
      const lum = relativeLuminance(r, g, b);
      if (lum <= 0.36) {
        return lerpColor(deepSepia, sanguine, lum / 0.36);
      }
      if (lum <= 0.72) {
        return lerpColor(sanguine, midPaper, (lum - 0.36) / 0.36);
      }
      return lerpColor(midPaper, whiteChalk, (lum - 0.72) / 0.28);
    };
  }

  if (mode === 'sepia') {
    const darkBrown: ColorTuple = [36, 22, 14];
    const midSepia: ColorTuple = [142, 98, 62];
    const cream: ColorTuple = [244, 232, 208];
    return (r, g, b) => {
      const lum = relativeLuminance(r, g, b);
      if (lum <= 0.5) {
        return lerpColor(darkBrown, midSepia, lum * 2);
      }
      return lerpColor(midSepia, cream, (lum - 0.5) * 2);
    };
  }

  const count = mode === 'limited-12' ? 12 : 24;
  const palette = buildMedianCutPalette(rgba, count);
  // Lazy 32x32x32 RGB -> palette-index LUT (~32KB) for O(1) lookup across 1M+ pixels
  const lut = new Int8Array(32 * 32 * 32).fill(-1);
  return (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = lut[key];
    if (idx < 0) {
      idx = findNearestColorIndex(
        ((r >> 3) << 3) + 4,
        ((g >> 3) << 3) + 4,
        ((b >> 3) << 3) + 4,
        palette
      );
      lut[key] = idx;
    }
    return palette[idx];
  };
}
