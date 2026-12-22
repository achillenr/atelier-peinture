import type { GuidanceMaps, StrokeBounds, SubstrateId } from '../types';
import { clampByte, deltaE, deltaE2, rgbToLabInto } from '../color/color';
import { generatePaperHeightMap } from './paper';

/**
 * Direct pixel buffer surface holding current artwork RGBA, incremental CIELAB cache,
 * substrate height map, and impasto accumulation for physical medium simulation.
 */
export class PaintSurface {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  readonly labL: Float32Array;
  readonly labA: Float32Array;
  readonly labB: Float32Array;
  paperHeight: Float32Array;
  readonly impasto: Float32Array;
  readonly stampId: Uint32Array;
  readonly stampAlpha: Float32Array;
  readonly stampColorR: Float32Array;
  readonly stampColorG: Float32Array;
  readonly stampColorB: Float32Array;
  currentStampId = 0;
  paperColor: [number, number, number];
  grainIntensity: number;
  targetLabL: Float32Array | null = null;
  targetLabA: Float32Array | null = null;
  targetLabB: Float32Array | null = null;

  /** Bind target CIELAB reference channels for stroke edge-protection frisket masking. */
  setTargetLab(maps: GuidanceMaps | null): void {
    if (!maps) {
      this.targetLabL = null;
      this.targetLabA = null;
      this.targetLabB = null;
      return;
    }
    this.targetLabL = maps.labL;
    this.targetLabA = maps.labA;
    this.targetLabB = maps.labB;
  }

  /**
   * Frisket edge-protection mask at pixel `idx`: returns 1 when the target pixel's
   * CIELAB color agrees with the stroke pigment `(sL, sA, sB)`, smoothly falling off
   * to 0 across high-contrast boundaries to prevent strokes from bleeding over edges.
   */
  computeEdgeMask(
    idx: number,
    sL: number,
    sA: number,
    sB: number,
    tol2: number,
    outerTol2: number
  ): number {
    const tL = this.targetLabL;
    const tA = this.targetLabA;
    const tB = this.targetLabB;
    if (!tL || !tA || !tB) return 1;

    const de2 = deltaE2(tL[idx], tA[idx], tB[idx], sL, sA, sB);
    if (de2 <= tol2) return 1;
    if (de2 >= outerTol2) return 0;

    const t = (de2 - tol2) / (outerTol2 - tol2);
    const inv = 1 - t;
    return inv * inv;
  }

  constructor(
    width: number,
    height: number,
    substrate: SubstrateId,
    paperColor: [number, number, number],
    grainIntensity: number,
    seed: number,
    precomputedPaperHeight?: Float32Array
  ) {
    this.width = width;
    this.height = height;
    const n = width * height;
    this.rgba = new Uint8ClampedArray(n * 4);
    this.labL = new Float32Array(n);
    this.labA = new Float32Array(n);
    this.labB = new Float32Array(n);
    this.paperHeight =
      precomputedPaperHeight && precomputedPaperHeight.length === n
        ? precomputedPaperHeight
        : generatePaperHeightMap(width, height, substrate, seed);
    this.impasto = new Float32Array(n);
    this.stampId = new Uint32Array(n);
    this.stampAlpha = new Float32Array(n);
    this.stampColorR = new Float32Array(n);
    this.stampColorG = new Float32Array(n);
    this.stampColorB = new Float32Array(n);
    this.paperColor = [...paperColor];
    this.grainIntensity = grainIntensity;
    this.reset();
  }

  /** Reuse existing pixel buffers when canvas dimensions stay identical. */
  reconfigure(
    substrate: SubstrateId,
    paperColor: [number, number, number],
    grainIntensity: number,
    seed: number,
    precomputedPaperHeight?: Float32Array
  ): void {
    const n = this.width * this.height;
    this.paperHeight =
      precomputedPaperHeight && precomputedPaperHeight.length === n
        ? precomputedPaperHeight
        : generatePaperHeightMap(this.width, this.height, substrate, seed);
    this.paperColor = [...paperColor];
    this.grainIntensity = grainIntensity;
    this.reset();
  }

  /** O(1) per-stroke stamp mask initialization (prevents intra-stroke self-multiplication & tracks dirty pixels). */
  beginStrokeMask(): number {
    this.currentStampId = (this.currentStampId + 1) >>> 0;
    if (this.currentStampId === 0) {
      this.stampId.fill(0);
      this.currentStampId = 1;
    }
    return this.currentStampId;
  }

  /** Mark pixel touched during the active stroke so Lab sync touches ONLY painted pixels. */
  markDirtyPixel(idx: number): void {
    this.stampId[idx] = this.currentStampId;
  }

  recordStampPixel(
    idx: number,
    alpha: number,
    r: number,
    g: number,
    b: number
  ): void {
    const sid = this.currentStampId;
    if (this.stampId[idx] !== sid || alpha > this.stampAlpha[idx]) {
      this.stampId[idx] = sid;
      this.stampAlpha[idx] = alpha;
      this.stampColorR[idx] = r;
      this.stampColorG[idx] = g;
      this.stampColorB[idx] = b;
    }
  }

  /** Clear surface to textured substrate paper base and synchronize Lab cache. */
  reset(): void {
    const n = this.width * this.height;
    const [pr, pg, pb] = this.paperColor;
    const grain = this.grainIntensity;

    for (let i = 0; i < n; i++) {
      const shade = (this.paperHeight[i] - 0.5) * 18 * grain;
      const r = clampByte(pr + shade);
      const g = clampByte(pg + shade);
      const b = clampByte(pb + shade);
      const o = i * 4;
      this.rgba[o] = r;
      this.rgba[o + 1] = g;
      this.rgba[o + 2] = b;
      this.rgba[o + 3] = 255;
      this.impasto[i] = 0;
      rgbToLabInto(r, g, b, this.labL, this.labA, this.labB, i);
    }
  }

  /** Clamp-safe RGB pixel read into a caller-supplied 3-element array. */
  sampleRgb(x: number, y: number, out: [number, number, number]): void {
    const cx = x < 0 ? 0 : x >= this.width ? this.width - 1 : x | 0;
    const cy = y < 0 ? 0 : y >= this.height ? this.height - 1 : y | 0;
    const o = (cy * this.width + cx) * 4;
    out[0] = this.rgba[o];
    out[1] = this.rgba[o + 1];
    out[2] = this.rgba[o + 2];
  }

  /** Sample directional heightfield shading from accumulated impasto (light from upper-left). */
  sampleImpastoGradient(px: number, py: number): number {
    const xm = px > 0 ? px - 1 : 0;
    const xp = px < this.width - 1 ? px + 1 : this.width - 1;
    const ym = py > 0 ? py - 1 : 0;
    const yp = py < this.height - 1 ? py + 1 : this.height - 1;
    const gx = this.impasto[py * this.width + xm] - this.impasto[py * this.width + xp];
    const gy = this.impasto[ym * this.width + px] - this.impasto[yp * this.width + px];
    const raw = gx + gy;
    return raw < -1 ? -1 : raw > 1 ? 1 : raw;
  }

  /** Standard Porter-Duff over alpha composite onto opaque canvas. */
  blendPixelNormal(
    pixelIdx: number,
    sr: number,
    sg: number,
    sb: number,
    alpha: number
  ): void {
    if (alpha <= 0.001) return;
    const a = alpha > 1 ? 1 : alpha;
    const inv = 1 - a;
    const o = pixelIdx * 4;
    this.rgba[o] = clampByte(this.rgba[o] * inv + sr * a);
    this.rgba[o + 1] = clampByte(this.rgba[o + 1] * inv + sg * a);
    this.rgba[o + 2] = clampByte(this.rgba[o + 2] * inv + sb * a);
  }

  /**
   * Subtractive/multiplicative ink & glaze blend (alcohol markers & watercolor washes).
   * Darkens naturally at intersections while preserving pigment hue and preventing
   * repeated same-color strokes from collapsing into muddy black.
   */
  blendPixelMultiply(
    pixelIdx: number,
    sr: number,
    sg: number,
    sb: number,
    alpha: number,
    multiplyWeight = 0.42
  ): void {
    if (alpha <= 0.001) return;
    const a = alpha > 1 ? 1 : alpha;
    const o = pixelIdx * 4;
    const dr = this.rgba[o];
    const dg = this.rgba[o + 1];
    const db = this.rgba[o + 2];

    const mr = (dr * sr) / 255;
    const mg = (dg * sg) / 255;
    const mb = (db * sb) / 255;

    // Prevent same-hue overlaps from darkening excessively below ~76% of the pigment value
    const floorR = sr * 0.76;
    const floorG = sg * 0.76;
    const floorB = sb * 0.76;

    const rawR = mr * multiplyWeight + sr * (1 - multiplyWeight);
    const rawG = mg * multiplyWeight + sg * (1 - multiplyWeight);
    const rawB = mb * multiplyWeight + sb * (1 - multiplyWeight);

    const targetR = dr >= floorR ? Math.max(floorR, rawR) : rawR;
    const targetG = dg >= floorG ? Math.max(floorG, rawG) : rawG;
    const targetB = db >= floorB ? Math.max(floorB, rawB) : rawB;

    const inv = 1 - a;
    this.rgba[o] = clampByte(dr * inv + targetR * a);
    this.rgba[o + 1] = clampByte(dg * inv + targetG * a);
    this.rgba[o + 2] = clampByte(db * inv + targetB * a);
  }

  /** Apply recorded per-stroke mask once per pixel using subtractive/multiplicative blend and sync Lab. */
  commitMultiplyMask(bounds: StrokeBounds, multiplyWeight = 0.45): void {
    const x0 = Math.max(0, Math.floor(bounds.minX));
    const y0 = Math.max(0, Math.floor(bounds.minY));
    const x1 = Math.min(this.width - 1, Math.ceil(bounds.maxX));
    const y1 = Math.min(this.height - 1, Math.ceil(bounds.maxY));
    if (x1 < x0 || y1 < y0) return;

    const sid = this.currentStampId;
    for (let y = y0; y <= y1; y++) {
      let idx = y * this.width + x0;
      for (let x = x0; x <= x1; x++, idx++) {
        if (this.stampId[idx] !== sid) continue;
        this.blendPixelMultiply(
          idx,
          this.stampColorR[idx],
          this.stampColorG[idx],
          this.stampColorB[idx],
          this.stampAlpha[idx],
          multiplyWeight
        );
        const o = idx * 4;
        rgbToLabInto(
          this.rgba[o],
          this.rgba[o + 1],
          this.rgba[o + 2],
          this.labL,
          this.labA,
          this.labB,
          idx
        );
      }
    }
  }

  /** Synchronize CIELAB cache ONLY for pixels marked dirty during the current stroke. */
  syncDirtyLab(bounds: StrokeBounds): void {
    const x0 = Math.max(0, Math.floor(bounds.minX));
    const y0 = Math.max(0, Math.floor(bounds.minY));
    const x1 = Math.min(this.width - 1, Math.ceil(bounds.maxX));
    const y1 = Math.min(this.height - 1, Math.ceil(bounds.maxY));
    if (x1 < x0 || y1 < y0) return;

    const sid = this.currentStampId;
    for (let y = y0; y <= y1; y++) {
      let idx = y * this.width + x0;
      for (let x = x0; x <= x1; x++, idx++) {
        if (this.stampId[idx] !== sid) continue;
        const o = idx * 4;
        rgbToLabInto(
          this.rgba[o],
          this.rgba[o + 1],
          this.rgba[o + 2],
          this.labL,
          this.labA,
          this.labB,
          idx
        );
      }
    }
  }

  /** Synchronize CIELAB cache across the entire bounding box. */
  syncLabRegion(bounds: StrokeBounds): void {
    const x0 = Math.max(0, Math.floor(bounds.minX));
    const y0 = Math.max(0, Math.floor(bounds.minY));
    const x1 = Math.min(this.width - 1, Math.ceil(bounds.maxX));
    const y1 = Math.min(this.height - 1, Math.ceil(bounds.maxY));
    if (x1 < x0 || y1 < y0) return;

    for (let y = y0; y <= y1; y++) {
      let idx = y * this.width + x0;
      for (let x = x0; x <= x1; x++, idx++) {
        const o = idx * 4;
        rgbToLabInto(
          this.rgba[o],
          this.rgba[o + 1],
          this.rgba[o + 2],
          this.labL,
          this.labA,
          this.labB,
          idx
        );
      }
    }
  }

  /** Fast strided perceptual CIELAB ΔE error across canvas vs target. */
  computeMeanDeltaE(maps: GuidanceMaps, stride = 2): number {
    let sum = 0;
    let count = 0;
    const step = Math.max(1, stride | 0);
    for (let y = 0; y < this.height; y += step) {
      for (let x = 0; x < this.width; x += step) {
        const idx = y * this.width + x;
        sum += deltaE(
          this.labL[idx],
          this.labA[idx],
          this.labB[idx],
          maps.labL[idx],
          maps.labA[idx],
          maps.labB[idx]
        );
        count++;
      }
    }
    return count > 0 ? sum / count : 0;
  }
}
