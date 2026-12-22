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
 * Fine Ink Pen / Nib / Stippling tool.
 * Supports both crisp variable-width calligraphy/fineliner contours
 * and precision anti-aliased dots for pointillism & engraving.
 */
export const inkPenTool: PaintTool = {
  meta: {
    id: 'ink',
    name: 'Encre / Plume / Pointillisme',
    shortName: 'Encre',
    description: 'Tracé précis à largeur modulée, contours nets et pointillisme',
  },

  paintStroke(surface: PaintSurface, stroke: StrokePath, _rng: SeededRng): StrokeBounds {
    const w = surface.width;
    const h = surface.height;
    const bounds = createEmptyBounds(w, h);
    const [sr, sg, sb] = stroke.color;

    surface.beginStrokeMask();

    if (stroke.isDot && stroke.points.length > 0) {
      const pt = stroke.points[0];
      const r = Math.max(0.65, stroke.radius);
      stampInkDisk(surface, bounds, pt.x, pt.y, r, sr, sg, sb, stroke.opacity);
      surface.syncDirtyLab(bounds);
      return bounds;
    }

    const radius = Math.max(0.55, stroke.radius);
    const stepPx = Math.max(0.35, radius * 0.45);

    walkStrokeSamples(stroke, stepPx, (cx, cy, pressure, _angle, tNorm) => {
      const taper = Math.pow(Math.max(0.15, Math.sin(tNorm * Math.PI)), 0.35);
      const r = Math.max(0.5, radius * (0.55 + 0.55 * pressure) * taper);
      stampInkDisk(surface, bounds, cx, cy, r, sr, sg, sb, stroke.opacity);
    });

    surface.syncDirtyLab(bounds);
    return bounds;
  },
};

function stampInkDisk(
  surface: PaintSurface,
  bounds: StrokeBounds,
  cx: number,
  cy: number,
  r: number,
  sr: number,
  sg: number,
  sb: number,
  opacity: number
): void {
  const w = surface.width;
  const h = surface.height;
  const outer = r + 0.75;
  const outer2 = outer * outer;

  const x0 = Math.max(0, Math.floor(cx - outer));
  const y0 = Math.max(0, Math.floor(cy - outer));
  const x1 = Math.min(w - 1, Math.ceil(cx + outer));
  const y1 = Math.min(h - 1, Math.ceil(cy + outer));

  for (let py = y0; py <= y1; py++) {
    const dy = py - cy;
    for (let px = x0; px <= x1; px++) {
      const dx = px - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 >= outer2) continue;

      const d = Math.sqrt(d2);
      const aa = d <= r - 0.5 ? 1 : Math.max(0, (outer - d) / 1.25);
      const idx = py * w + px;
      surface.markDirtyPixel(idx);
      surface.blendPixelNormal(idx, sr, sg, sb, opacity * aa);
    }
  }

  expandBounds(bounds, cx, cy, outer + 1, w, h);
}
