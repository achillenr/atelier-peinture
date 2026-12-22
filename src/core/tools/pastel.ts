import { clampByte } from '../color/color';
import type { SeededRng } from '../math/rng';
import type { PaintSurface } from '../substrate/paintSurface';
import type { StrokeBounds, StrokePath } from '../types';
import {
  createEmptyBounds,
  expandBounds,
  walkStrokeSamples,
  type PaintTool,
} from './base';

/**
 * Dry & Soft Pastel tool.
 * - Deposition mode (smudge <= 0.55): opaque powdery strokes strongly catching paper tooth peaks,
 *   capable of covering dark underlayers with luminous pastel highlights.
 * - Estompage / Smudge mode (smudge > 0.55): finger/stump directional blending melting adjacent
 *   colors into velvety pastel gradients while preserving subtle paper texture.
 */
export const pastelTool: PaintTool = {
  meta: {
    id: 'pastel',
    name: 'Pastel sec & Estompage',
    shortName: 'Pastel',
    description: 'Dépôt poudreux couvrant sur grain papier et estompage velouté des dégradés',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const radius = Math.max(1.0, stroke.radius);
    const stepPx = Math.max(0.75, radius * 0.32);

    surface.beginStrokeMask();

    // Estompage / finger-smudge mode
    if (stroke.smudge > 0.55) {
      const sampleBuf: [number, number, number] = [0, 0, 0];
      const first = stroke.points[0];
      if (!first) return bounds;
      surface.sampleRgb(first.x, first.y, sampleBuf);
      let carryR = sampleBuf[0];
      let carryG = sampleBuf[1];
      let carryB = sampleBuf[2];
      const grainMod = Math.min(1.4, Math.max(0, surface.grainIntensity));

      walkStrokeSamples(stroke, stepPx, (cx, cy, pressure) => {
        surface.sampleRgb(cx, cy, sampleBuf);
        // Smoothly mix carried pigment with local surface color
        carryR = carryR * 0.62 + sampleBuf[0] * 0.38;
        carryG = carryG * 0.62 + sampleBuf[1] * 0.38;
        carryB = carryB * 0.62 + sampleBuf[2] * 0.38;

        const r = radius * (0.9 + 0.15 * pressure);
        const r2 = r * r;
        const x0 = Math.max(0, Math.floor(cx - r - 1));
        const y0 = Math.max(0, Math.floor(cy - r - 1));
        const x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
        const y1 = Math.min(h - 1, Math.ceil(cy + r + 1));

        for (let py = y0; py <= y1; py++) {
          const dy = py - cy;
          for (let px = x0; px <= x1; px++) {
            const dx = px - cx;
            const d2 = dx * dx + dy * dy;
            if (d2 >= r2) continue;

            const falloff = 1 - Math.sqrt(d2) / r;
            const smoothW = falloff * falloff * (3 - 2 * falloff);
            const idx = py * w + px;
            const grainGate = 1 - grainMod * 0.28 + grainMod * 0.28 * surface.paperHeight[idx];
            const alpha = stroke.opacity * 0.58 * smoothW * grainGate;

            surface.markDirtyPixel(idx);
            surface.blendPixelNormal(idx, carryR, carryG, carryB, alpha);
          }
        }

        expandBounds(bounds, cx, cy, r + 2, w, h);
      });

      surface.syncDirtyLab(bounds);
      return bounds;
    }

    // Dry pastel deposition mode: powdery grain + paper tooth gating (respects 0% sliders)
    const [sr, sg, sb] = stroke.color;
    const toothStrength = Math.max(0, Math.min(1, stroke.toothStrength));
    const grain = Math.max(0, Math.min(1.4, surface.grainIntensity));
    const effectiveGrainWeight = Math.min(1, grain * 0.85 * toothStrength);

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure) => {
      const r = radius * (0.85 + 0.22 * pressure);
      const r2 = r * r;
      const x0 = Math.max(0, Math.floor(cx - r - 1));
      const y0 = Math.max(0, Math.floor(cy - r - 1));
      const x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
      const y1 = Math.min(h - 1, Math.ceil(cy + r + 1));

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;

          const rNorm = Math.sqrt(d2) / r;
          // Powdery scatter near rim when grain > 0
          if (effectiveGrainWeight > 0.05 && rNorm > 0.72 && rng.next() < (rNorm - 0.72) * 2.2) {
            continue;
          }

          const idx = py * w + px;
          const paperH = surface.paperHeight[idx];
          // Strong paper-tooth selectivity: raised peaks catch pastel; valleys resist unless pressure high
          const threshold = (1 - Math.min(1, pressure) * 0.72) * 0.58 * toothStrength;
          const toothRaw = (paperH - threshold) / Math.max(0.18, 1 - threshold);
          const tooth = toothRaw <= 0 ? 0.04 : toothRaw >= 1 ? 1 : toothRaw;
          const modulatedTooth = 1 - effectiveGrainWeight + effectiveGrainWeight * tooth;

          const radial = rNorm < 0.65 ? 1 : 1 - (rNorm - 0.65) / 0.35;
          const alpha = stroke.opacity * radial * modulatedTooth;

          // Subtle dry chalk luminance speckle
          const dust = effectiveGrainWeight > 0.05 ? (rng.next() - 0.5) * 8 : 0;
          surface.markDirtyPixel(idx);
          surface.blendPixelNormal(
            idx,
            clampByte(sr + dust),
            clampByte(sg + dust),
            clampByte(sb + dust),
            alpha
          );
        }
      }

      expandBounds(bounds, cx, cy, r + 2, w, h);
    });

    surface.syncDirtyLab(bounds);
    return bounds;
  },
};
