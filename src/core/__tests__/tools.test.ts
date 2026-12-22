import { describe, expect, it } from 'vitest';
import { buildGuidanceMaps } from '../analysis/guidanceMaps';
import { SeededRng } from '../math/rng';
import { PaintSurface } from '../substrate/paintSurface';
import { TOOL_LIST, getTool } from '../tools';
import type { StrokePath } from '../types';

function makeLineStroke(
  y: number,
  color: [number, number, number],
  radius = 6,
  opacity = 0.6,
  smudge = 0,
  toothStrength = 0.7
): StrokePath {
  return {
    points: [
      { x: 10, y, pressure: 0.8, angle: 0 },
      { x: 35, y, pressure: 0.85, angle: 0 },
      { x: 60, y, pressure: 0.8, angle: 0 },
    ],
    radius,
    color,
    opacity,
    smudge,
    toothStrength,
  };
}

describe('Physical Paint Tools', () => {
  it('all 9 mediums paint valid RGBA pixels inside bounds without NaNs', () => {
    for (const tool of TOOL_LIST) {
      const surface = new PaintSurface(80, 80, 'cold-press', [245, 242, 235], 0.8, 42);
      const rng = new SeededRng(42);
      const stroke = makeLineStroke(40, [40, 90, 180], 5, 0.75, 0.2, 0.6);
      if (tool.meta.id === 'ink') {
        const bDot = tool.paintStroke(
          surface,
          { ...stroke, points: [{ x: 20, y: 20, pressure: 1, angle: 0 }], isDot: true },
          rng
        );
        expect(bDot.maxX).toBeGreaterThanOrEqual(bDot.minX);
      }

      const bounds = tool.paintStroke(surface, stroke, rng);
      expect(bounds.maxX).toBeGreaterThan(bounds.minX);
      expect(bounds.maxY).toBeGreaterThan(bounds.minY);

      let changed = 0;
      for (let i = 0; i < surface.rgba.length; i += 4) {
        expect(Number.isNaN(surface.rgba[i])).toBe(false);
        expect(Number.isNaN(surface.labL[i / 4])).toBe(false);
        if (surface.rgba[i] < 225) changed++;
      }
      expect(changed).toBeGreaterThan(15);
    }
  });

  it('alcohol marker produces darker intersection on overlapping strokes without intra-stroke artifacts', () => {
    const surface = new PaintSurface(80, 80, 'bristol-smooth', [255, 255, 255], 0.1, 7);
    const marker = getTool('marker');
    const rng = new SeededRng(7);

    marker.paintStroke(surface, makeLineStroke(40, [60, 160, 220], 6, 0.65, 0, 0), rng);
    const singleIdx = (40 * 80 + 20) * 4;
    const singleSum =
      surface.rgba[singleIdx] + surface.rgba[singleIdx + 1] + surface.rgba[singleIdx + 2];

    marker.paintStroke(
      surface,
      {
        points: [
          { x: 40, y: 10, pressure: 0.9, angle: Math.PI / 2 },
          { x: 40, y: 70, pressure: 0.9, angle: Math.PI / 2 },
        ],
        radius: 6,
        color: [60, 160, 220],
        opacity: 0.65,
        smudge: 0,
        toothStrength: 0,
      },
      rng
    );

    const crossIdx = (40 * 80 + 40) * 4;
    const crossSum =
      surface.rgba[crossIdx] + surface.rgba[crossIdx + 1] + surface.rgba[crossIdx + 2];

    expect(crossSum).toBeLessThan(singleSum - 10);
  });

  it('pastel & pencil respect paper tooth and allow genuine 0% grain mode', () => {
    for (const toolId of ['pastel', 'pencil'] as const) {
      const surface = new PaintSurface(80, 80, 'pastel-canson', [250, 250, 250], 1.1, 99);
      const tool = getTool(toolId);
      const rng = new SeededRng(99);

      tool.paintStroke(
        surface,
        makeLineStroke(40, [20, 20, 30], 7, 0.75, 0, 0.95),
        rng
      );

      let peakDarkness = 0;
      let peakCount = 0;
      let valleyDarkness = 0;
      let valleyCount = 0;

      for (let y = 36; y <= 44; y++) {
        for (let x = 20; x <= 50; x++) {
          const idx = y * 80 + x;
          const lum = surface.rgba[idx * 4];
          const deposit = 250 - lum;
          if (surface.paperHeight[idx] > 0.7) {
            peakDarkness += deposit;
            peakCount++;
          } else if (surface.paperHeight[idx] < 0.3) {
            valleyDarkness += deposit;
            valleyCount++;
          }
        }
      }

      expect(peakCount).toBeGreaterThan(0);
      expect(valleyCount).toBeGreaterThan(0);
      expect(peakDarkness / peakCount).toBeGreaterThan(valleyDarkness / valleyCount);

      // 0% grain / 0% toothStrength should paint uniformly across peaks and valleys
      surface.reconfigure('pastel-canson', [250, 250, 250], 0, 99);
      tool.paintStroke(surface, makeLineStroke(40, [20, 20, 30], 6, 0.9, 0, 0), rng);
      const valA = surface.rgba[(40 * 80 + 30) * 4];
      const valB = surface.rgba[(40 * 80 + 31) * 4];
      expect(Math.abs(valA - valB)).toBeLessThan(12);
    }
  });

  it('pastel and charcoal smudge blend across a sharp black/white boundary without tinting toward stroke color', () => {
    for (const toolId of ['pastel', 'charcoal'] as const) {
      const surface = new PaintSurface(80, 80, 'pastel-canson', [250, 250, 250], 0.5, 11);
      for (let y = 0; y < 80; y++) {
        for (let x = 0; x < 80; x++) {
          const idx = y * 80 + x;
          const v = x < 40 ? 15 : 245;
          surface.rgba[idx * 4] = v;
          surface.rgba[idx * 4 + 1] = v;
          surface.rgba[idx * 4 + 2] = v;
        }
      }

      const tool = getTool(toolId);
      const rng = new SeededRng(11);
      // Pass bright red as stroke.color to prove smudge ignores stroke.color when smudge > 0.55
      tool.paintStroke(
        surface,
        {
          points: [
            { x: 24, y: 40, pressure: 0.9, angle: 0 },
            { x: 56, y: 40, pressure: 0.9, angle: 0 },
          ],
          radius: 6,
          color: [255, 20, 20],
          opacity: 0.85,
          smudge: 0.85,
          toothStrength: 0.5,
        },
        rng
      );

      const idx = (40 * 80 + 42) * 4;
      const r = surface.rgba[idx];
      const g = surface.rgba[idx + 1];
      const b = surface.rgba[idx + 2];
      // Must be neutral blended grey, NOT red!
      expect(r).toBeLessThan(220);
      expect(r).toBeGreaterThan(30);
      expect(Math.abs(r - b)).toBeLessThanOrEqual(8);
      expect(Math.abs(r - g)).toBeLessThanOrEqual(8);
    }
  });

  it('oil brush accumulates impasto relief and watercolor paints light pigments on dark paper', () => {
    const oilSurface = new PaintSurface(80, 80, 'linen-canvas', [240, 235, 225], 0.8, 5);
    const oil = getTool('oil');
    oil.paintStroke(oilSurface, makeLineStroke(40, [180, 90, 40], 7, 0.85, 0.2, 0.3), new SeededRng(5));
    let maxImpasto = 0;
    for (let i = 0; i < oilSurface.impasto.length; i++) {
      if (oilSurface.impasto[i] > maxImpasto) maxImpasto = oilSurface.impasto[i];
    }
    expect(maxImpasto).toBeGreaterThan(0.1);

    const darkSurface = new PaintSurface(80, 80, 'toned-charcoal', [36, 38, 42], 0.5, 5);
    const wc = getTool('watercolor');
    wc.paintStroke(darkSurface, makeLineStroke(40, [248, 246, 242], 6, 0.75, 0, 0.3), new SeededRng(5));
    const centerLum = darkSurface.rgba[(40 * 80 + 35) * 4];
    expect(centerLum).toBeGreaterThan(100);
  });

  it('precision brush with edgeProtection prevents strokes from bleeding across sharp CIELAB edges', () => {
    const w = 80;
    const h = 80;
    const targetRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const v = x < 40 ? 14 : 246;
        targetRgba[o] = v;
        targetRgba[o + 1] = v;
        targetRgba[o + 2] = v;
        targetRgba[o + 3] = 255;
      }
    }

    const maps = buildGuidanceMaps(targetRgba, w, h, 'illustration', 'faithful');
    const surface = new PaintSurface(w, h, 'bristol-smooth', [246, 246, 246], 0.05, 13);
    surface.setTargetLab(maps);

    // Pre-fill left half with dark pigment and right half neutral gray to test white precision stroke
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const v = x < 40 ? 14 : 130;
        surface.rgba[o] = v;
        surface.rgba[o + 1] = v;
        surface.rgba[o + 2] = v;
      }
    }

    const precision = getTool('precision');
    precision.paintStroke(
      surface,
      {
        points: [
          { x: 26, y: 40, pressure: 0.9, angle: 0 },
          { x: 54, y: 40, pressure: 0.9, angle: 0 },
        ],
        radius: 4.5,
        color: [246, 246, 246],
        opacity: 0.92,
        smudge: 0,
        toothStrength: 0,
        edgeProtection: 0.92,
      },
      new SeededRng(13)
    );

    // Left dark side (x = 34..38) must remain dark, while right side (x = 43..48) receives bright white
    const leftSideR = surface.rgba[(40 * w + 36) * 4];
    const rightSideR = surface.rgba[(40 * w + 45) * 4];
    expect(leftSideR).toBeLessThan(30);
    expect(rightSideR).toBeGreaterThan(215);
  });
});
