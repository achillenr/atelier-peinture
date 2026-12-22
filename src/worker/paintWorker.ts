/// <reference lib="webworker" />

import {
  buildStructuralAnalysis,
  composeGuidanceMaps,
  type StructuralAnalysis,
} from '../core/analysis/guidanceMaps';
import { exportStrokesToSvg } from '../core/export/svgExporter';
import { rgbToHex } from '../core/color/color';
import { SeededRng } from '../core/math/rng';
import { StrokePlanner, type PlannerBatchResult } from '../core/planner/strokePlanner';
import { PaintSurface } from '../core/substrate/paintSurface';
import { generatePaperHeightMap } from '../core/substrate/paper';
import { getTool } from '../core/tools';
import type {
  GuidanceMaps,
  MasterSettings,
  PlaybackSpeed,
  StrokeRecord,
  StyleRecipe,
} from '../core/types';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface CachedStructural {
  key: string;
  sourceRgba: Uint8ClampedArray;
  structural: StructuralAnalysis;
}

interface CachedGuidance {
  key: string;
  maps: GuidanceMaps;
}

interface CachedPaper {
  key: string;
  heightMap: Float32Array;
}

let cachedStructural: CachedStructural | null = null;
let cachedGuidance: CachedGuidance | null = null;
let cachedPaper: CachedPaper | null = null;

let currentRunId = 0;
let isPaused = false;
let currentSpeed: PlaybackSpeed = 'normal';
let timerId: ReturnType<typeof setTimeout> | null = null;
let stopAfterPassIndex: number | null = null;

let activePlanner: StrokePlanner | null = null;
let activeSurface: PaintSurface | null = null;
let activeRecipe: StyleRecipe | null = null;
let activeSettings: MasterSettings | null = null;
let activeRecords: StrokeRecord[] = [];
let frameCounter = 0;

function postMsg(msg: WorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, transfer);
  } else {
    self.postMessage(msg);
  }
}

function clearTimer(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function sendFrame(runId: number, isFinal: boolean): void {
  if (!activeSurface) return;
  // IMPORTANT: slice() copies pixel buffer so worker's own Uint8ClampedArray is NEVER detached!
  const copy = activeSurface.rgba.slice();
  postMsg(
    {
      type: 'FRAME',
      runId,
      width: activeSurface.width,
      height: activeSurface.height,
      rgbaBuffer: copy.buffer,
      isFinal,
    },
    [copy.buffer]
  );
}

function collectRecords(res: PlannerBatchResult): void {
  if (res.newRecords.length === 0) return;
  for (let i = 0; i < res.newRecords.length; i++) {
    activeRecords.push(res.newRecords[i]);
  }
}

function getBatchParams(speed: PlaybackSpeed): {
  batchSize: number;
  delayMs: number;
  maxTimeMs: number;
  frameEveryN: number;
} {
  switch (speed) {
    case 'slow':
      return { batchSize: 10, delayMs: 26, maxTimeMs: 18, frameEveryN: 1 };
    case 'normal':
      return { batchSize: 55, delayMs: 16, maxTimeMs: 22, frameEveryN: 1 };
    case 'fast':
      return { batchSize: 320, delayMs: 6, maxTimeMs: 32, frameEveryN: 1 };
    case 'turbo':
      return { batchSize: 1600, delayMs: 0, maxTimeMs: 42, frameEveryN: 2 };
  }
}

function scheduleNextTick(runId: number, delayMs: number): void {
  clearTimer();
  timerId = setTimeout(() => runTick(runId), delayMs);
}

function runTick(runId: number): void {
  if (runId !== currentRunId || isPaused || !activePlanner || !activeSurface) {
    return;
  }

  const effectiveSpeed: PlaybackSpeed =
    stopAfterPassIndex !== null && (currentSpeed === 'slow' || currentSpeed === 'normal')
      ? 'fast'
      : currentSpeed;
  const { batchSize, delayMs, maxTimeMs, frameEveryN } = getBatchParams(effectiveSpeed);

  const t0 = performance.now();
  let latestResult = activePlanner.stepBatch(Math.min(batchSize, 120), 6000);
  collectRecords(latestResult);

  const hitPassBoundary = () =>
    stopAfterPassIndex !== null &&
    activePlanner !== null &&
    activePlanner.getActivePassIndex() > stopAfterPassIndex;

  // For fast/turbo (or step-pass), run multiple sub-steps up to maxTimeMs budget
  while (
    !latestResult.done &&
    !hitPassBoundary() &&
    (effectiveSpeed === 'fast' || effectiveSpeed === 'turbo') &&
    performance.now() - t0 < maxTimeMs
  ) {
    const nextRes = activePlanner.stepBatch(Math.min(batchSize, 240), 6000);
    collectRecords(nextRes);
    latestResult = nextRes;
  }

  const pausedByPassStep = !latestResult.done && hitPassBoundary();
  frameCounter++;
  if (latestResult.done || pausedByPassStep || frameCounter % frameEveryN === 0) {
    sendFrame(runId, latestResult.done);
  }

  postMsg({
    type: 'PROGRESS',
    runId,
    progress: latestResult.progress,
  });

  if (latestResult.done) {
    stopAfterPassIndex = null;
    postMsg({
      type: 'DONE',
      runId,
      progress: latestResult.progress,
    });
    return;
  }

  if (pausedByPassStep) {
    stopAfterPassIndex = null;
    isPaused = true;
    clearTimer();
    postMsg({
      type: 'PAUSED',
      runId,
      progress: latestResult.progress,
    });
    return;
  }

  scheduleNextTick(runId, delayMs);
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;

  try {
    switch (msg.type) {
      case 'START': {
        clearTimer();
        currentRunId = msg.runId;
        isPaused = false;
        stopAfterPassIndex = null;
        currentSpeed = msg.speed;
        activeRecipe = msg.recipe;
        activeSettings = msg.settings;
        activeRecords = [];
        frameCounter = 0;

        const structuralKey = `${msg.imageId}:${msg.width}x${msg.height}:${msg.settings.sourceMode}`;
        const guidanceKey = `${structuralKey}:${msg.settings.paletteMode}`;

        let maps: GuidanceMaps;
        if (cachedGuidance && cachedGuidance.key === guidanceKey) {
          maps = cachedGuidance.maps;
        } else {
          let structural: StructuralAnalysis;
          let sourceRgba: Uint8ClampedArray;

          if (cachedStructural && cachedStructural.key === structuralKey) {
            structural = cachedStructural.structural;
            sourceRgba = cachedStructural.sourceRgba;
          } else {
            postMsg({ type: 'ANALYZING', runId: msg.runId });
            sourceRgba = new Uint8ClampedArray(msg.rgbaBuffer);
            structural = buildStructuralAnalysis(
              sourceRgba,
              msg.width,
              msg.height,
              msg.settings.sourceMode
            );
            cachedStructural = { key: structuralKey, sourceRgba, structural };
          }

          maps = composeGuidanceMaps(
            structural,
            sourceRgba,
            msg.settings.paletteMode
          );
          cachedGuidance = { key: guidanceKey, maps };
        }

        if (msg.runId !== currentRunId) return;

        postMsg({
          type: 'ANALYSIS_READY',
          runId: msg.runId,
          classification: maps.classification,
          effectiveKind: maps.effectiveKind,
        });

        const paperKey = `${msg.width}x${msg.height}:${msg.settings.substrate}:${msg.settings.seed}`;
        let paperHeight: Float32Array;
        if (cachedPaper && cachedPaper.key === paperKey) {
          paperHeight = cachedPaper.heightMap;
        } else {
          paperHeight = generatePaperHeightMap(
            msg.width,
            msg.height,
            msg.settings.substrate,
            msg.settings.seed
          );
          cachedPaper = { key: paperKey, heightMap: paperHeight };
        }

        if (
          activeSurface &&
          activeSurface.width === msg.width &&
          activeSurface.height === msg.height
        ) {
          activeSurface.reconfigure(
            msg.settings.substrate,
            msg.settings.paperColor,
            msg.settings.grainIntensity,
            msg.settings.seed,
            paperHeight
          );
        } else {
          activeSurface = new PaintSurface(
            msg.width,
            msg.height,
            msg.settings.substrate,
            msg.settings.paperColor,
            msg.settings.grainIntensity,
            msg.settings.seed,
            paperHeight
          );
        }

        const focusMask = msg.focusMaskBuffer
          ? new Float32Array(msg.focusMaskBuffer)
          : undefined;

        activePlanner = new StrokePlanner(
          maps,
          activeSurface,
          msg.recipe,
          msg.settings,
          focusMask
        );

        sendFrame(msg.runId, false);
        scheduleNextTick(msg.runId, 0);
        break;
      }

      case 'APPLY_MANUAL_STROKE': {
        if (msg.runId === currentRunId && activeSurface && msg.points.length > 0) {
          const tool = getTool(msg.toolId);
          tool.paintStroke(
            activeSurface,
            {
              points: msg.points,
              radius: msg.radius,
              color: msg.color,
              opacity: msg.opacity,
              smudge: msg.toolId === 'pastel' || msg.toolId === 'charcoal' ? 0.25 : 0.08,
              toothStrength: 0.35,
            },
            new SeededRng((Date.now() & 0x7fffffff) || 1)
          );
          activeRecords.push({
            passIndex: 0,
            toolId: msg.toolId,
            points: msg.points.map((pt) => [
              Number(pt.x.toFixed(1)),
              Number(pt.y.toFixed(1)),
            ]),
            radius: Number(msg.radius.toFixed(2)),
            color: rgbToHex(msg.color[0], msg.color[1], msg.color[2]),
            opacity: msg.opacity,
          });
          sendFrame(msg.runId, false);
        }
        break;
      }

      case 'PAUSE': {
        if (msg.runId === currentRunId) {
          isPaused = true;
          stopAfterPassIndex = null;
          clearTimer();
        }
        break;
      }

      case 'RESUME': {
        if (msg.runId === currentRunId && isPaused) {
          isPaused = false;
          stopAfterPassIndex = null;
          scheduleNextTick(msg.runId, 0);
        }
        break;
      }

      case 'STEP_PASS': {
        if (msg.runId === currentRunId && activePlanner) {
          stopAfterPassIndex = activePlanner.getActivePassIndex();
          isPaused = false;
          scheduleNextTick(msg.runId, 0);
        }
        break;
      }

      case 'SET_SPEED': {
        currentSpeed = msg.speed;
        break;
      }

      case 'CANCEL': {
        if (msg.runId === undefined || msg.runId === currentRunId) {
          currentRunId++;
          isPaused = false;
          stopAfterPassIndex = null;
          clearTimer();
          activePlanner = null;
        }
        break;
      }

      case 'REQUEST_SVG': {
        if (!activeSurface || !activeRecipe || !activeSettings) {
          postMsg({
            type: 'ERROR',
            runId: msg.runId,
            message: 'Aucune toile active à exporter en SVG.',
          });
          return;
        }
        const svg = exportStrokesToSvg(
          activeSurface.width,
          activeSurface.height,
          activeSettings.paperColor,
          activeRecipe.passes,
          activeRecords
        );
        postMsg({
          type: 'SVG_READY',
          runId: msg.runId,
          svg,
        });
        break;
      }
    }
  } catch (err) {
    postMsg({
      type: 'ERROR',
      runId: currentRunId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
