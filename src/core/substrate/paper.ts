import type { SubstrateId } from '../types';

function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

function fbm2D(x: number, y: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/**
 * Generates deterministic procedural paper/canvas micro-relief heightMap in [0, 1].
 * Peaks (~1.0) catch dry pigments (pastel, pencil, charcoal), while valleys (~0.0) pool watercolor.
 */
export function generatePaperHeightMap(
  width: number,
  height: number,
  substrate: SubstrateId,
  seed: number
): Float32Array {
  const n = width * height;
  const map = new Float32Array(n);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      let h = 0.5;

      switch (substrate) {
        case 'cold-press': {
          // Medium organic peaks & pools for watercolor
          const coarse = fbm2D(x * 0.09, y * 0.09, seed, 3);
          const fine = valueNoise2D(x * 0.45, y * 0.45, seed + 511);
          h = coarse * 0.7 + fine * 0.3;
          // Stretch contrast around 0.5 so valleys & hills are rich
          h = 0.5 + (h - 0.5) * 1.65;
          break;
        }
        case 'pastel-canson': {
          // Honeycomb / Mi-Teintes rib tooth + crisp grain
          const cellA = Math.sin(x * 0.55 + Math.sin(y * 0.35) * 0.8);
          const cellB = Math.sin(y * 0.55 + Math.sin(x * 0.35) * 0.8);
          const honeycomb = 0.5 + 0.25 * (cellA * cellB);
          const grain = fbm2D(x * 0.32, y * 0.32, seed + 131, 2);
          h = honeycomb * 0.48 + grain * 0.52;
          h = 0.5 + (h - 0.5) * 1.85;
          break;
        }
        case 'fine-sketch': {
          // Subtle directional paper fiber tooth
          const fiber = valueNoise2D(x * 0.35, y * 0.72, seed + 223);
          const micro = hash2D(x, y, seed + 777);
          h = fiber * 0.65 + micro * 0.35;
          h = 0.5 + (h - 0.5) * 1.45;
          break;
        }
        case 'linen-canvas': {
          // Warp & weft textile weave + thread jitter
          const warp = Math.sin(x * 1.15 + valueNoise2D(x * 0.1, y * 0.1, seed) * 0.5);
          const weft = Math.sin(y * 1.15 + valueNoise2D(x * 0.1, y * 0.1, seed + 41) * 0.5);
          const weave = 0.5 + 0.25 * (warp + weft);
          const threadNoise = valueNoise2D(x * 0.4, y * 0.4, seed + 307);
          h = weave * 0.68 + threadNoise * 0.32;
          h = 0.5 + (h - 0.5) * 1.4;
          break;
        }
        case 'bristol-smooth': {
          // Ultra-smooth satin surface for markers, ink, and photorealism
          const satin = valueNoise2D(x * 0.5, y * 0.5, seed + 89);
          h = 0.43 + satin * 0.14;
          break;
        }
        case 'toned-charcoal': {
          // Laid horizontal chain/wire ribs + coarse charcoal tooth
          const laidRibs = 0.5 + 0.5 * Math.sin(y * 0.92);
          const verticalChain = 0.5 + 0.5 * Math.sin(x * 0.11);
          const grain = fbm2D(x * 0.28, y * 0.28, seed + 613, 3);
          h = laidRibs * 0.34 + verticalChain * 0.12 + grain * 0.54;
          h = 0.5 + (h - 0.5) * 1.85;
          break;
        }
      }

      map[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
    }
  }

  return map;
}

export const SUBSTRATE_INFO: Record<
  SubstrateId,
  { label: string; description: string }
> = {
  'cold-press': {
    label: 'Papier Aquarelle (Torchon)',
    description: 'Grain organique creusé accueillant les lavis',
  },
  'pastel-canson': {
    label: 'Papier Pastel Mi-Teintes',
    description: 'Alvéoles marquées pour forte accroche du pigment sec',
  },
  'fine-sketch': {
    label: 'Papier Dessin Grain Fin',
    description: 'Fibres légères idéales pour le graphite et le croquis',
  },
  'linen-canvas': {
    label: 'Toile de Lin Tissée',
    description: 'Trame chaîne/trame adaptée à l’huile et l’acrylique',
  },
  'bristol-smooth': {
    label: 'Bristol Satiné Lisse',
    description: 'Surface unie haute précision pour feutre, encre et photoréalisme',
  },
  'toned-charcoal': {
    label: 'Papier Vergé Fusain',
    description: 'Stries vergées expressives pour fusain, sanguine et craie',
  },
};
