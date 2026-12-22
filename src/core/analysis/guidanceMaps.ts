import type {
  DetectedSourceKind,
  GuidanceMaps,
  PaletteMode,
  SourceClassification,
  SourceMode,
} from '../types';
import {
  buildPaletteQuantizer,
  relativeLuminance,
  rgbToLabInto,
} from '../color/color';
import { classifySourceImage } from './sourceClassifier';
import { computeOrientationField } from './etf';

export interface StructuralAnalysis {
  width: number;
  height: number;
  classification: SourceClassification;
  effectiveKind: DetectedSourceKind;
  angleMap: Float32Array;
  coherenceMap: Float32Array;
  gradMag: Float32Array;
  saliencyMap: Float32Array;
  edgeMap: Float32Array;
}

const EXP_LUT_SIZE = 512;
const EXP_LUT_MAX = 6.0;
const EXP_LUT_SCALE = EXP_LUT_SIZE / EXP_LUT_MAX;
const EXP_LUT = new Float32Array(EXP_LUT_SIZE + 2);
for (let i = 0; i <= EXP_LUT_SIZE + 1; i++) {
  EXP_LUT[i] = Math.exp(-(i / EXP_LUT_SCALE));
}

function fastExpNeg(x: number): number {
  if (x <= 0) return 1;
  if (x >= EXP_LUT_MAX) return 0;
  const f = x * EXP_LUT_SCALE;
  const idx = f | 0;
  return EXP_LUT[idx] + (EXP_LUT[idx + 1] - EXP_LUT[idx]) * (f - idx);
}

/**
 * Zero-allocation 3x3 edge-preserving bilateral filter on analysis luminance.
 * Used ONLY for guidance/orientation stability on noisy photographic sources;
 * never modifies target colors.
 */
function bilateralSmooth3x3(
  src: Float32Array,
  width: number,
  height: number,
  sigmaRange = 0.085
): Float32Array {
  const dst = new Float32Array(width * height);
  const invTwoSigma2 = 1 / (2 * sigmaRange * sigmaRange);

  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    const rowM = ym * width;
    const rowC = y * width;
    const rowP = yp * width;

    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const idx = rowC + x;
      const center = src[idx];

      let wSum = 1.0;
      let vSum = center;

      // Top-left (0.5)
      let val = src[rowM + xm];
      let d = val - center;
      let w = 0.5 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Top (0.75)
      val = src[rowM + x];
      d = val - center;
      w = 0.75 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Top-right (0.5)
      val = src[rowM + xp];
      d = val - center;
      w = 0.5 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Left (0.75)
      val = src[rowC + xm];
      d = val - center;
      w = 0.75 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Right (0.75)
      val = src[rowC + xp];
      d = val - center;
      w = 0.75 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Bottom-left (0.5)
      val = src[rowP + xm];
      d = val - center;
      w = 0.5 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Bottom (0.75)
      val = src[rowP + x];
      d = val - center;
      w = 0.75 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      // Bottom-right (0.5)
      val = src[rowP + xp];
      d = val - center;
      w = 0.5 * fastExpNeg(d * d * invTwoSigma2);
      wSum += w;
      vSum += w * val;

      dst[idx] = vSum / wSum;
    }
  }
  return dst;
}

/**
 * Computes palette-independent structural guidance maps (classification, ETF tangent angles,
 * coherence, saliency, and contour ridges). Cached independently of PaletteMode.
 */
export function buildStructuralAnalysis(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  sourceMode: SourceMode
): StructuralAnalysis {
  const n = width * height;
  const classification = classifySourceImage(sourceRgba, width, height);
  const effectiveKind =
    sourceMode === 'auto' ? classification.detectedKind : sourceMode;

  const rawSourceLum = new Float32Array(n);
  const normL = new Float32Array(n);
  const normA = new Float32Array(n);
  const normB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = sourceRgba[o];
    const g = sourceRgba[o + 1];
    const b = sourceRgba[o + 2];
    rawSourceLum[i] = relativeLuminance(r, g, b);
    rgbToLabInto(r, g, b, normL, normA, normB, i);
    normA[i] /= 120;
    normB[i] /= 120;
  }

  // Adaptive analysis signal: gentle edge-preserving smoothing for photos only
  const analysisLum =
    effectiveKind === 'photo'
      ? bilateralSmooth3x3(rawSourceLum, width, height, 0.085)
      : rawSourceLum;
  const analysisA =
    effectiveKind === 'photo'
      ? bilateralSmooth3x3(normA, width, height, 0.085)
      : normA;
  const analysisB =
    effectiveKind === 'photo'
      ? bilateralSmooth3x3(normB, width, height, 0.085)
      : normB;

  const etfRadius = effectiveKind === 'photo' ? 3 : 2;
  const { angleMap, coherenceMap, gradMag, gx, gy } = computeOrientationField(
    analysisLum,
    width,
    height,
    etfRadius,
    analysisA,
    analysisB
  );

  let maxGrad = 0.001;
  for (let i = 0; i < n; i++) {
    if (gradMag[i] > maxGrad) maxGrad = gradMag[i];
  }

  const saliencyMap = new Float32Array(n);
  const edgeMap = new Float32Array(n);
  const gradNormDenom = Math.max(0.06, maxGrad * 0.45);

  for (let y = 0; y < height; y++) {
    const y0 = y > 1 ? y - 2 : 0;
    const y1 = y < height - 2 ? y + 2 : height - 1;
    const rowY0 = y0 * width;
    const rowY = y * width;
    const rowY1 = y1 * width;

    for (let x = 0; x < width; x++) {
      const idx = rowY + x;
      const gVal = gradMag[idx] / gradNormDenom;
      const gNorm = gVal > 1 ? 1 : gVal;

      const x0 = x > 1 ? x - 2 : 0;
      const x1 = x < width - 2 ? x + 2 : width - 1;
      const s0 = analysisLum[rowY0 + x0];
      const s1 = analysisLum[rowY0 + x1];
      const s2 = analysisLum[rowY1 + x0];
      const s3 = analysisLum[rowY1 + x1];
      const s4 = analysisLum[idx];
      const mean = (s0 + s1 + s2 + s3 + s4) * 0.2;
      const d0 = s0 - mean;
      const d1 = s1 - mean;
      const d2 = s2 - mean;
      const d3 = s3 - mean;
      const d4 = s4 - mean;
      const localVar = (d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4) * 0.2;
      const detailNorm = Math.min(1, Math.sqrt(localVar) * 6.5);

      const sal = gNorm * 0.65 + detailNorm * 0.35;
      saliencyMap[idx] = sal > 1 ? 1 : sal;

      // Lightweight Non-Maximum Suppression along gradient vector for crisp contour ridges
      const mag = gradMag[idx];
      if (mag > 0.015) {
        const invM = 1 / mag;
        const stepX = Math.round(gx[idx] * invM);
        const stepY = Math.round(gy[idx] * invM);
        const ax = Math.max(0, Math.min(width - 1, x + stepX));
        const ay = Math.max(0, Math.min(height - 1, y + stepY));
        const bx = Math.max(0, Math.min(width - 1, x - stepX));
        const by = Math.max(0, Math.min(height - 1, y - stepY));

        const magA = gradMag[ay * width + ax];
        const magB = gradMag[by * width + bx];

        if (mag >= magA * 0.96 && mag >= magB * 0.96) {
          const boost = effectiveKind === 'illustration' ? 1.25 : 1.0;
          edgeMap[idx] = Math.min(1, gNorm * boost);
        } else {
          edgeMap[idx] = gNorm * 0.22;
        }
      }
    }
  }

  return {
    width,
    height,
    classification,
    effectiveKind,
    angleMap,
    coherenceMap,
    gradMag,
    saliencyMap,
    edgeMap,
  };
}

/**
 * Combines cached structural maps with palette-mapped target RGB + CIELAB buffers.
 */
export function composeGuidanceMaps(
  structural: StructuralAnalysis,
  sourceRgba: Uint8ClampedArray,
  paletteMode: PaletteMode
): GuidanceMaps {
  const n = structural.width * structural.height;
  const mapColor = buildPaletteQuantizer(sourceRgba, paletteMode);
  const targetRgba = new Uint8ClampedArray(n * 4);
  const labL = new Float32Array(n);
  const labA = new Float32Array(n);
  const labB = new Float32Array(n);
  const luminance = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const [tr, tg, tb] = mapColor(
      sourceRgba[o],
      sourceRgba[o + 1],
      sourceRgba[o + 2]
    );
    targetRgba[o] = tr;
    targetRgba[o + 1] = tg;
    targetRgba[o + 2] = tb;
    targetRgba[o + 3] = 255;

    luminance[i] = relativeLuminance(tr, tg, tb);
    rgbToLabInto(tr, tg, tb, labL, labA, labB, i);
  }

  return {
    width: structural.width,
    height: structural.height,
    targetRgba,
    labL,
    labA,
    labB,
    luminance,
    angleMap: structural.angleMap,
    coherenceMap: structural.coherenceMap,
    gradMag: structural.gradMag,
    saliencyMap: structural.saliencyMap,
    edgeMap: structural.edgeMap,
    classification: structural.classification,
    effectiveKind: structural.effectiveKind,
  };
}

/**
 * Builds complete perceptual, structural, saliency, and contour guidance maps
 * adapted to photo vs illustration characteristics.
 */
export function buildGuidanceMaps(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  sourceMode: SourceMode,
  paletteMode: PaletteMode
): GuidanceMaps {
  const structural = buildStructuralAnalysis(
    sourceRgba,
    width,
    height,
    sourceMode
  );
  return composeGuidanceMaps(structural, sourceRgba, paletteMode);
}
