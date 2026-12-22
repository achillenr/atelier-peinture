import type { PaintSurface } from '../substrate/paintSurface';
import type { SeededRng } from '../math/rng';
import type { StrokeBounds, StrokePath, ToolId } from '../types';
import { rgbToLab } from '../color/color';

export interface ToolMetadata {
  id: ToolId;
  name: string;
  shortName: string;
  description: string;
}

export interface PaintTool {
  readonly meta: ToolMetadata;
  paintStroke(surface: PaintSurface, stroke: StrokePath, rng: SeededRng): StrokeBounds;
}

export function createEmptyBounds(width: number, height: number): StrokeBounds {
  return {
    minX: width,
    minY: height,
    maxX: -1,
    maxY: -1,
  };
}

export function expandBounds(
  bounds: StrokeBounds,
  cx: number,
  cy: number,
  pad: number,
  width: number,
  height: number
): void {
  const x0 = Math.max(0, Math.floor(cx - pad));
  const y0 = Math.max(0, Math.floor(cy - pad));
  const x1 = Math.min(width - 1, Math.ceil(cx + pad));
  const y1 = Math.min(height - 1, Math.ceil(cy + pad));
  if (x0 < bounds.minX) bounds.minX = x0;
  if (y0 < bounds.minY) bounds.minY = y0;
  if (x1 > bounds.maxX) bounds.maxX = x1;
  if (y1 > bounds.maxY) bounds.maxY = y1;
}

let segLensBuf = new Float32Array(256);

/**
 * Interpolate evenly spaced samples along a StrokePath polyline.
 * Invokes `visitor(x, y, pressure, angle, tNorm)` at each step.
 */
export function walkStrokeSamples(
  stroke: StrokePath,
  stepPx: number,
  visitor: (
    x: number,
    y: number,
    pressure: number,
    angle: number,
    tNorm: number
  ) => void
): void {
  const pts = stroke.points;
  if (pts.length === 0) return;
  if (pts.length === 1) {
    visitor(pts[0].x, pts[0].y, pts[0].pressure, pts[0].angle, 0.5);
    return;
  }

  const segCount = pts.length - 1;
  if (segCount > segLensBuf.length) {
    segLensBuf = new Float32Array(segCount);
  }

  let totalLen = 0;
  for (let i = 0; i < segCount; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLensBuf[i] = len;
    totalLen += len;
  }

  if (totalLen < 0.05) {
    visitor(pts[0].x, pts[0].y, pts[0].pressure, pts[0].angle, 0.5);
    return;
  }

  const safeStep = Math.max(0.28, stepPx);
  let traveled = 0;

  for (let i = 0; i < segCount; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const segLen = segLensBuf[i];
    const steps = Math.max(1, Math.ceil(segLen / safeStep));
    const startS = i === 0 ? 0 : 1;

    for (let s = startS; s <= steps; s++) {
      const f = s / steps;
      const x = p0.x + (p1.x - p0.x) * f;
      const y = p0.y + (p1.y - p0.y) * f;
      const pressure = p0.pressure + (p1.pressure - p0.pressure) * f;
      const angle = lerpAngle(p0.angle, p1.angle, f);
      const tNorm = (traveled + segLen * f) / totalLen;
      visitor(x, y, pressure, angle, tNorm);
    }
    traveled += segLen;
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function clampTooth(
  paperH: number,
  pressure: number,
  toothStrength: number,
  grainIntensity: number
): number {
  const effectiveStrength = toothStrength * Math.min(1.4, grainIntensity);
  if (effectiveStrength <= 0.01) return 1;
  // Low pressure lets pigment catch only high paper peaks; high pressure fills deeper
  const threshold = (1 - Math.min(1, pressure) * 0.88) * 0.62 * effectiveStrength;
  const raw = (paperH - threshold) / Math.max(0.2, 1 - threshold * 0.7);
  const clamped = raw < 0 ? 0 : raw > 1 ? 1 : raw;
  return 1 - effectiveStrength + effectiveStrength * clamped;
}

export interface EdgeMaskParams {
  enabled: boolean;
  sL: number;
  sA: number;
  sB: number;
  tol2: number;
  outerTol2: number;
}

const DISABLED_EDGE_MASK: EdgeMaskParams = {
  enabled: false,
  sL: 0,
  sA: 0,
  sB: 0,
  tol2: 0,
  outerTol2: 0,
};

/** Precompute stroke CIELAB color + squared ΔE tolerances once per stroke for fast frisket masking. */
export function getEdgeMaskParams(
  edgeProtection: number | undefined,
  r: number,
  g: number,
  b: number
): EdgeMaskParams {
  const ep = edgeProtection ?? 0;
  if (ep <= 0.02) return DISABLED_EDGE_MASK;
  const clamped = ep < 0 ? 0 : ep > 1 ? 1 : ep;
  const [sL, sA, sB] = rgbToLab(r, g, b);
  const tol = 9 + (1 - clamped) * 34;
  const outerTol = tol * (1.85 - clamped * 0.25);
  return {
    enabled: true,
    sL,
    sA,
    sB,
    tol2: tol * tol,
    outerTol2: outerTol * outerTol,
  };
}
