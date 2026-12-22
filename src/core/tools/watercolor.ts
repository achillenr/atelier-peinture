import { clampByte, relativeLuminance } from '../color/color';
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
 * Watercolor wash brush.
 * Produces translucent layered washes with wet-edge pooling along perimeter,
 * pigment settling into paper valleys, and natural white-paper reserve preservation.
 */
export const watercolorTool: PaintTool = {
  meta: {
    id: 'watercolor',
    name: 'Aquarelle',
    shortName: 'Aquarelle',
    description: 'Lavis translucides, auréoles de bord humide et réserve des blancs du papier',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);

    const [sr, sg, sb] = stroke.color;
    const paperLum = relativeLuminance(
      surface.paperColor[0],
      surface.paperColor[1],
      surface.paperColor[2]
    );
    // Preserve luminous paper whites ONLY on light papers; allow opaque/gouache highlights on dark/toned paper
    if (paperLum > 0.82 && relativeLuminance(sr, sg, sb) > 0.945) {
      return bounds;
    }

    const radius = Math.max(1.2, stroke.radius);
    const stepPx = Math.max(0.8, radius * 0.36);
    const baseOpacity = Math.min(0.8, stroke.opacity);
    const phase = rng.range(0, Math.PI * 2);
    surface.beginStrokeMask();

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure, _angle, tNorm) => {
      // Organic edge wobble so washes don't look geometrically stamped
      const wob = 1 + 0.08 * Math.sin(tNorm * 12 + phase);
      const r = radius * wob * (0.9 + 0.15 * pressure);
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
          // Wet-edge pooling & backrun bloom: stronger pigment accumulation near rNorm ~ 0.72..0.95
          const rimStrength = radius >= 4 ? 0.56 : 0.42;
          const rimBoost =
            rNorm > 0.62
              ? 1 + rimStrength * Math.sin(((rNorm - 0.62) / 0.38) * Math.PI)
              : 0.78;
          const edgeFade = rNorm > 0.91 ? (1 - rNorm) / 0.09 : 1;
          const profile = rimBoost * edgeFade;

          const idx = py * w + px;
          // Pigment settles deeper into paper valleys (1 - paperHeight)
          const valley = 1 - (surface.paperHeight[idx] - 0.5) * 0.62 * surface.grainIntensity;
          const alpha = Math.min(
            0.9,
            baseOpacity * profile * (valley < 0.35 ? 0.35 : valley > 1.38 ? 1.38 : valley)
          );

          // Slightly darker & richer pigment along dry-edge bloom rim
          const rimDarken = rNorm > 0.72 ? 0.9 : 1.0;
          surface.recordStampPixel(
            idx,
            alpha,
            clampByte(sr * rimDarken),
            clampByte(sg * rimDarken),
            clampByte(sb * rimDarken)
          );
        }
      }

      expandBounds(bounds, cx, cy, r + 2, w, h);
    });

    surface.commitMultiplyMask(bounds, paperLum > 0.6 ? 0.36 : 0.14);
    return bounds;
  },
};
