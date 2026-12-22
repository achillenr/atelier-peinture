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
 * Soft Precision Airbrush / Micro-Glaze tool.
 * Produces smooth raised-cosine radial falloff without hard edges,
 * ideal for seamless gradients and photorealistic / hyperrealistic convergence down to ~1.5px.
 */
export const airbrushTool: PaintTool = {
  meta: {
    id: 'airbrush',
    name: 'Aérographe / Glacis fin',
    shortName: 'Aérographe',
    description: 'Dégradés sans couture et micro-glacis de précision pour le photoréalisme',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, _rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const [sr, sg, sb] = stroke.color;

    const radius = Math.max(0.65, stroke.radius);
    const stepPx = Math.max(0.4, radius * 0.38);
    const toothStrength = stroke.toothStrength;
    const edgeMask = getEdgeMaskParams(stroke.edgeProtection, sr, sg, sb);

    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure) => {
      const r = Math.max(0.65, radius * (0.88 + 0.16 * pressure));
      const r2 = r * r;

      const x0 = Math.max(0, Math.floor(cx - r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const x1 = Math.min(w - 1, Math.ceil(cx + r));
      const y1 = Math.min(h - 1, Math.ceil(cy + r));

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;

          // Smooth raised-cosine / quartic Gaussian-like falloff
          const norm2 = d2 / r2;
          const wFalloff = (1 - norm2) * (1 - norm2);
          const idx = py * w + px;

          let alpha = stroke.opacity * wFalloff;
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

          if (toothStrength > 0.05) {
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

      expandBounds(bounds, cx, cy, r + 1, w, h);
    });

    surface.syncDirtyLab(bounds);
    return bounds;
  },
};
