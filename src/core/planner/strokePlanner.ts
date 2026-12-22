import {
  applyColorJitter,
  applyVibrance,
  deltaE2,
  rgbToHex,
  rgbToLab,
} from '../color/color';
import { SeededRng } from '../math/rng';
import type { PaintSurface } from '../substrate/paintSurface';
import { getTool } from '../tools';
import type {
  GuidanceMaps,
  MasterSettings,
  PassConfig,
  RenderProgress,
  StrokePoint,
  StrokeRecord,
  StyleRecipe,
} from '../types';

const MAX_SVG_RECORDS = 25000;

interface PreparedPass {
  config: PassConfig;
  passIndex: number;
  effectiveMinR: number;
  effectiveMaxR: number;
  effectiveThreshold: number;
  effectiveThreshold2: number;
  effectiveColorStop2: number;
  effectiveBudget: number;
  effectiveColorJitter: number;
  effectiveAngleJitter: number;
  effectiveEdgeProtection: number;
  passRng: SeededRng;
  candidatesReady: boolean;
  candX: Float32Array;
  candY: Float32Array;
  candTier: Uint8Array;
  candCount: number;
  cursor: number;
  strokesExecuted: number;
}

export interface PlannerBatchResult {
  done: boolean;
  strokesExecutedInBatch: number;
  progress: RenderProgress;
  newRecords: StrokeRecord[];
}

const EMPTY_F32 = new Float32Array(0);
const EMPTY_U8 = new Uint8Array(0);

/**
 * Coarse-to-fine multi-pass artistic stroke planner.
 * Converts MasterSettings (realism, detail, expressiveness) + StyleRecipe passes
 * into error-driven physical strokes across all 7 pass modes.
 */
export class StrokePlanner {
  private readonly maps: GuidanceMaps;
  private readonly surface: PaintSurface;
  private readonly settings: MasterSettings;
  private readonly focusMask?: Float32Array;
  private readonly rng: SeededRng;
  private readonly preparedPasses: PreparedPass[];
  private readonly startTime: number;

  private activeIdx = 0;
  private totalStrokesExecuted = 0;
  private totalRecordsKept = 0;
  private cachedDeltaE = 0;
  private strokesSinceDeltaE = 0;

  constructor(
    maps: GuidanceMaps,
    surface: PaintSurface,
    recipe: StyleRecipe,
    settings: MasterSettings,
    focusMask?: Float32Array
  ) {
    this.maps = maps;
    this.surface = surface;
    this.surface.setTargetLab(this.maps);
    this.settings = settings;
    this.focusMask =
      focusMask && focusMask.length === maps.width * maps.height
        ? focusMask
        : undefined;
    this.rng = new SeededRng(settings.seed);
    this.startTime = Date.now();

    const enabledPasses = recipe.passes.filter((p) => p.enabled);
    this.preparedPasses = enabledPasses.map((pass, idx) =>
      this.preparePassMeta(pass, idx, enabledPasses.length)
    );

    // Proportional global stroke budget allocation so late detail/contour passes never get starved
    const globalMax = Math.max(100, this.settings.maxTotalStrokes);
    const totalRawBudget = this.preparedPasses.reduce(
      (sum, p) => sum + p.effectiveBudget,
      0
    );
    if (totalRawBudget > globalMax && this.preparedPasses.length > 0) {
      const ratio = globalMax / totalRawBudget;
      const minPerPass = Math.max(
        5,
        Math.min(25, Math.floor(globalMax / this.preparedPasses.length))
      );
      for (const p of this.preparedPasses) {
        p.effectiveBudget = Math.max(
          minPerPass,
          Math.floor(p.effectiveBudget * ratio)
        );
      }
    }

    this.cachedDeltaE = this.surface.computeMeanDeltaE(this.maps, 4);
  }

  getActivePassIndex(): number {
    return this.activeIdx;
  }

  private preparePassMeta(
    pass: PassConfig,
    passIndex: number,
    totalPasses: number
  ): PreparedPass {
    const w = this.maps.width;
    const h = this.maps.height;
    const realismNorm = (this.settings.realism - 1) / 9; // 0..1
    const detailNorm = (this.settings.detail - 1) / 9; // 0..1
    const expNorm = this.settings.expressiveness / 10; // 0..1

    // Scale brush size relative to canvas resolution (~960px baseline)
    const resScale = Math.max(0.42, Math.min(1.6, Math.max(w, h) / 960));

    // Detail & realism strongly govern brushstroke scale (bold/simplified at 1 -> micro-precision at 10)
    const detailRadiusScale = 2.6 - detailNorm * 1.8; // 2.6x down to 0.8x
    const realismRadiusScale = 1.85 - realismNorm * 1.0; // 1.85x down to 0.85x
    let effectiveMinR = Math.max(
      0.48,
      pass.minRadius * resScale * detailRadiusScale * realismRadiusScale
    );
    let effectiveMaxR = Math.max(
      effectiveMinR + 0.35,
      pass.maxRadius * resScale * (2.25 - detailNorm * 1.45) * (1.35 - realismNorm * 0.4)
    );

    // At very high realism on the final detail pass, guarantee micro-precision
    if (
      passIndex === totalPasses - 1 &&
      pass.mode === 'detail' &&
      this.settings.realism >= 8 &&
      this.settings.detail >= 6
    ) {
      const capMin = (pass.edgeProtection ?? 0) >= 0.7 ? 0.9 : 1.15;
      const capMax = (pass.edgeProtection ?? 0) >= 0.7 ? 1.8 : 2.4;
      effectiveMinR = Math.min(effectiveMinR, capMin * Math.max(0.6, resScale));
      effectiveMaxR = Math.min(effectiveMaxR, capMax * Math.max(0.65, resScale));
    }

    // Error threshold tightens dramatically with realism (3.2x loose at 1 -> 0.35x at 10)
    const realismThreshScale = 3.2 - realismNorm * 2.85;
    const minThresh = this.settings.realism >= 9 ? 0.9 : 1.5;
    const effectiveThreshold = Math.max(minThresh, pass.errorThreshold * realismThreshScale);

    // Color-bleed guard along strokes
    const effectiveColorStop =
      this.settings.realism >= 8
        ? 8.5 + (1 - realismNorm) * 28
        : 16 + (1 - realismNorm) * 42;

    // Expressiveness & low realism unlock organic jitter; realism >= 9 keeps jitter near 0
    const jitterMult = (0.3 + expNorm * 1.35) * (1.25 - realismNorm * 1.05);
    const baseStyleFreedom = Math.max(0, 1 - realismNorm * 1.25);
    const effectiveColorJitter = Math.max(
      0,
      pass.colorJitter * jitterMult + baseStyleFreedom * 0.12
    );
    const effectiveAngleJitter = Math.max(
      0,
      pass.angleJitter * jitterMult + baseStyleFreedom * 0.2
    );
    const effectiveEdgeProtection =
      (pass.edgeProtection ?? 0) * Math.pow(realismNorm, 0.75);

    const areaScale = Math.max(0.3, (w * h) / (960 * 720));
    const detailBudgetScale = 0.1 + Math.pow(detailNorm, 1.45) * 1.35;
    let effectiveBudget = Math.max(
      15,
      Math.round(pass.maxStrokes * Math.sqrt(areaScale) * detailBudgetScale)
    );
    // At minimal detail (1..2), suppress late micro-detail passes so the result stays bold & simplified
    if (this.settings.detail <= 2 && pass.mode === 'detail' && passIndex >= 2) {
      effectiveBudget =
        this.settings.detail === 1 && passIndex >= 3
          ? 0
          : Math.max(10, Math.round(effectiveBudget * 0.18));
    }

    return {
      config: pass,
      passIndex,
      effectiveMinR,
      effectiveMaxR,
      effectiveThreshold,
      effectiveThreshold2: effectiveThreshold * effectiveThreshold,
      effectiveColorStop2: effectiveColorStop * effectiveColorStop,
      effectiveBudget,
      effectiveColorJitter,
      effectiveAngleJitter,
      effectiveEdgeProtection,
      passRng: this.rng.fork(passIndex + 101),
      candidatesReady: false,
      candX: EMPTY_F32,
      candY: EMPTY_F32,
      candTier: EMPTY_U8,
      candCount: 0,
      cursor: 0,
      strokesExecuted: 0,
    };
  }

  /**
   * Lazy per-pass flat TypedArray candidate generator.
   * Built right before a pass runs so detail passes can sample true residual ΔE error.
   */
  private ensurePassCandidates(p: PreparedPass): void {
    if (p.candidatesReady) return;
    p.candidatesReady = true;

    const pass = p.config;
    const effectiveMaxR = p.effectiveMaxR;
    const budget = p.effectiveBudget;
    const passRng = p.passRng;
    const w = this.maps.width;
    const h = this.maps.height;

    const tmpX: number[] = [];
    const tmpY: number[] = [];
    const tmpT: number[] = [];

    if (pass.mode === 'engraving') {
      const lineStep = Math.max(2.8, Math.round(effectiveMaxR * pass.spacing * 2.15));
      for (let y = Math.floor(lineStep / 2); y < h; y += lineStep) {
        const stagger = ((Math.floor(y / lineStep) % 2) * lineStep) >> 1;
        for (let x = stagger; x < w; x += lineStep) {
          const idx = y * w + x;
          if (this.maps.luminance[idx] >= 0.85) continue;
          tmpX.push(x + passRng.range(-0.4, 0.4));
          tmpY.push(y + passRng.range(-0.4, 0.4));
          tmpT.push(0);
        }
      }
      this.packAndShuffleCandidates(p, tmpX, tmpY, tmpT, passRng, budget * 2);
      p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
      return;
    }

    if (pass.mode === 'hatch') {
      const baseStep = Math.max(3, Math.round(effectiveMaxR * pass.spacing * 2.2));
      for (let tier = 0; tier < 3; tier++) {
        const tierStep = Math.max(
          2,
          Math.round(baseStep * (tier === 0 ? 1.1 : tier === 1 ? 1.0 : 0.9))
        );
        const jitterAmp = tierStep * 0.35;
        for (let y = Math.floor(tierStep / 2); y < h; y += tierStep) {
          for (let x = Math.floor(tierStep / 2); x < w; x += tierStep) {
            const idx = y * w + x;
            const lum = this.maps.luminance[idx];
            if (tier === 0 && lum >= 0.8) continue;
            if (tier === 1 && lum >= 0.5) continue;
            if (tier === 2 && lum >= 0.27) continue;
            tmpX.push(
              Math.min(w - 1, Math.max(0, x + passRng.range(-jitterAmp, jitterAmp)))
            );
            tmpY.push(
              Math.min(h - 1, Math.max(0, y + passRng.range(-jitterAmp, jitterAmp)))
            );
            tmpT.push(tier);
          }
        }
      }
      this.packAndShuffleCandidates(p, tmpX, tmpY, tmpT, passRng, budget * 2);
      p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
      return;
    }

    if (pass.mode === 'screentone') {
      const step = Math.max(3.2, effectiveMaxR * pass.spacing * 2.15);
      const diag = Math.hypot(w, h);
      const cos45 = Math.SQRT1_2;
      const cx0 = w * 0.5;
      const cy0 = h * 0.5;
      for (let v = -diag * 0.55; v <= diag * 0.55; v += step) {
        for (let u = -diag * 0.55; u <= diag * 0.55; u += step) {
          const x = cx0 + (u - v) * cos45;
          const y = cy0 + (u + v) * cos45;
          if (x < 0 || x > w - 1 || y < 0 || y > h - 1) continue;
          const idx = (y | 0) * w + (x | 0);
          if (this.maps.luminance[idx] >= 0.86) continue;
          tmpX.push(x);
          tmpY.push(y);
          tmpT.push(0);
        }
      }
      this.packAndShuffleCandidates(p, tmpX, tmpY, tmpT, passRng);
      p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
      return;
    }

    if (pass.mode === 'stipple') {
      const targetCandidates = Math.min(
        budget * 3,
        Math.max(budget, Math.round(w * h * 0.45))
      );
      const faithfulMode = this.settings.paletteMode === 'faithful';
      for (let i = 0; i < targetCandidates; i++) {
        const x = passRng.range(0, w - 1);
        const y = passRng.range(0, h - 1);
        const idx = (y | 0) * w + (x | 0);
        const lum = this.maps.luminance[idx];
        const edge = this.maps.edgeMap[idx];
        const prob = faithfulMode
          ? Math.min(1, 0.28 + this.maps.saliencyMap[idx] * 0.72)
          : Math.min(1, (1 - lum) * 0.92 + edge * 0.5);
        if (passRng.next() < prob) {
          tmpX.push(x);
          tmpY.push(y);
          tmpT.push(0);
        }
      }
      this.packCandidatesDirect(p, tmpX, tmpY, tmpT);
      p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
      return;
    }

    if (pass.mode === 'contour') {
      const cell = Math.max(2, Math.round(effectiveMaxR * pass.spacing * 1.8));
      const edgeThresh = this.maps.effectiveKind === 'illustration' ? 0.24 : 0.34;
      for (let cy = 0; cy < h; cy += cell) {
        for (let cx = 0; cx < w; cx += cell) {
          let bestX = cx;
          let bestY = cy;
          let bestE = -1;
          const yEnd = Math.min(h, cy + cell);
          const xEnd = Math.min(w, cx + cell);
          for (let y = cy; y < yEnd; y++) {
            for (let x = cx; x < xEnd; x++) {
              const e = this.maps.edgeMap[y * w + x];
              if (e > bestE) {
                bestE = e;
                bestX = x;
                bestY = y;
              }
            }
          }
          if (bestE >= edgeThresh) {
            tmpX.push(bestX);
            tmpY.push(bestY);
            tmpT.push(0);
          }
        }
      }
      this.packAndShuffleCandidates(p, tmpX, tmpY, tmpT, passRng);
      p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
      return;
    }

    // Detail pass: 5-bucket residual CIELAB ΔE priority ordering (O(N)) so sharp borders & thin glyphs are never starved
    if (pass.mode === 'detail') {
      const tile = Math.max(
        effectiveMaxR <= 2.4 ? 2 : 3,
        Math.round(effectiveMaxR * pass.spacing * 1.1)
      );
      const innerStep = tile <= 3 ? 1 : Math.max(1, Math.floor(tile / 2));
      const thresh2 = p.effectiveThreshold2;

      const bx: number[][] = [[], [], [], [], []];
      const by: number[][] = [[], [], [], [], []];

      for (let cy = 0; cy < h; cy += tile) {
        const yEnd = Math.min(h, cy + tile);
        for (let cx = 0; cx < w; cx += tile) {
          const xEnd = Math.min(w, cx + tile);
          let bestErr2 = -1;
          let bestX = cx;
          let bestY = cy;

          for (let py = cy; py < yEnd; py += innerStep) {
            const rowOff = py * w;
            for (let px = cx; px < xEnd; px += innerStep) {
              const idx = rowOff + px;
              const err2 = deltaE2(
                this.surface.labL[idx],
                this.surface.labA[idx],
                this.surface.labB[idx],
                this.maps.labL[idx],
                this.maps.labA[idx],
                this.maps.labB[idx]
              );
              if (err2 > bestErr2) {
                bestErr2 = err2;
                bestX = px;
                bestY = py;
              }
            }
          }

          if (bestErr2 < thresh2) continue;

          // Boost high-saliency & user-focused detail pixels within bucket thresholds
          const pIdx = bestY * w + bestX;
          const salBoost = 1 + this.maps.saliencyMap[pIdx] * pass.saliencyWeight * 0.28;
          const focusBoost = this.focusMask ? 1 + this.focusMask[pIdx] * 1.85 : 1;
          const score2 = bestErr2 * salBoost * focusBoost;

          const bIdx =
            score2 > 1444 // ΔE > 38
              ? 0
              : score2 > 400 // ΔE > 20
                ? 1
                : score2 > 100 // ΔE > 10
                  ? 2
                  : score2 > 20.25 // ΔE > 4.5
                    ? 3
                    : 4;

          bx[bIdx].push(Math.min(w - 1, Math.max(0, bestX + passRng.range(-0.35, 0.35))));
          by[bIdx].push(Math.min(h - 1, Math.max(0, bestY + passRng.range(-0.35, 0.35))));
        }
      }

      const maxQueued = Math.max(budget, Math.round(budget * 1.45));
      for (let bIdx = 0; bIdx < 5 && tmpX.length < maxQueued; bIdx++) {
        const xs = bx[bIdx];
        const ys = by[bIdx];
        const len = xs.length;
        for (let i = len - 1; i > 0; i--) {
          const j = Math.floor(passRng.next() * (i + 1));
          const tx = xs[i];
          xs[i] = xs[j];
          xs[j] = tx;
          const ty = ys[i];
          ys[i] = ys[j];
          ys[j] = ty;
        }
        const take = Math.min(len, maxQueued - tmpX.length);
        for (let i = 0; i < take; i++) {
          tmpX.push(xs[i]);
          tmpY.push(ys[i]);
          tmpT.push(0);
        }
      }

      this.packCandidatesDirect(p, tmpX, tmpY, tmpT);
      p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
      return;
    }

    // fill / guided / smudge: grid cells covering canvas
    const cell = Math.max(
      3,
      Math.round(effectiveMaxR * pass.spacing * (pass.mode === 'fill' ? 1.15 : 1.35))
    );
    for (let cy = 0; cy < h; cy += cell) {
      for (let cx = 0; cx < w; cx += cell) {
        tmpX.push(Math.min(w - 1, cx + passRng.range(0, cell)));
        tmpY.push(Math.min(h - 1, cy + passRng.range(0, cell)));
        tmpT.push(0);
      }
    }

    this.packAndShuffleCandidates(p, tmpX, tmpY, tmpT, passRng);
    p.effectiveBudget = Math.min(p.effectiveBudget, p.candCount);
  }

  private packCandidatesDirect(
    p: PreparedPass,
    xs: number[],
    ys: number[],
    ts: number[]
  ): void {
    const count = xs.length;
    p.candX = new Float32Array(xs);
    p.candY = new Float32Array(ys);
    p.candTier = new Uint8Array(ts);
    p.candCount = count;
  }

  private packAndShuffleCandidates(
    p: PreparedPass,
    xs: number[],
    ys: number[],
    ts: number[],
    rng: SeededRng,
    capCount?: number
  ): void {
    const n = xs.length;
    const xArr = new Float32Array(xs);
    const yArr = new Float32Array(ys);
    const tArr = new Uint8Array(ts);

    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const tx = xArr[i];
      xArr[i] = xArr[j];
      xArr[j] = tx;
      const ty = yArr[i];
      yArr[i] = yArr[j];
      yArr[j] = ty;
      const tt = tArr[i];
      tArr[i] = tArr[j];
      tArr[j] = tt;
    }

    if (capCount !== undefined && capCount < n) {
      p.candX = xArr.subarray(0, capCount);
      p.candY = yArr.subarray(0, capCount);
      p.candTier = tArr.subarray(0, capCount);
      p.candCount = capCount;
    } else {
      p.candX = xArr;
      p.candY = yArr;
      p.candTier = tArr;
      p.candCount = n;
    }
  }

  /**
   * Execute up to `maxBatchStrokes` strokes (scanning at most `maxCandidateChecks` candidates)
   * and report telemetry + non-smudge SVG records.
   */
  stepBatch(maxBatchStrokes: number, maxCandidateChecks = 6000): PlannerBatchResult {
    const newRecords: StrokeRecord[] = [];
    let executed = 0;
    let checks = 0;

    while (
      executed < maxBatchStrokes &&
      checks < maxCandidateChecks &&
      this.activeIdx < this.preparedPasses.length
    ) {
      if (this.totalStrokesExecuted >= this.settings.maxTotalStrokes) {
        this.activeIdx = this.preparedPasses.length;
        break;
      }

      const p = this.preparedPasses[this.activeIdx];
      this.ensurePassCandidates(p);

      if (p.strokesExecuted >= p.effectiveBudget || p.cursor >= p.candCount) {
        this.activeIdx++;
        continue;
      }

      const idx = p.cursor++;
      checks++;
      const res = this.tryExecuteCandidate(
        p,
        p.candX[idx],
        p.candY[idx],
        p.candTier[idx]
      );
      if (res.painted) {
        executed++;
        p.strokesExecuted++;
        this.totalStrokesExecuted++;
        this.strokesSinceDeltaE++;
        if (res.record && this.totalRecordsKept < MAX_SVG_RECORDS) {
          newRecords.push(res.record);
          this.totalRecordsKept++;
        }
      }
    }

    // Recompute mean Delta-E periodically to keep telemetry accurate without overhead
    if (
      this.strokesSinceDeltaE >= 140 ||
      this.activeIdx >= this.preparedPasses.length
    ) {
      this.cachedDeltaE = this.surface.computeMeanDeltaE(this.maps, 3);
      this.strokesSinceDeltaE = 0;
    }

    const totalPasses = this.preparedPasses.length;
    const done = this.activeIdx >= totalPasses;

    let progressPct = 100;
    if (!done && totalPasses > 0) {
      const p = this.preparedPasses[this.activeIdx];
      const cursorFrac = p.candCount > 0 ? p.cursor / p.candCount : 1;
      const budgetFrac =
        p.effectiveBudget > 0 ? p.strokesExecuted / p.effectiveBudget : 1;
      const activeFrac = Math.min(1, Math.max(cursorFrac, budgetFrac));
      progressPct = Math.min(
        99.5,
        ((this.activeIdx + activeFrac) / totalPasses) * 100
      );
    }

    const activePass =
      this.preparedPasses[Math.min(this.activeIdx, Math.max(0, totalPasses - 1))];

    return {
      done,
      strokesExecutedInBatch: executed,
      newRecords,
      progress: {
        currentPassIndex: Math.min(this.activeIdx, Math.max(0, totalPasses - 1)),
        totalPasses,
        passName: activePass ? activePass.config.name : 'Terminé',
        toolId: activePass ? activePass.config.toolId : 'airbrush',
        strokeCount: this.totalStrokesExecuted,
        progressPct,
        meanDeltaE: Number(this.cachedDeltaE.toFixed(2)),
        elapsedMs: Date.now() - this.startTime,
      },
    };
  }

  private tryExecuteCandidate(
    p: PreparedPass,
    candX: number,
    candY: number,
    candTier: number
  ): { painted: boolean; record: StrokeRecord | null } {
    const w = this.maps.width;
    const h = this.maps.height;
    const cfg = p.config;

    let sx = Math.max(0, Math.min(w - 1, candX));
    let sy = Math.max(0, Math.min(h - 1, candY));

    if (cfg.mode === 'guided' || (cfg.mode === 'fill' && this.rng.next() < 0.5)) {
      const searchR = Math.max(
        2,
        Math.round(p.effectiveMaxR * (cfg.mode === 'fill' ? 0.5 : 0.9))
      );
      const x0 = Math.max(0, Math.floor(sx - searchR));
      const y0 = Math.max(0, Math.floor(sy - searchR));
      const x1 = Math.min(w - 1, Math.ceil(sx + searchR));
      const y1 = Math.min(h - 1, Math.ceil(sy + searchR));
      const step = Math.max(1, Math.floor(searchR / 3));

      let bestErr2 = -1;
      for (let py = y0; py <= y1; py += step) {
        for (let px = x0; px <= x1; px += step) {
          const idx = py * w + px;
          const err2 = deltaE2(
            this.surface.labL[idx],
            this.surface.labA[idx],
            this.surface.labB[idx],
            this.maps.labL[idx],
            this.maps.labA[idx],
            this.maps.labB[idx]
          );
          if (err2 > bestErr2) {
            bestErr2 = err2;
            sx = px;
            sy = py;
          }
        }
      }
    }

    const ix = Math.max(0, Math.min(w - 1, sx | 0));
    const iy = Math.max(0, Math.min(h - 1, sy | 0));
    const seedIdx = iy * w + ix;
    const targetLum = this.maps.luminance[seedIdx];

    if (cfg.highlightOnly && targetLum < 0.7) {
      return { painted: false, record: null };
    }
    if (cfg.shadowOnly && targetLum > 0.34) {
      return { painted: false, record: null };
    }

    const currentErr2 = deltaE2(
      this.surface.labL[seedIdx],
      this.surface.labA[seedIdx],
      this.surface.labB[seedIdx],
      this.maps.labL[seedIdx],
      this.maps.labA[seedIdx],
      this.maps.labB[seedIdx]
    );

    const focusVal = this.focusMask ? this.focusMask[seedIdx] : 0;
    const effectiveThresh2 =
      focusVal > 0.05
        ? p.effectiveThreshold2 * Math.max(0.35, 1 - focusVal * 0.65)
        : p.effectiveThreshold2;

    if (
      (cfg.mode === 'fill' || cfg.mode === 'guided' || cfg.mode === 'detail') &&
      currentErr2 < effectiveThresh2
    ) {
      return { painted: false, record: null };
    }

    if (cfg.mode === 'smudge') {
      const coh = this.maps.coherenceMap[seedIdx];
      if (coh < 0.18 && currentErr2 < p.effectiveThreshold2) {
        return { painted: false, record: null };
      }
    }

    const o = seedIdx * 4;
    let r = this.maps.targetRgba[o];
    let g = this.maps.targetRgba[o + 1];
    let b = this.maps.targetRgba[o + 2];

    if (cfg.mode === 'engraving') {
      if (targetLum >= 0.85) return { painted: false, record: null };
      if (this.settings.paletteMode !== 'faithful') {
        r = 20;
        g = 22;
        b = 26;
      }
    } else if (cfg.shadowOnly && this.settings.paletteMode !== 'faithful') {
      r = 14;
      g = 14;
      b = 16;
    } else if (cfg.mode === 'contour') {
      const [dr, dg, db] = this.sampleDarkestNeighbor(ix, iy);
      r = dr;
      g = dg;
      b = db;
      if (
        currentErr2 < p.effectiveThreshold2 * 0.49 &&
        this.maps.edgeMap[seedIdx] < 0.45
      ) {
        return { painted: false, record: null };
      }
    } else if (
      cfg.mode === 'hatch' &&
      (this.settings.paletteMode === 'graphite' ||
        this.settings.paletteMode === 'charcoal')
    ) {
      // Authentic dark graphite/charcoal lead: density of overlapping hatches creates tonal depth
      if (this.settings.paletteMode === 'charcoal') {
        r = 22;
        g = 21;
        b = 20;
      } else {
        const leadScale = 0.75 + targetLum * 0.45;
        r = Math.min(125, Math.round(48 * leadScale));
        g = Math.min(128, Math.round(50 * leadScale));
        b = Math.min(134, Math.round(56 * leadScale));
      }
    }

    if ((cfg.vibrance ?? 0) > 0.001) {
      [r, g, b] = applyVibrance(r, g, b, cfg.vibrance!);
    }

    const sal = Math.min(1, this.maps.saliencyMap[seedIdx] + focusVal * 0.75);
    const salFactor = 1 - Math.min(0.88, sal * cfg.saliencyWeight);
    let radius =
      p.effectiveMinR + (p.effectiveMaxR - p.effectiveMinR) * Math.max(0, salFactor);
    if (cfg.mode === 'engraving') {
      const darkness = 1 - targetLum;
      radius =
        p.effectiveMinR +
        (p.effectiveMaxR - p.effectiveMinR) * Math.min(1, darkness * 1.15);
    } else if (focusVal > 0.05) {
      radius = Math.max(0.48, radius * (1 - focusVal * 0.42));
    }

    // Guard against broad watercolor washes stamping blotches onto thin dark illustration outlines
    if (
      cfg.mode === 'guided' &&
      cfg.toolId === 'watercolor' &&
      this.maps.effectiveKind === 'illustration' &&
      radius > 4.5 &&
      this.maps.edgeMap[seedIdx] > 0.65 &&
      targetLum < 0.25
    ) {
      return { painted: false, record: null };
    }

    const isSmudgeStroke =
      cfg.mode === 'smudge' ||
      ((cfg.toolId === 'pastel' || cfg.toolId === 'charcoal') &&
        cfg.smudge > 0.55);

    if (cfg.mode === 'stipple' || cfg.mode === 'screentone') {
      if (cfg.mode === 'screentone') {
        const darkness = 1 - targetLum;
        if (darkness < 0.14) {
          return { painted: false, record: null };
        }
        if (this.settings.paletteMode !== 'faithful') {
          r = 18;
          g = 18;
          b = 22;
        }
      }
      const [jr, jg, jb] = applyColorJitter(
        r,
        g,
        b,
        p.effectiveColorJitter,
        this.rng
      );
      const scaleFactor =
        cfg.mode === 'screentone'
          ? Math.min(1, (1 - targetLum) * 1.12)
          : 1 - targetLum * 0.65;
      const dotR = Math.max(
        cfg.mode === 'screentone' ? 0.45 : 0.65,
        p.effectiveMinR + (p.effectiveMaxR - p.effectiveMinR) * scaleFactor
      );
      const tool = getTool(cfg.toolId);
      tool.paintStroke(
        this.surface,
        {
          points: [{ x: sx, y: sy, pressure: 0.9, angle: 0 }],
          radius: dotR,
          color: [jr, jg, jb],
          opacity: cfg.opacity,
          smudge: cfg.smudge,
          toothStrength: cfg.toothStrength,
          isDot: true,
          edgeProtection: p.effectiveEdgeProtection,
        },
        this.rng
      );
      return {
        painted: true,
        record: isSmudgeStroke
          ? null
          : {
              passIndex: p.passIndex,
              toolId: cfg.toolId,
              points: [[Number(sx.toFixed(1)), Number(sy.toFixed(1))]],
              radius: Number(dotR.toFixed(2)),
              color: rgbToHex(jr, jg, jb),
              opacity: cfg.opacity,
              isDot: true,
            },
      };
    }

    const points = this.traceStrokePath(sx, sy, radius, p, candTier);
    if (points.length < 2 && cfg.mode !== 'detail') {
      return { painted: false, record: null };
    }

    // For high-realism detail strokes, use the traced segment's mean target RGB
    // to suppress single-pixel sensor/JPEG chromatic ripple
    if (
      this.settings.realism >= 8 &&
      cfg.mode === 'detail' &&
      points.length >= 2
    ) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let pi = 0; pi < points.length; pi++) {
        const px = Math.max(0, Math.min(w - 1, Math.round(points[pi].x)));
        const py = Math.max(0, Math.min(h - 1, Math.round(points[pi].y)));
        const po = (py * w + px) * 4;
        sumR += this.maps.targetRgba[po];
        sumG += this.maps.targetRgba[po + 1];
        sumB += this.maps.targetRgba[po + 2];
      }
      const invLen = 1 / points.length;
      r = Math.round(sumR * invLen);
      g = Math.round(sumG * invLen);
      b = Math.round(sumB * invLen);
    }

    const [jr, jg, jb] = applyColorJitter(
      r,
      g,
      b,
      p.effectiveColorJitter,
      this.rng
    );

    // Greedy error-reducing acceptance for photorealistic detail passes
    if (cfg.mode === 'detail' && this.settings.realism >= 7) {
      const [pL, pA, pB] = rgbToLab(jr, jg, jb);
      let gain2 = 0;
      const checkIndices =
        points.length >= 3
          ? [0, Math.floor(points.length / 2), points.length - 1]
          : [0];
      for (const ci of checkIndices) {
        const pt = points[ci];
        const px = Math.max(0, Math.min(w - 1, pt.x | 0));
        const py = Math.max(0, Math.min(h - 1, pt.y | 0));
        const pidx = py * w + px;
        const before2 = deltaE2(
          this.surface.labL[pidx],
          this.surface.labA[pidx],
          this.surface.labB[pidx],
          this.maps.labL[pidx],
          this.maps.labA[pidx],
          this.maps.labB[pidx]
        );
        const a = Math.min(0.9, cfg.opacity);
        const bL = this.surface.labL[pidx] * (1 - a) + pL * a;
        const bA = this.surface.labA[pidx] * (1 - a) + pA * a;
        const bB = this.surface.labB[pidx] * (1 - a) + pB * a;
        const after2 = deltaE2(
          bL,
          bA,
          bB,
          this.maps.labL[pidx],
          this.maps.labA[pidx],
          this.maps.labB[pidx]
        );
        gain2 += before2 - after2;
      }
      const minGain2 = p.effectiveEdgeProtection >= 0.4 ? 0.45 : 1.2;
      if (gain2 <= minGain2) {
        return { painted: false, record: null };
      }
    }

    const tool = getTool(cfg.toolId);
    tool.paintStroke(
      this.surface,
      {
        points,
        radius,
        color: [jr, jg, jb],
        opacity: cfg.opacity,
        smudge: cfg.smudge,
        toothStrength: cfg.toothStrength,
        chiselAngle: cfg.chiselAngle,
        edgeProtection: p.effectiveEdgeProtection,
      },
      this.rng
    );

    if (isSmudgeStroke) {
      return { painted: true, record: null };
    }

    const svgPts: Array<[number, number]> = [];
    for (let i = 0; i < points.length; i++) {
      if (i === 0 || i === points.length - 1 || i % 2 === 0) {
        svgPts.push([Number(points[i].x.toFixed(1)), Number(points[i].y.toFixed(1))]);
      }
    }

    return {
      painted: true,
      record: {
        passIndex: p.passIndex,
        toolId: cfg.toolId,
        points: svgPts,
        radius: Number(radius.toFixed(2)),
        color: rgbToHex(jr, jg, jb),
        opacity: cfg.opacity,
      },
    };
  }

  private sampleDarkestNeighbor(x: number, y: number): [number, number, number] {
    const w = this.maps.width;
    const h = this.maps.height;
    let bestLum = 2;
    let bestIdx = y * w + x;
    const x0 = Math.max(0, x - 1);
    const x1 = Math.min(w - 1, x + 1);
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const idx = py * w + px;
        if (this.maps.luminance[idx] < bestLum) {
          bestLum = this.maps.luminance[idx];
          bestIdx = idx;
        }
      }
    }
    const o = bestIdx * 4;
    return [
      this.maps.targetRgba[o],
      this.maps.targetRgba[o + 1],
      this.maps.targetRgba[o + 2],
    ];
  }

  private traceStrokePath(
    sx: number,
    sy: number,
    radius: number,
    p: PreparedPass,
    hatchTier = 0
  ): StrokePoint[] {
    const w = this.maps.width;
    const h = this.maps.height;
    const cfg = p.config;
    const six = Math.max(0, Math.min(w - 1, sx | 0));
    const siy = Math.max(0, Math.min(h - 1, sy | 0));
    const seedIdx = siy * w + six;
    const seedL = this.maps.labL[seedIdx];
    const seedA = this.maps.labA[seedIdx];
    const seedB = this.maps.labB[seedIdx];

    const stepLen =
      cfg.mode === 'detail' && radius < 1.8
        ? Math.max(0.55, radius * 0.72)
        : Math.max(1.2, radius * 0.85);
    const maxHalfSteps = Math.max(
      1,
      Math.round(
        (cfg.mode === 'detail' ? (radius < 1.8 ? 3.0 : 2.5) : cfg.mode === 'hatch' ? 4.5 : 5.5) *
          cfg.lengthScale
      )
    );

    let initAngle = this.maps.angleMap[seedIdx];
    if (cfg.mode === 'hatch') {
      if (hatchTier === 1) initAngle += Math.PI * 0.31;
      else if (hatchTier === 2) initAngle -= Math.PI * 0.31;
    }
    initAngle += (this.rng.next() - 0.5) * p.effectiveAngleJitter;

    const forward: StrokePoint[] = [];
    const backward: StrokePoint[] = [];

    const traceDir = (dirSign: 1 | -1, out: StrokePoint[]) => {
      let cx = sx;
      let cy = sy;
      let prevAngle = dirSign === 1 ? initAngle : initAngle + Math.PI;

      for (let step = 0; step < maxHalfSteps; step++) {
        const ix = Math.max(0, Math.min(w - 1, Math.round(cx)));
        const iy = Math.max(0, Math.min(h - 1, Math.round(cy)));
        const idx = iy * w + ix;

        let targetAngle = this.maps.angleMap[idx];
        if (cfg.mode === 'hatch') {
          if (hatchTier === 1) targetAngle += Math.PI * 0.31;
          else if (hatchTier === 2) targetAngle -= Math.PI * 0.31;
        }

        let diff = targetAngle - prevAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > Math.PI * 0.5) {
          targetAngle += Math.PI;
          diff = targetAngle - prevAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
        }

        const blend = Math.min(1, 0.35 + cfg.curvature * 0.55);
        const nextAngle =
          prevAngle +
          diff * blend +
          (this.rng.next() - 0.5) * p.effectiveAngleJitter * 0.25;

        const nx = cx + Math.cos(nextAngle) * stepLen;
        const ny = cy + Math.sin(nextAngle) * stepLen;

        if (nx < 0 || nx > w - 1 || ny < 0 || ny > h - 1) break;

        const nix = Math.max(0, Math.min(w - 1, Math.round(nx)));
        const niy = Math.max(0, Math.min(h - 1, Math.round(ny)));
        const nIdx = niy * w + nix;

        if (cfg.mode !== 'fill' && cfg.mode !== 'smudge') {
          const colorDiff2 = deltaE2(
            seedL,
            seedA,
            seedB,
            this.maps.labL[nIdx],
            this.maps.labA[nIdx],
            this.maps.labB[nIdx]
          );
          if (colorDiff2 > p.effectiveColorStop2) break;
        }

        if (cfg.mode === 'contour' && this.maps.edgeMap[nIdx] < 0.14) {
          break;
        }

        const pressure = Math.max(0.4, 1 - (step / Math.max(1, maxHalfSteps)) * 0.35);
        out.push({ x: nx, y: ny, pressure, angle: nextAngle });
        cx = nx;
        cy = ny;
        prevAngle = nextAngle;
      }
    };

    traceDir(-1, backward);
    traceDir(1, forward);

    const full: StrokePoint[] = [];
    for (let i = backward.length - 1; i >= 0; i--) {
      const pt = backward[i];
      full.push({
        x: pt.x,
        y: pt.y,
        pressure: pt.pressure,
        angle: pt.angle + Math.PI,
      });
    }
    full.push({ x: sx, y: sy, pressure: 0.95, angle: initAngle });
    for (let i = 0; i < forward.length; i++) {
      full.push(forward[i]);
    }
    return full;
  }
}
