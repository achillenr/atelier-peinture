import { describe, expect, it } from 'vitest';
import { applyVibrance } from '../color/color';
import { buildGuidanceMaps } from '../analysis/guidanceMaps';
import { exportStrokesToSvg } from '../export/svgExporter';
import { StrokePlanner } from '../planner/strokePlanner';
import { getMangaPasses, getPhotorealisticPasses, getPresetById } from '../presets/presets';
import { validateImportedRecipe } from '../presets/recipeValidator';
import { generateDemoIllustration, generateDemoPhoto } from '../samples/demoImages';
import { PaintSurface } from '../substrate/paintSurface';
import type { MasterSettings, PhotorealFinish, StrokeRecord } from '../types';

function runPreset(
  presetId: string,
  width: number,
  height: number,
  seed: number,
  maxTotalStrokes = 20000,
  batchSize = 300,
  useIllustration = false
) {
  const demo = useIllustration
    ? generateDemoIllustration(width, height)
    : generateDemoPhoto(width, height);
  const recipe = getPresetById(presetId);
  const settings: MasterSettings = {
    realism: recipe.defaultRealism,
    detail: recipe.defaultDetail,
    expressiveness: recipe.defaultExpressiveness,
    grainIntensity: recipe.grainIntensity,
    substrate: recipe.substrate,
    paperColor: [...recipe.paperColor],
    paletteMode: recipe.paletteMode,
    sourceMode: 'auto',
    workResolution: Math.max(width, height),
    maxTotalStrokes,
    seed,
  };

  const maps = buildGuidanceMaps(
    demo.rgba,
    width,
    height,
    settings.sourceMode,
    settings.paletteMode
  );
  const surface = new PaintSurface(
    width,
    height,
    settings.substrate,
    settings.paperColor,
    settings.grainIntensity,
    settings.seed
  );
  const initialDeltaE = surface.computeMeanDeltaE(maps, 2);
  const planner = new StrokePlanner(maps, surface, recipe, settings);
  const records: StrokeRecord[] = [];
  const visitedPassIndices = new Set<number>();

  let done = false;
  let finalProgress = planner.stepBatch(0).progress;
  while (!done) {
    const res = planner.stepBatch(batchSize);
    done = res.done;
    finalProgress = res.progress;
    visitedPassIndices.add(res.progress.currentPassIndex);
    for (const r of res.newRecords) records.push(r);
  }

  const finalDeltaE = surface.computeMeanDeltaE(maps, 2);
  return {
    recipe,
    settings,
    surface,
    initialDeltaE,
    finalDeltaE,
    finalProgress,
    records,
    visitedPassIndices,
  };
}

describe('End-to-end Painting Pipeline & Exports', () => {
  it('is strictly deterministic for identical seeds', () => {
    const runA = runPreset('pastel-soft', 120, 90, 2026, 3500, 120);
    const runB = runPreset('pastel-soft', 120, 90, 2026, 3500, 300);

    expect(runA.surface.rgba.length).toBe(runB.surface.rgba.length);
    for (let i = 0; i < runA.surface.rgba.length; i++) {
      expect(runA.surface.rgba[i]).toBe(runB.surface.rgba[i]);
    }
    // Verify zero lost/duplicated SVG records regardless of batch chunking
    expect(runA.records.length).toBe(runB.records.length);
  });

  it('converges photorealistically with sharp ΔE CIELAB reduction', () => {
    const res = runPreset('photorealistic', 160, 120, 777, 18000);
    const reductionRatio = (res.initialDeltaE - res.finalDeltaE) / res.initialDeltaE;

    expect(res.finalProgress.strokeCount).toBeGreaterThan(800);
    expect(res.finalDeltaE).toBeLessThan(14);
    expect(reductionRatio).toBeGreaterThan(0.55);
  });

  it('allocates tight global stroke budgets proportionally across all passes', () => {
    // 5-pass photorealistic preset capped at 500 strokes must STILL visit all 5 passes
    const res = runPreset('photorealistic', 120, 90, 42, 500, 20);
    expect(res.finalProgress.strokeCount).toBeLessThanOrEqual(500);
    expect(res.visitedPassIndices.has(0)).toBe(true);
    expect(res.visitedPassIndices.has(1)).toBe(true);
    expect(res.visitedPassIndices.has(2)).toBe(true);
    expect(res.visitedPassIndices.has(3)).toBe(true);
    expect(res.visitedPassIndices.has(4)).toBe(true);
  });

  it('handles tiny boundary-heavy 32x32 canvases with zero NaNs', () => {
    const res = runPreset('abstract-expressive', 32, 32, 9, 400);
    for (let i = 0; i < res.surface.rgba.length; i++) {
      expect(Number.isNaN(res.surface.rgba[i])).toBe(false);
    }
    for (let i = 0; i < res.surface.labL.length; i++) {
      expect(Number.isNaN(res.surface.labL[i])).toBe(false);
    }
  });

  it('excludes smudge passes from SVG and exports smooth quadratic Q curves & stipple circles', () => {
    // Pastel Soft has smudge pass at passIndex 1 (pass-2 in SVG)
    const pastelRes = runPreset('pastel-soft', 120, 90, 321, 3000);
    const pastelPassIndices = new Set(pastelRes.records.map((r) => r.passIndex));
    expect(pastelPassIndices.has(0)).toBe(true);
    expect(pastelPassIndices.has(1)).toBe(false);
    expect(pastelPassIndices.has(2)).toBe(true);

    const markerRes = runPreset('comic-marker', 120, 90, 123, 2500, 300, true);
    const markerSvg = exportStrokesToSvg(
      120,
      90,
      markerRes.recipe.paperColor,
      markerRes.recipe.passes,
      markerRes.records
    );
    expect(markerSvg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(markerSvg).toContain('<g id="pass-1"');
    expect(markerSvg).toContain(' Q');
    expect(markerSvg.endsWith('</svg>')).toBe(true);

    // Verify stipple & highlightOnly / charcoal-sanguine / academic-pencil modes
    const stippleRes = runPreset('stipple-engraving', 96, 72, 55, 1800);
    const stippleSvg = exportStrokesToSvg(
      96,
      72,
      stippleRes.recipe.paperColor,
      stippleRes.recipe.passes,
      stippleRes.records
    );
    expect(stippleSvg).toContain('<circle ');

    const sangRes = runPreset('charcoal-sanguine', 96, 72, 77, 1800);
    expect(sangRes.finalProgress.strokeCount).toBeGreaterThan(200);

    const acadRes = runPreset('academic-pencil', 96, 72, 88, 1800);
    expect(acadRes.finalProgress.strokeCount).toBeGreaterThan(200);
  });

  it('strictly validates and clamps imported JSON recipes', () => {
    const fallback = runPreset('pastel-soft', 64, 48, 1, 500).settings;

    expect(() => validateImportedRecipe('{invalid', fallback)).toThrow();
    expect(() => validateImportedRecipe(JSON.stringify({ passes: [] }), fallback)).toThrow();
    expect(() =>
      validateImportedRecipe(
        JSON.stringify({ passes: [{ toolId: 'laser-beam', mode: 'fill' }] }),
        fallback
      )
    ).toThrow();

    const clamped = validateImportedRecipe(
      JSON.stringify({
        recipe: {
          id: 'custom-test',
          name: 'Test Clamped',
          passes: [
            {
              toolId: 'oil',
              mode: 'guided',
              minRadius: 0,
              maxRadius: 999,
              opacity: 5,
              edgeProtection: 3,
            },
          ],
        },
        settings: {
          workResolution: 99999,
          maxTotalStrokes: 500000,
          realism: 42,
        },
      }),
      fallback
    );

    expect(clamped.recipe.passes[0].minRadius).toBeGreaterThanOrEqual(0.5);
    expect(clamped.recipe.passes[0].maxRadius).toBeLessThanOrEqual(60);
    expect(clamped.recipe.passes[0].opacity).toBeLessThanOrEqual(1);
    expect(clamped.recipe.passes[0].edgeProtection).toBe(1);
    expect(clamped.settings.workResolution).toBeLessThanOrEqual(3200);
    expect(clamped.settings.maxTotalStrokes).toBeLessThanOrEqual(200000);
    expect(clamped.settings.realism).toBe(10);
  });

  it('converges crisply on high-contrast fine signage patterns for both hyperreal and painterly-fine finishes', () => {
    const w = 96;
    const h = 72;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        // High-contrast micro bars + neon red/cyan sign block
        let r = 235;
        let g = 236;
        let b = 240;
        if (y >= 12 && y < 32 && x >= 10 && x < 46) {
          const isBar = ((x - 10) % 6) < 3;
          r = isBar ? 18 : 246;
          g = isBar ? 18 : 246;
          b = isBar ? 22 : 246;
        } else if (y >= 38 && y < 60 && x >= 50 && x < 86) {
          r = x < 68 ? 225 : 22;
          g = x < 68 ? 42 : 178;
          b = x < 68 ? 60 : 210;
        } else if (y >= 40 && y < 58 && x >= 12 && x < 42) {
          r = 45 + ((x - 12) * 5);
          g = 65 + ((y - 40) * 6);
          b = 110;
        }
        rgba[o] = r;
        rgba[o + 1] = g;
        rgba[o + 2] = b;
        rgba[o + 3] = 255;
      }
    }

    const baseRecipe = getPresetById('photorealistic');
    const results: Record<PhotorealFinish, { deltaE: number; precisionCount: number; oilCount: number }> = {
      hyperreal: { deltaE: 999, precisionCount: 0, oilCount: 0 },
      'painterly-fine': { deltaE: 999, precisionCount: 0, oilCount: 0 },
    };

    for (const finish of ['hyperreal', 'painterly-fine'] as const) {
      const recipe = {
        ...baseRecipe,
        passes: getPhotorealisticPasses(finish),
      };
      const settings: MasterSettings = {
        realism: recipe.defaultRealism,
        detail: recipe.defaultDetail,
        expressiveness: recipe.defaultExpressiveness,
        grainIntensity: finish === 'painterly-fine' ? 0.14 : 0.06,
        substrate: recipe.substrate,
        paperColor: [...recipe.paperColor],
        paletteMode: 'faithful',
        sourceMode: 'illustration',
        workResolution: w,
        maxTotalStrokes: 24000,
        seed: 777,
      };
      const maps = buildGuidanceMaps(rgba, w, h, settings.sourceMode, settings.paletteMode);
      const surface = new PaintSurface(w, h, settings.substrate, settings.paperColor, settings.grainIntensity, settings.seed);
      const planner = new StrokePlanner(maps, surface, recipe, settings);
      const records: StrokeRecord[] = [];
      let done = false;
      while (!done) {
        const res = planner.stepBatch(600);
        done = res.done;
        for (const rec of res.newRecords) records.push(rec);
      }
      results[finish] = {
        deltaE: surface.computeMeanDeltaE(maps, 1),
        precisionCount: records.filter((r) => r.toolId === 'precision').length,
        oilCount: records.filter((r) => r.toolId === 'oil').length,
      };
    }

    expect(results.hyperreal.deltaE).toBeLessThan(10);
    expect(results['painterly-fine'].deltaE).toBeLessThan(12);
    expect(results.hyperreal.precisionCount).toBeGreaterThan(200);
    expect(results.hyperreal.oilCount).toBe(0);
    expect(results['painterly-fine'].oilCount).toBeGreaterThan(100);
    expect(results['painterly-fine'].precisionCount).toBeGreaterThan(50);
  });

  it('supports vibrance boost and renders Manga B&W (screentone + G-Pen) and Manga Color cleanly', () => {
    // Vibrance preserves neutral greys and boosts saturated chroma
    expect(applyVibrance(128, 128, 128, 0.7)).toEqual([128, 128, 128]);
    const [vr, vg, vb] = applyVibrance(190, 95, 110, 0.6);
    expect(vr - vg).toBeGreaterThan(190 - 95);
    expect(vb).toBeLessThanOrEqual(110);

    // Manga B&W screentone + shadowOnly + ink contour
    const bwRes = runPreset('manga', 96, 72, 101, 12000);
    expect(bwRes.visitedPassIndices.has(0)).toBe(true);
    expect(bwRes.visitedPassIndices.has(1)).toBe(true);
    expect(bwRes.visitedPassIndices.has(2)).toBe(true);
    expect(bwRes.records.some((r) => r.isDot)).toBe(true);

    // Manga Color variant
    const demo = generateDemoIllustration(96, 72);
    const mangaBase = getPresetById('manga');
    const colorRecipe = {
      ...mangaBase,
      paletteMode: 'faithful' as const,
      passes: getMangaPasses('color'),
    };
    const settings: MasterSettings = {
      realism: colorRecipe.defaultRealism,
      detail: colorRecipe.defaultDetail,
      expressiveness: colorRecipe.defaultExpressiveness,
      grainIntensity: colorRecipe.grainIntensity,
      substrate: colorRecipe.substrate,
      paperColor: [...colorRecipe.paperColor],
      paletteMode: 'faithful',
      sourceMode: 'illustration',
      workResolution: 96,
      maxTotalStrokes: 14000,
      seed: 202,
    };
    const maps = buildGuidanceMaps(demo.rgba, 96, 72, settings.sourceMode, settings.paletteMode);
    const surface = new PaintSurface(96, 72, settings.substrate, settings.paperColor, settings.grainIntensity, settings.seed);
    const planner = new StrokePlanner(maps, surface, colorRecipe, settings);
    let done = false;
    let total = 0;
    while (!done) {
      const res = planner.stepBatch(500);
      done = res.done;
      total = res.progress.strokeCount;
    }
    expect(total).toBeGreaterThan(400);
    expect(surface.computeMeanDeltaE(maps, 2)).toBeLessThan(15);

    // Upgraded comic-marker uses faithful vibrant palette
    const markerRes = runPreset('comic-marker', 96, 72, 303, 12000);
    expect(markerRes.recipe.paletteMode).toBe('faithful');
    expect(markerRes.finalDeltaE).toBeLessThan(16);

    // Engraving & Palette Knife presets + focusMask boost
    const gravRes = runPreset('engraving-intaglio', 96, 72, 404, 12000);
    expect(gravRes.finalProgress.strokeCount).toBeGreaterThan(250);

    const knifeRes = runPreset('palette-knife-oil', 96, 72, 505, 10000);
    expect(knifeRes.finalProgress.strokeCount).toBeGreaterThan(200);
    let maxImp = 0;
    for (let i = 0; i < knifeRes.surface.impasto.length; i++) {
      if (knifeRes.surface.impasto[i] > maxImp) maxImp = knifeRes.surface.impasto[i];
    }
    expect(maxImp).toBeGreaterThan(0.2);

    // Focus mask concentrates finer detail on focused region
    const focusMask = new Float32Array(96 * 72);
    for (let y = 16; y < 56; y++) {
      for (let x = 20; x < 70; x++) {
        focusMask[y * 96 + x] = 1;
      }
    }
    const focusSurface = new PaintSurface(96, 72, 'bristol-smooth', [248, 248, 248], 0.06, 1);
    const focusMaps = buildGuidanceMaps(demo.rgba, 96, 72, 'illustration', 'faithful');
    const focusPlanner = new StrokePlanner(
      focusMaps,
      focusSurface,
      getPresetById('photorealistic'),
      { ...settings, maxTotalStrokes: 6000 },
      focusMask
    );
    let fDone = false;
    let fCount = 0;
    while (!fDone) {
      const r = focusPlanner.stepBatch(500);
      fDone = r.done;
      fCount = r.progress.strokeCount;
    }
    expect(fCount).toBeGreaterThan(200);
  });

  it('produces dramatically different stroke density and fidelity between realism/detail 1 and 10', () => {
    const demo = generateDemoPhoto(120, 90);
    const recipe = getPresetById('photorealistic');
    const maps = buildGuidanceMaps(demo.rgba, 120, 90, 'photo', 'faithful');

    const runLevel = (realism: number, detail: number) => {
      const s: MasterSettings = {
        realism,
        detail,
        expressiveness: 0,
        grainIntensity: 0.06,
        substrate: recipe.substrate,
        paperColor: [...recipe.paperColor],
        paletteMode: 'faithful',
        sourceMode: 'photo',
        workResolution: 120,
        maxTotalStrokes: 40000,
        seed: 77,
      };
      const surf = new PaintSurface(120, 90, s.substrate, s.paperColor, s.grainIntensity, s.seed);
      const planner = new StrokePlanner(maps, surf, recipe, s);
      let done = false;
      let count = 0;
      while (!done) {
        const res = planner.stepBatch(500);
        done = res.done;
        count = res.progress.strokeCount;
      }
      return { count, deltaE: surf.computeMeanDeltaE(maps, 2) };
    };

    const low = runLevel(1, 1);
    const high = runLevel(10, 10);
    expect(high.count).toBeGreaterThan(low.count * 2);
    expect(low.deltaE).toBeGreaterThan(high.deltaE + 2);
  });
});
