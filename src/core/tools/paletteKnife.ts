import { clampByte } from '../color/color';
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
 * Palette Knife / Impasto Scraper tool.
 * Lays down broad, crisp flat planes of opaque pigment with directional ridge
 * buildup along the blade edge and realistic impasto relief lighting.
 */
export const paletteKnifeTool: PaintTool = {
  meta: {
    id: 'palette-knife',
    name: 'Couteau à peindre',
    shortName: 'Couteau',
    description: 'Aplats nets au couteau avec arêtes franches et fort relief impasto',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const [sr, sg, sb] = stroke.color;

    const radius = Math.max(1.2, stroke.radius);
    const halfLen = radius * 1.42;
    const halfThick = Math.max(0.9, radius * 0.44);
    const stepPx = Math.max(0.75, halfThick * 0.85);
    const edgeMask = getEdgeMaskParams(stroke.edgeProtection, sr, sg, sb);
    const phase = rng.range(0, Math.PI * 2);

    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure, angle, tNorm) => {
      const bladeAngle = angle + 0.08 * Math.sin(tNorm * 6 + phase);
      const cosA = Math.cos(bladeAngle);
      const sinA = Math.sin(bladeAngle);
      const boundR = Math.hypot(halfLen, halfThick) + 1.5;

      const x0 = Math.max(0, Math.floor(cx - boundR));
      const y0 = Math.max(0, Math.floor(cy - boundR));
      const x1 = Math.min(w - 1, Math.ceil(cx + boundR));
      const y1 = Math.min(h - 1, Math.ceil(cy + boundR));

      // Blade skips slightly on paper valleys when paint load thins near tail
      const load = 1 - tNorm * 0.28;

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const lx = dx * cosA + dy * sinA;
          const ly = -dx * sinA + dy * cosA;
          const ax = Math.abs(lx);
          const ay = Math.abs(ly);

          const qx = Math.max(0, ax - (halfLen - 0.8));
          const qy = Math.max(0, ay - (halfThick - 0.6));
          const dist = Math.hypot(qx, qy) - 0.6;
          if (dist >= 0.7) continue;

          const aa = dist <= -0.25 ? 1 : Math.max(0, (0.7 - dist) / 0.95);
          const idx = py * w + px;

          // Dry-scrape texture along blade trailing edge
          const paperH = surface.paperHeight[idx];
          const scrape =
            stroke.toothStrength > 0.05 && load < 0.82 && paperH < 0.35
              ? 0.45 + 0.55 * pressure
              : 1.0;

          let alpha = Math.min(0.96, stroke.opacity * aa * scrape);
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

          // Strong directional impasto ridge along blade edge
          const prevImp = surface.impasto[idx];
          const rimBoost = ay > halfThick * 0.55 ? 1.45 : 0.75;
          surface.impasto[idx] = Math.min(2.8, prevImp + alpha * 0.34 * rimBoost);
          const ridgeShade = surface.sampleImpastoGradient(px, py) * 16;
          const bladeBevel = (-lx * 0.25 - ly) / (halfThick + 0.6);
          const impShift = (bladeBevel * 6.5 + ridgeShade) * alpha;

          surface.markDirtyPixel(idx);
          surface.blendPixelNormal(
            idx,
            clampByte(sr + impShift),
            clampByte(sg + impShift),
            clampByte(sb + impShift),
            alpha
          );
        }
      }

      expandBounds(bounds, cx, cy, boundR + 1, w, h);
    });

    surface.syncDirtyLab(bounds);
    return bounds;
  },
};
