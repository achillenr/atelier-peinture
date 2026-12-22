import { describe, expect, it } from 'vitest';
import { computeOrientationField } from '../analysis/etf';
import {
  buildGuidanceMaps,
  buildStructuralAnalysis,
  composeGuidanceMaps,
} from '../analysis/guidanceMaps';
import { classifySourceImage } from '../analysis/sourceClassifier';
import {
  generateDemoIllustration,
  generateDemoPhoto,
} from '../samples/demoImages';

function angleDiffDeg(aRad: number, targetDeg: number): number {
  const aDeg = (aRad * 180) / Math.PI;
  // Tangent orientation has 180-deg symmetry
  let diff = ((aDeg - targetDeg) % 180 + 180) % 180;
  if (diff > 90) diff = 180 - diff;
  return diff;
}

describe('Adaptive Image Analysis & ETF', () => {
  it('computes accurate edge tangents on vertical and horizontal edges', () => {
    const w = 64;
    const h = 64;

    // Vertical stripe: edge runs vertically (90 deg)
    const lumV = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        lumV[y * w + x] = x < 32 ? 0.15 : 0.85;
      }
    }
    const fieldV = computeOrientationField(lumV, w, h, 3);
    const centerV = fieldV.angleMap[32 * w + 32];
    expect(angleDiffDeg(centerV, 90)).toBeLessThan(5);

    // Horizontal stripe: edge runs horizontally (0 deg)
    const lumH = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        lumH[y * w + x] = y < 32 ? 0.15 : 0.85;
      }
    }
    const fieldH = computeOrientationField(lumH, w, h, 3);
    const centerH = fieldH.angleMap[32 * w + 32];
    expect(angleDiffDeg(centerH, 0)).toBeLessThan(5);
  });

  it('distinguishes photographic scenes from flat-fill illustrations', () => {
    const photo = generateDemoPhoto(256, 192);
    const photoCls = classifySourceImage(photo.rgba, photo.width, photo.height);
    expect(photoCls.detectedKind).toBe('photo');
    expect(photoCls.confidence).toBeGreaterThan(0.55);

    const illus = generateDemoIllustration(256, 192);
    const illusCls = classifySourceImage(illus.rgba, illus.width, illus.height);
    expect(illusCls.detectedKind).toBe('illustration');
    expect(illusCls.confidence).toBeGreaterThan(0.55);
  });

  it('split structural analysis + palette composition matches buildGuidanceMaps identically', () => {
    const photo = generateDemoPhoto(128, 96);
    const full = buildGuidanceMaps(photo.rgba, 128, 96, 'auto', 'sanguine-chalk');
    const structural = buildStructuralAnalysis(photo.rgba, 128, 96, 'auto');
    const composed = composeGuidanceMaps(structural, photo.rgba, 'sanguine-chalk');

    expect(composed.effectiveKind).toBe(full.effectiveKind);
    expect(Array.from(composed.angleMap)).toEqual(Array.from(full.angleMap));
    expect(Array.from(composed.targetRgba)).toEqual(Array.from(full.targetRgba));
  });

  it('detects isoluminant color boundaries via 3-channel CIELAB vector tensor', () => {
    const w = 64;
    const h = 64;

    // 1. Flat luminance + vertical jump purely in a* chromatic channel
    const flatLum = new Float32Array(w * h).fill(0.5);
    const chA = new Float32Array(w * h);
    const chB = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        chA[y * w + x] = x < 32 ? 0.65 : -0.55;
      }
    }
    const isoField = computeOrientationField(flatLum, w, h, 3, chA, chB);
    expect(isoField.gradMag[32 * w + 32]).toBeGreaterThan(0.15);
    expect(isoField.coherenceMap[32 * w + 32]).toBeGreaterThan(0.75);
    expect(angleDiffDeg(isoField.angleMap[32 * w + 32], 90)).toBeLessThan(6);

    // 2. Equiluminant RGB red vs cyan vertical boundary in buildStructuralAnalysis
    const isoRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (x < 32) {
          // Luminance ~ 0.30
          isoRgba[o] = 220;
          isoRgba[o + 1] = 75;
          isoRgba[o + 2] = 75;
        } else {
          // Matched luminance ~ 0.30, opposite hue
          isoRgba[o] = 20;
          isoRgba[o + 1] = 158;
          isoRgba[o + 2] = 175;
        }
        isoRgba[o + 3] = 255;
      }
    }
    const structural = buildStructuralAnalysis(isoRgba, w, h, 'illustration');
    expect(structural.coherenceMap[32 * w + 32]).toBeGreaterThan(0.7);
    expect(angleDiffDeg(structural.angleMap[32 * w + 32], 90)).toBeLessThan(8);
  });
});
