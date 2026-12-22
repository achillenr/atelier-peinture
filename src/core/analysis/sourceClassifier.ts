import type { SourceClassification } from '../types';

/**
 * Classifies whether an image behaves like a natural/photorealistic photo
 * (continuous gradients, fine sensor/surface micro-texture, wide color spread)
 * or a non-photorealistic illustration/graphic (flat fills, concentrated color buckets, crisp lines).
 */
export function classifySourceImage(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): SourceClassification {
  if (width < 8 || height < 8) {
    return {
      detectedKind: 'photo',
      confidence: 0.5,
      metrics: {
        noiseFloor: 0,
        flatAreaRatio: 0,
        dominantBucketRatio: 0,
        sharpEdgeRatio: 0,
      },
    };
  }

  // Compute pixel stride so very large images stay instant (~25k sampled interior pixels max)
  const interiorW = Math.max(1, width - 4);
  const interiorH = Math.max(1, height - 4);
  const totalInterior = interiorW * interiorH;
  const stride = Math.max(1, Math.floor(Math.sqrt(totalInterior / 25000)));

  const buckets = new Int32Array(4096); // 16 x 16 x 16 RGB histogram
  const lowGradLaplacians: number[] = [];
  let sampledCount = 0;
  let flatCount = 0;
  let strongEdgeCount = 0;
  let sharpEdgeCount = 0;

  for (let y = 2; y < height - 2; y += stride) {
    for (let x = 2; x < width - 2; x += stride) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      sampledCount++;

      // 16x16x16 bucket
      const br = r >> 4;
      const bg = g >> 4;
      const bb = b >> 4;
      buckets[(br << 8) | (bg << 4) | bb]++;

      const idxL = idx - 4;
      const idxR = idx + 4;
      const idxU = idx - width * 4;
      const idxD = idx + width * 4;

      const diffL =
        Math.abs(r - rgba[idxL]) + Math.abs(g - rgba[idxL + 1]) + Math.abs(b - rgba[idxL + 2]);
      const diffR =
        Math.abs(r - rgba[idxR]) + Math.abs(g - rgba[idxR + 1]) + Math.abs(b - rgba[idxR + 2]);
      const diffU =
        Math.abs(r - rgba[idxU]) + Math.abs(g - rgba[idxU + 1]) + Math.abs(b - rgba[idxU + 2]);
      const diffD =
        Math.abs(r - rgba[idxD]) + Math.abs(g - rgba[idxD + 1]) + Math.abs(b - rgba[idxD + 2]);

      const maxDiff = Math.max(diffL, diffR, diffU, diffD) / 3;

      if (maxDiff <= 2.5) {
        flatCount++;
      }

      const lumC = 0.299 * r + 0.587 * g + 0.114 * b;
      const lumL = 0.299 * rgba[idxL] + 0.587 * rgba[idxL + 1] + 0.114 * rgba[idxL + 2];
      const lumR = 0.299 * rgba[idxR] + 0.587 * rgba[idxR + 1] + 0.114 * rgba[idxR + 2];
      const lumU = 0.299 * rgba[idxU] + 0.587 * rgba[idxU + 1] + 0.114 * rgba[idxU + 2];
      const lumD = 0.299 * rgba[idxD] + 0.587 * rgba[idxD + 1] + 0.114 * rgba[idxD + 2];

      const gx = (lumR - lumL) * 0.5;
      const gy = (lumD - lumU) * 0.5;
      const grad = Math.hypot(gx, gy);

      if (grad < 12) {
        const lap = Math.abs(4 * lumC - lumL - lumR - lumU - lumD);
        lowGradLaplacians.push(lap);
      }

      if (grad > 28) {
        strongEdgeCount++;
        // Step 2px perpendicular to edge (along gradient direction)
        const invG = 1 / (grad + 1e-5);
        const nx = Math.round(gx * invG * 2);
        const ny = Math.round(gy * invG * 2);
        const p1x = Math.max(1, Math.min(width - 2, x + nx));
        const p1y = Math.max(1, Math.min(height - 2, y + ny));
        const p2x = Math.max(1, Math.min(width - 2, x - nx));
        const p2y = Math.max(1, Math.min(height - 2, y - ny));

        const g1 = localLumGrad(rgba, width, p1x, p1y);
        const g2 = localLumGrad(rgba, width, p2x, p2y);
        if (g1 < grad * 0.35 && g2 < grad * 0.35) {
          sharpEdgeCount++;
        }
      }
    }
  }

  // Top-24 dominant color buckets concentration
  const nonZeroCounts: number[] = [];
  for (let i = 0; i < buckets.length; i++) {
    if (buckets[i] > 0) nonZeroCounts.push(buckets[i]);
  }
  nonZeroCounts.sort((a, b) => b - a);
  let topSum = 0;
  const topK = Math.min(24, nonZeroCounts.length);
  for (let i = 0; i < topK; i++) {
    topSum += nonZeroCounts[i];
  }

  const flatAreaRatio = sampledCount > 0 ? flatCount / sampledCount : 0;
  const dominantBucketRatio = sampledCount > 0 ? topSum / sampledCount : 0;
  const sharpEdgeRatio = strongEdgeCount > 10 ? sharpEdgeCount / strongEdgeCount : 0;

  let noiseFloor = 0;
  if (lowGradLaplacians.length > 0) {
    lowGradLaplacians.sort((a, b) => a - b);
    // Use 60th percentile so pure flat fills stay near 0 while textured photos stand out
    const p60 = Math.floor(lowGradLaplacians.length * 0.6);
    noiseFloor = lowGradLaplacians[p60];
  }

  // Score positive -> illustration, negative -> photo
  let illusScore = 0;
  illusScore += (flatAreaRatio - 0.38) * 2.2;
  illusScore += (dominantBucketRatio - 0.56) * 1.8;
  illusScore += (sharpEdgeRatio - 0.35) * 1.1;
  illusScore -= Math.min(1.5, noiseFloor / 3.5);

  const detectedKind = illusScore >= 0 ? 'illustration' : 'photo';
  const margin = Math.min(2.0, Math.abs(illusScore));
  const confidence = Math.min(0.98, Math.max(0.52, 0.52 + (margin / 2.0) * 0.45));

  return {
    detectedKind,
    confidence,
    metrics: {
      noiseFloor: Number(noiseFloor.toFixed(3)),
      flatAreaRatio: Number(flatAreaRatio.toFixed(3)),
      dominantBucketRatio: Number(dominantBucketRatio.toFixed(3)),
      sharpEdgeRatio: Number(sharpEdgeRatio.toFixed(3)),
    },
  };
}

function localLumGrad(rgba: Uint8ClampedArray, width: number, x: number, y: number): number {
  const idx = (y * width + x) * 4;
  const idxL = idx - 4;
  const idxR = idx + 4;
  const idxU = idx - width * 4;
  const idxD = idx + width * 4;

  const lumL = 0.299 * rgba[idxL] + 0.587 * rgba[idxL + 1] + 0.114 * rgba[idxL + 2];
  const lumR = 0.299 * rgba[idxR] + 0.587 * rgba[idxR + 1] + 0.114 * rgba[idxR + 2];
  const lumU = 0.299 * rgba[idxU] + 0.587 * rgba[idxU + 1] + 0.114 * rgba[idxU + 2];
  const lumD = 0.299 * rgba[idxD] + 0.587 * rgba[idxD + 1] + 0.114 * rgba[idxD + 2];

  return Math.hypot((lumR - lumL) * 0.5, (lumD - lumU) * 0.5);
}
