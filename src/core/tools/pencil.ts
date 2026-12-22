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
 * Graphite & Colored Pencil tool.
 * Features sharp tapered endpoints, directional elliptical core aligned with stroke tangent,
 * and strong paper-tooth modulation so raised paper grain fibers pick up lead/wax pigment.
 */
export const pencilTool: PaintTool = {
  meta: {
    id: 'pencil',
    name: 'Crayon (Graphite & Couleur)',
    shortName: 'Crayon',
    description: 'Pointe effilée, hachures précises et forte accroche sur le grain du papier',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const [sr, sg, sb] = stroke.color;
    const radius = Math.max(0.65, stroke.radius);
    const stepPx = Math.max(0.45, radius * 0.42);
    const toothStrength = Math.max(0, Math.min(1, stroke.toothStrength));
    const grain = Math.max(0, Math.min(1.4, surface.grainIntensity));
    const effectiveGrainWeight = Math.min(1, grain * 0.8 * toothStrength);
    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure, angle, tNorm) => {
      // Natural tapered stroke entry and exit
      const taper = Math.pow(Math.max(0.08, Math.sin(tNorm * Math.PI)), 0.45);
      const r = Math.max(0.65, radius * (0.72 + 0.35 * pressure) * taper);
      const r2 = r * r;

      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const x0 = Math.max(0, Math.floor(cx - r - 1));
      const y0 = Math.max(0, Math.floor(cy - r - 1));
      const x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
      const y1 = Math.min(h - 1, Math.ceil(cy + r + 1));

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          // Slightly elongated elliptical tip along stroke direction
          const along = dx * cosA + dy * sinA;
          const across = -dx * sinA + dy * cosA;
          const d2 = (along * along) * 0.72 + across * across * 1.25;
          if (d2 >= r2) continue;

          const radial = 1 - Math.sqrt(d2) / r;
          const idx = py * w + px;
          const paperH = surface.paperHeight[idx];

          // Raised fibers catch pencil lead; valleys resist at lighter pressure
          const threshold = (1 - Math.min(1, pressure) * 0.7) * 0.56 * toothStrength;
          const toothRaw = (paperH - threshold) / Math.max(0.2, 1 - threshold);
          const tooth = toothRaw <= 0 ? 0.05 : toothRaw >= 1 ? 1 : toothRaw;
          const effectiveTooth = 1 - effectiveGrainWeight + effectiveGrainWeight * tooth;

          const micro = effectiveGrainWeight > 0.05 ? 0.9 + rng.next() * 0.2 : 1;
          const alpha = stroke.opacity * taper * Math.min(1, radial * 1.3) * effectiveTooth * micro;

          surface.markDirtyPixel(idx);
          surface.blendPixelNormal(
            idx,
            clampByte(sr),
            clampByte(sg),
            clampByte(sb),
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
