import type { SeededRng } from '../math/rng';
import type { PaintSurface } from '../substrate/paintSurface';
import type { StrokeBounds, StrokePath } from '../types';
import {
  createEmptyBounds,
  expandBounds,
  getEdgeMaskParams,
  walkStrokeSamples,
  type PaintTool,
} from './base';

/**
 * Alcohol Marker / Chisel Felt-tip Pen.
 * Features an oriented chisel nib with crisp borders and realistic multiplicative/subtractive
 * pigment overlap so intersecting marker strokes darken naturally.
 */
export const markerTool: PaintTool = {
  meta: {
    id: 'marker',
    name: 'Feutre / Marqueur à alcool',
    shortName: 'Feutre',
    description: 'Pointe biseautée nette et fusion multiplicative réaliste aux croisements',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, _rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const [sr, sg, sb] = stroke.color;

    const radius = Math.max(1.0, stroke.radius);
    const halfLen = radius * 1.15;
    const halfThick = radius * 0.46;
    const stepPx = Math.max(0.65, halfThick * 0.75);

    const fixedChisel = stroke.chiselAngle;
    const edgeMask = getEdgeMaskParams(stroke.edgeProtection, sr, sg, sb);
    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, _pressure, angle, tNorm) => {
      const nibAngle = fixedChisel !== undefined ? fixedChisel : angle + 0.35;
      const cosA = Math.cos(nibAngle);
      const sinA = Math.sin(nibAngle);
      const boundR = Math.hypot(halfLen, halfThick) + 1.5;

      const x0 = Math.max(0, Math.floor(cx - boundR));
      const y0 = Math.max(0, Math.floor(cy - boundR));
      const x1 = Math.min(w - 1, Math.ceil(cx + boundR));
      const y1 = Math.min(h - 1, Math.ceil(cy + boundR));

      // Subtle ink pooling at stroke endpoints (like real alcohol markers)
      const endPool = tNorm < 0.08 || tNorm > 0.92 ? 1.08 : 1.0;

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          // Local chisel coordinates
          const lx = Math.abs(dx * cosA + dy * sinA);
          const ly = Math.abs(-dx * sinA + dy * cosA);

          // Rounded rectangle SDF
          const qx = Math.max(0, lx - (halfLen - 1.2));
          const qy = Math.max(0, ly - (halfThick - 1.0));
          const dist = Math.hypot(qx, qy) - 1.0;
          if (dist >= 0.85) continue;

          const aa = dist <= -0.35 ? 1 : Math.max(0, (0.85 - dist) / 1.2);
          const idx = py * w + px;
          const paperH = surface.paperHeight[idx];
          const bleed = 1 - (paperH - 0.5) * 0.14 * surface.grainIntensity;
          let alpha = Math.min(0.92, stroke.opacity * aa * bleed * endPool);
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

          surface.recordStampPixel(idx, alpha, sr, sg, sb);
        }
      }

      expandBounds(bounds, cx, cy, boundR + 1, w, h);
    });

    surface.commitMultiplyMask(bounds, 0.24);
    return bounds;
  },
};
