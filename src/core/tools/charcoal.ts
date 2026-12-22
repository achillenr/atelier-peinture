import { clampByte } from '../color/color';
import type { SeededRng } from '../math/rng';
import type { PaintSurface } from '../substrate/paintSurface';
import type { StrokeBounds, StrokePath } from '../types';
import {
  clampTooth,
  createEmptyBounds,
  expandBounds,
  walkStrokeSamples,
  type PaintTool,
} from './base';

/**
 * Charcoal / Sanguine / Chalk tool.
 * Broad friable stroke with rich paper-tooth granulation, soft velvety smudge blending,
 * and expressive chalk highlight capability on toned paper.
 */
export const charcoalTool: PaintTool = {
  meta: {
    id: 'charcoal',
    name: 'Fusain / Sanguine / Craie',
    shortName: 'Fusain',
    description: 'Trait friable très texturé, ombres veloutées et rehauts de craie',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const radius = Math.max(1.0, stroke.radius);
    const stepPx = Math.max(0.7, radius * 0.35);

    const [sr, sg, sb] = stroke.color;
    const smudge = stroke.smudge;
    const sampleBuf: [number, number, number] = [sr, sg, sb];

    let carryR = sr;
    let carryG = sg;
    let carryB = sb;
    const isSmudge = smudge > 0.5;

    if (isSmudge && stroke.points.length > 0) {
      surface.sampleRgb(stroke.points[0].x, stroke.points[0].y, sampleBuf);
      carryR = sampleBuf[0];
      carryG = sampleBuf[1];
      carryB = sampleBuf[2];
    }

    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure, _angle, tNorm) => {
      if (isSmudge) {
        // Pure finger/stump smudge: blend carried pigment smoothly with canvas pixels underneath
        surface.sampleRgb(cx, cy, sampleBuf);
        carryR = carryR * 0.65 + sampleBuf[0] * 0.35;
        carryG = carryG * 0.65 + sampleBuf[1] * 0.35;
        carryB = carryB * 0.65 + sampleBuf[2] * 0.35;
      } else if (smudge > 0.05) {
        surface.sampleRgb(cx, cy, sampleBuf);
        const mixRate = smudge * 0.32;
        carryR = sr * (1 - mixRate) + sampleBuf[0] * mixRate;
        carryG = sg * (1 - mixRate) + sampleBuf[1] * mixRate;
        carryB = sb * (1 - mixRate) + sampleBuf[2] * mixRate;
      }

      const taper = isSmudge ? 1 : Math.pow(Math.max(0.2, Math.sin(tNorm * Math.PI)), 0.3);
      const r = radius * (0.82 + 0.25 * pressure) * taper;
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
          // Friable stochastic dropout near edge
          if (!isSmudge && rNorm > 0.58 && rng.next() < (rNorm - 0.58) * 1.45) {
            continue;
          }

          const idx = py * w + px;
          const tooth = clampTooth(
            surface.paperHeight[idx],
            pressure,
            stroke.toothStrength,
            surface.grainIntensity
          );
          const radial = isSmudge
            ? (1 - rNorm) * (1 - rNorm)
            : rNorm < 0.55
            ? 1
            : 1 - (rNorm - 0.55) / 0.45;
          const grainDust = isSmudge ? 1 : 0.78 + rng.next() * 0.35;
          const alpha = stroke.opacity * (isSmudge ? 0.62 : 1) * radial * tooth * grainDust;

          surface.markDirtyPixel(idx);
          surface.blendPixelNormal(
            idx,
            clampByte(carryR),
            clampByte(carryG),
            clampByte(carryB),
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
