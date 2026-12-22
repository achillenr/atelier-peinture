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

/**
 * High-definition precision round brush for hyperrealistic details, crisp edges,
 * and legible micro-typography, equipped with CIELAB frisket edge protection.
 */
export const precisionBrushTool: PaintTool = {
  meta: {
    id: 'precision',
    name: 'Pinceau Précision HD',
    shortName: 'Précision',
    description:
      'Micro-touche haute netteté avec protection anti-bavure sur les contours et détails fins',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, _rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const [sr, sg, sb] = stroke.color;

    const radius = Math.max(0.45, stroke.radius);
    const stepPx = Math.max(0.32, radius * 0.36);
    const toothStrength = stroke.toothStrength;
    const edgeMask = getEdgeMaskParams(stroke.edgeProtection, sr, sg, sb);

    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure) => {
      const r = Math.max(0.45, radius * (0.9 + 0.12 * pressure));
      const outerR = r + 0.45;
      const outerR2 = outerR * outerR;
      const innerCore = Math.max(0, r - 0.38);
      const featherSpan = Math.max(0.25, outerR - innerCore);

      const x0 = Math.max(0, Math.floor(cx - outerR - 0.5));
      const y0 = Math.max(0, Math.floor(cy - outerR - 0.5));
      const x1 = Math.min(w - 1, Math.ceil(cx + outerR + 0.5));
      const y1 = Math.min(h - 1, Math.ceil(cy + outerR + 0.5));

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const d2 = dx * dx + dy * dy;
          if (d2 >= outerR2) continue;

          const d = Math.sqrt(d2);
          let profile = 1;
          if (d > innerCore) {
            const t = (outerR - d) / featherSpan;
            const c = t < 0 ? 0 : t > 1 ? 1 : t;
            profile = c * c * (3 - 2 * c);
          }

          const idx = py * w + px;
          let alpha = stroke.opacity * profile;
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

          if (toothStrength > 0.04) {
            alpha *= clampTooth(
              surface.paperHeight[idx],
              pressure,
              toothStrength,
              surface.grainIntensity
            );
          }

          surface.markDirtyPixel(idx);
          surface.blendPixelNormal(idx, sr, sg, sb, alpha);
        }
      }

      expandBounds(bounds, cx, cy, outerR + 0.8, w, h);
    });

    surface.syncDirtyLab(bounds);
    return bounds;
  },
};
