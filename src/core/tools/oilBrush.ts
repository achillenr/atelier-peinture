import { clampByte } from '../color/color';
import type { SeededRng } from '../math/rng';
import type { PaintSurface } from '../substrate/paintSurface';
import type { StrokeBounds, StrokePath } from '../types';
import {
  clampTooth,
  createEmptyBounds,
  expandBounds,
  getEdgeMaskParams,
  walkStrokeSamples,
  type PaintTool,
} from './base';

let bristleOffsets = new Float32Array(16);
let bristleShades = new Float32Array(16);
let bristleRadii = new Float32Array(16);

/**
 * Oil / Acrylic multi-bristle brush.
 * Simulates individual bristles with slight tonal offsets, progressive paint discharge,
 * wet paint pickup/blending with underlying layers, and directional impasto heightfield lighting.
 */
export const oilBrushTool: PaintTool = {
  meta: {
    id: 'oil',
    name: 'Pinceau Huile / Acrylique',
    shortName: 'Huile',
    description: 'Poils multiples, mélange humide avec la couche inférieure et relief impasto éclairé',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const radius = Math.max(0.8, stroke.radius);
    const bristleCount =
      stroke.bristleCount ??
      (radius < 2.2 ? 3 : Math.min(13, Math.max(5, Math.round(radius * 0.85))));

    if (bristleCount > bristleOffsets.length) {
      bristleOffsets = new Float32Array(bristleCount);
      bristleShades = new Float32Array(bristleCount);
      bristleRadii = new Float32Array(bristleCount);
    }

    for (let i = 0; i < bristleCount; i++) {
      const frac = bristleCount === 1 ? 0 : (i / (bristleCount - 1)) * 2 - 1;
      bristleOffsets[i] = frac * radius * 0.82 + (rng.next() - 0.5) * radius * 0.16;
      bristleShades[i] = (rng.next() - 0.5) * 16;
      bristleRadii[i] = Math.max(0.75, (radius / Math.sqrt(bristleCount)) * rng.range(0.85, 1.35));
    }

    const pickupBuf: [number, number, number] = [
      stroke.color[0],
      stroke.color[1],
      stroke.color[2],
    ];
    let wetR = stroke.color[0];
    let wetG = stroke.color[1];
    let wetB = stroke.color[2];

    const stepPx = Math.max(0.7, radius * 0.3);
    const baseOpacity = stroke.opacity;
    const smudge = stroke.smudge;
    const toothStrength = stroke.toothStrength;
    const edgeMask = getEdgeMaskParams(
      stroke.edgeProtection,
      stroke.color[0],
      stroke.color[1],
      stroke.color[2]
    );

    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure, angle, tNorm) => {
      // Gently pick up wet paint from canvas underneath when smudge > 0
      if (smudge > 0.01) {
        surface.sampleRgb(cx, cy, pickupBuf);
        const mix = smudge * 0.16;
        wetR = wetR * (1 - mix) + pickupBuf[0] * mix;
        wetG = wetG * (1 - mix) + pickupBuf[1] * mix;
        wetB = wetB * (1 - mix) + pickupBuf[2] * mix;
      }

      // Paint load decays slightly toward tail of stroke
      const loadFactor = 1 - tNorm * 0.25;
      const nx = -Math.sin(angle);
      const ny = Math.cos(angle);

      for (let b = 0; b < bristleCount; b++) {
        const bx = cx + nx * bristleOffsets[b];
        const by = cy + ny * bristleOffsets[b];
        const br = bristleRadii[b] * (0.85 + 0.2 * pressure);
        const br2 = br * br;

        const x0 = Math.max(0, Math.floor(bx - br - 1));
        const y0 = Math.max(0, Math.floor(by - br - 1));
        const x1 = Math.min(w - 1, Math.ceil(bx + br + 1));
        const y1 = Math.min(h - 1, Math.ceil(by + br + 1));

        const shift = bristleShades[b];
        const bR = clampByte(wetR + shift);
        const bG = clampByte(wetG + shift);
        const bB = clampByte(wetB + shift);

        for (let py = y0; py <= y1; py++) {
          const dy = py - by;
          for (let px = x0; px <= x1; px++) {
            const dx = px - bx;
            const d2 = dx * dx + dy * dy;
            if (d2 >= br2) continue;

            const falloff = 1 - Math.sqrt(d2) / br;
            const idx = py * w + px;
            const tooth = clampTooth(
              surface.paperHeight[idx],
              pressure,
              toothStrength,
              surface.grainIntensity
            );
            let alpha = baseOpacity * loadFactor * Math.min(1, falloff * 1.45) * tooth;
            if (alpha <= 0.002) continue;

            if (edgeMask.enabled) {
              alpha *= surface.computeEdgeMask(
                idx,
                edgeMask.sL,
                edgeMask.sA,
                edgeMask.sB,
                edgeMask.tol2,
                edgeMask.outerTol2
              );
              if (alpha <= 0.002) continue;
            }

            // Directional impasto relief shading from accumulated heightfield + dab bevel
            let impShift = 0;
            if (radius >= 2.2) {
              const prevImp = surface.impasto[idx];
              surface.impasto[idx] = Math.min(2.5, prevImp + alpha * 0.22);
              const bevel = (-dx - dy) / (br + 0.5);
              const ridgeShade = surface.sampleImpastoGradient(px, py) * 12;
              impShift = bevel * 5.0 * alpha + ridgeShade * alpha;
            }

            surface.markDirtyPixel(idx);
            surface.blendPixelNormal(
              idx,
              clampByte(bR + impShift),
              clampByte(bG + impShift),
              clampByte(bB + impShift),
              alpha
            );
          }
        }
      }

      expandBounds(bounds, cx, cy, radius + 2, w, h);
    });

    surface.syncDirtyLab(bounds);
    return bounds;
  },
};
