import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { rgbToHex } from '../core/color/color';
import {
  cloneStyleRecipe,
  getMangaPasses,
  getPhotorealisticPasses,
  getPresetById,
} from '../core/presets/presets';
import { validateImportedRecipe } from '../core/presets/recipeValidator';
import {
  generateDemoIllustration,
  generateDemoPhoto,
} from '../core/samples/demoImages';
import type {
  CropAspectPreset,
  DetectedSourceKind,
  MangaFinish,
  MasterSettings,
  PhotorealFinish,
  PlaybackSpeed,
  RenderProgress,
  SourceAdjustments,
  SourceClassification,
  SourceMode,
  StrokePoint,
  StyleRecipe,
  ToolId,
} from '../core/types';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import { CanvasViewport } from './components/CanvasViewport';
import { LeftPanel } from './components/LeftPanel';
import { RightInspector } from './components/RightInspector';
import { TopBar } from './components/TopBar';
import { TimelapseStore } from './export/timelapseRecorder';
import { decodeImageToCanvas, isSupportedImageFile } from './utils/imageLoader';

interface LoadedSource {
  id: string;
  name: string;
  demoKind: 'demo-photo' | 'demo-illustration' | null;
  fullCanvas: HTMLCanvasElement | null;
  naturalWidth: number;
  naturalHeight: number;
  hasAlpha: boolean;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

function computeWorkDimensions(
  naturalW: number,
  naturalH: number,
  maxLongEdge: number
): { width: number; height: number } {
  const scale = Math.min(1, maxLongEdge / Math.max(1, naturalW, naturalH));
  return {
    width: Math.max(64, Math.round(naturalW * scale)),
    height: Math.max(64, Math.round(naturalH * scale)),
  };
}

export interface SavedCustomStyle {
  id: string;
  name: string;
  savedAt: number;
  recipe: StyleRecipe;
  settings: Pick<
    MasterSettings,
    | 'realism'
    | 'detail'
    | 'expressiveness'
    | 'grainIntensity'
    | 'substrate'
    | 'paperColor'
    | 'paletteMode'
    | 'maxTotalStrokes'
  >;
}

const STORAGE_STYLES_KEY = 'atelier_pictural_saved_styles_v1';

const DEFAULT_ADJUSTMENTS: SourceAdjustments = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  cropPreset: 'original',
};

function computeCropRect(
  srcW: number,
  srcH: number,
  preset: CropAspectPreset
): { sx: number; sy: number; sw: number; sh: number } {
  if (preset === 'original') return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  const targetRatio =
    preset === '1:1'
      ? 1
      : preset === '4:3'
        ? 4 / 3
        : preset === '3:4'
          ? 3 / 4
          : 16 / 9;
  const curRatio = srcW / Math.max(1, srcH);
  if (curRatio > targetRatio) {
    const sw = Math.max(16, Math.round(srcH * targetRatio));
    return { sx: Math.floor((srcW - sw) / 2), sy: 0, sw, sh: srcH };
  }
  const sh = Math.max(16, Math.round(srcW / targetRatio));
  return { sx: 0, sy: Math.floor((srcH - sh) / 2), sw: srcW, sh };
}

function applyPixelAdjustments(
  rgba: Uint8ClampedArray,
  adj: SourceAdjustments
): void {
  if (
    adj.brightness === 0 &&
    Math.abs(adj.contrast - 1) < 0.01 &&
    Math.abs(adj.saturation - 1) < 0.01
  ) {
    return;
  }
  const bOff = adj.brightness * 1.4;
  const c = adj.contrast;
  const sat = adj.saturation;
  for (let i = 0; i < rgba.length; i += 4) {
    let r = (rgba[i] - 128) * c + 128 + bOff;
    let g = (rgba[i + 1] - 128) * c + 128 + bOff;
    let b = (rgba[i + 2] - 128) * c + 128 + bOff;
    if (Math.abs(sat - 1) >= 0.01) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = lum + (r - lum) * sat;
      g = lum + (g - lum) * sat;
      b = lum + (b - lum) * sat;
    }
    rgba[i] = r < 0 ? 0 : r > 255 ? 255 : r | 0;
    rgba[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g | 0;
    rgba[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  }
}

function extractWorkingRgba(
  source: LoadedSource,
  workResolution: number,
  paperColor: [number, number, number],
  adjustments: SourceAdjustments = DEFAULT_ADJUSTMENTS,
  useNativeResolution = false
): { width: number; height: number; rgba: Uint8ClampedArray } {
  if (source.demoKind === 'demo-photo' || source.demoKind === 'demo-illustration') {
    const baseW = workResolution;
    const baseH = Math.round(workResolution * 0.75);
    const demo =
      source.demoKind === 'demo-photo'
        ? generateDemoPhoto(baseW, baseH)
        : generateDemoIllustration(baseW, baseH);
    const { sx, sy, sw, sh } = computeCropRect(
      demo.width,
      demo.height,
      adjustments.cropPreset
    );
    let outRgba: Uint8ClampedArray;
    if (sx === 0 && sy === 0 && sw === demo.width && sh === demo.height) {
      outRgba = demo.rgba;
    } else {
      outRgba = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y++) {
        const srcRow = ((sy + y) * demo.width + sx) * 4;
        const dstRow = y * sw * 4;
        outRgba.set(demo.rgba.subarray(srcRow, srcRow + sw * 4), dstRow);
      }
    }
    applyPixelAdjustments(outRgba, adjustments);
    return { width: sw, height: sh, rgba: outRgba };
  }

  const srcW = source.fullCanvas ? source.fullCanvas.width : source.naturalWidth;
  const srcH = source.fullCanvas ? source.fullCanvas.height : source.naturalHeight;
  const crop = computeCropRect(srcW, srcH, adjustments.cropPreset);
  const targetLongEdge =
    useNativeResolution && source.fullCanvas
      ? Math.min(3200, Math.max(crop.sw, crop.sh))
      : workResolution;
  const { width, height } = computeWorkDimensions(
    crop.sw,
    crop.sh,
    targetLongEdge
  );
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const ctx = off.getContext('2d');
  if (ctx && source.fullCanvas) {
    // Composite transparent PNGs cleanly onto the chosen paper tone rather than black [0,0,0,0]
    ctx.fillStyle = `rgb(${paperColor[0]}, ${paperColor[1]}, ${paperColor[2]})`;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      source.fullCanvas,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      0,
      0,
      width,
      height
    );
    const imgData = ctx.getImageData(0, 0, width, height);
    applyPixelAdjustments(imgData.data, adjustments);
    return { width, height, rgba: imgData.data };
  }
  return { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
}

export const App: React.FC = () => {
  const initialPreset = cloneStyleRecipe(getPresetById('oil-impressionist'));

  const [recipe, setRecipe] = useState<StyleRecipe>(initialPreset);
  const [photorealFinish, setPhotorealFinish] = useState<PhotorealFinish>('hyperreal');
  const [mangaFinish, setMangaFinish] = useState<MangaFinish>('bw');
  const [sourceAdjustments, setSourceAdjustments] =
    useState<SourceAdjustments>(DEFAULT_ADJUSTMENTS);
  const [soloPassId, setSoloPassId] = useState<string | null>(null);
  const [savedStyles, setSavedStyles] = useState<SavedCustomStyle[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_STYLES_KEY);
      return raw ? (JSON.parse(raw) as SavedCustomStyle[]) : [];
    } catch {
      return [];
    }
  });
  const [compareSnapshotA, setCompareSnapshotA] = useState<{
    dataUrl: string;
    label: string;
    width: number;
    height: number;
  } | null>(null);
  const [focusMaskCount, setFocusMaskCount] = useState(0);
  const [isExportingHd, setIsExportingHd] = useState(false);
  const [settings, setSettings] = useState<MasterSettings>({
    realism: initialPreset.defaultRealism,
    detail: initialPreset.defaultDetail,
    expressiveness: initialPreset.defaultExpressiveness,
    grainIntensity: initialPreset.grainIntensity,
    substrate: initialPreset.substrate,
    paperColor: [...initialPreset.paperColor],
    paletteMode: initialPreset.paletteMode,
    sourceMode: 'auto',
    workResolution: 960,
    maxTotalStrokes: 40000,
    seed: 2026,
  });

  const [source, setSource] = useState<LoadedSource>({
    id: 'demo-photo',
    name: 'Nature morte crépusculaire',
    demoKind: 'demo-photo',
    fullCanvas: null,
    naturalWidth: 960,
    naturalHeight: 720,
    hasAlpha: false,
  });

  const [canvasDims, setCanvasDims] = useState({ width: 960, height: 720 });
  const [origVersion, setOrigVersion] = useState(0);
  const [resetViewSignal, setResetViewSignal] = useState(0);

  const [classification, setClassification] = useState<SourceClassification | null>(
    null
  );
  const [effectiveKind, setEffectiveKind] = useState<DetectedSourceKind>('photo');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>('normal');
  const [progress, setProgress] = useState<RenderProgress | null>(null);
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [externalPeekOriginal, setExternalPeekOriginal] = useState(false);
  const [hasPaintedFrame, setHasPaintedFrame] = useState(false);
  const [timelapseReady, setTimelapseReady] = useState(false);
  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origPixelsRef = useRef<{
    width: number;
    height: number;
    rgba: Uint8ClampedArray;
  } | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const runIdRef = useRef(0);
  const timelapseRef = useRef(new TimelapseStore());
  const lastTimelapseCaptureRef = useRef({ time: 0, pct: -10 });
  const speedRef = useRef<PlaybackSpeed>('normal');
  const focusMaskRef = useRef<{
    width: number;
    height: number;
    data: Float32Array;
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep latest state ref so async callbacks (img.onload, keyboard handlers) never read stale closures
  const latestStateRef = useRef({
    source,
    recipe,
    settings,
    isRunning,
    isPaused,
    isDone,
  });
  latestStateRef.current = {
    source,
    recipe,
    settings,
    isRunning,
    isPaused,
    isDone,
  };

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3000);
  }, []);

  // Draw Original reference canvas AFTER React commits new canvas dimensions (eliminates race condition)
  useLayoutEffect(() => {
    const orig = origCanvasRef.current;
    const pixels = origPixelsRef.current;
    if (!orig || !pixels) return;
    if (orig.width !== pixels.width || orig.height !== pixels.height) {
      orig.width = pixels.width;
      orig.height = pixels.height;
    }
    const octx = orig.getContext('2d');
    if (octx) {
      const copy = new Uint8ClampedArray(pixels.rgba);
      octx.putImageData(new ImageData(copy, pixels.width, pixels.height), 0, 0);
    }
  }, [canvasDims.width, canvasDims.height, origVersion]);

  const initWorker = useCallback(() => {
    const worker = new Worker(
      new URL('../worker/paintWorker.ts', import.meta.url),
      { type: 'module' }
    );
    workerRef.current = worker;

    worker.onerror = (ev) => {
      setIsAnalyzing(false);
      setIsRunning(false);
      setIsPaused(false);
      showToast(`Erreur du moteur de rendu : ${ev.message || 'crash du worker'}`);
      worker.terminate();
      if (workerRef.current === worker) {
        workerRef.current = null;
      }
    };

    worker.onmessageerror = () => {
      setIsAnalyzing(false);
      setIsRunning(false);
      setIsPaused(false);
      showToast('Erreur de communication avec le moteur de rendu.');
    };

    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;

      if (msg.type === 'SVG_READY') {
        if (msg.runId !== runIdRef.current) return;
        const blob = new Blob([msg.svg], { type: 'image/svg+xml;charset=utf-8' });
        downloadBlob(blob, 'atelier-pictural-trajectoires.svg');
        showToast('Export SVG téléchargé');
        return;
      }

      if (msg.runId !== runIdRef.current) return;

      switch (msg.type) {
        case 'ANALYZING': {
          setIsAnalyzing(true);
          break;
        }
        case 'ANALYSIS_READY': {
          setIsAnalyzing(false);
          setClassification(msg.classification);
          setEffectiveKind(msg.effectiveKind);
          break;
        }
        case 'FRAME': {
          const canvas = paintCanvasRef.current;
          if (canvas) {
            if (canvas.width !== msg.width || canvas.height !== msg.height) {
              canvas.width = msg.width;
              canvas.height = msg.height;
            }
            const ctx = canvas.getContext('2d');
            if (ctx) {
              const arr = new Uint8ClampedArray(msg.rgbaBuffer);
              const imgData = new ImageData(arr, msg.width, msg.height);
              ctx.putImageData(imgData, 0, 0);
              setHasPaintedFrame(true);

              const now = performance.now();
              const curPct = latestStateRef.current.isDone
                ? 100
                : Number(canvas.dataset.progressPct ?? 0);
              const pctDelta = Math.abs(curPct - lastTimelapseCaptureRef.current.pct);
              if (
                msg.isFinal ||
                timelapseRef.current.frameCount === 0 ||
                pctDelta >= 1.5 ||
                now - lastTimelapseCaptureRef.current.time > 120
              ) {
                timelapseRef.current.capture(canvas, msg.isFinal);
                lastTimelapseCaptureRef.current = { time: now, pct: curPct };
                if (timelapseRef.current.frameCount >= 2) {
                  setTimelapseReady(true);
                }
              }
            }
          }
          break;
        }
        case 'PROGRESS': {
          setProgress(msg.progress);
          if (paintCanvasRef.current) {
            paintCanvasRef.current.dataset.progressPct = String(
              msg.progress.progressPct
            );
          }
          break;
        }
        case 'PAUSED': {
          setProgress(msg.progress);
          setIsRunning(true);
          setIsPaused(true);
          break;
        }
        case 'DONE': {
          setProgress(msg.progress);
          setIsAnalyzing(false);
          setIsRunning(false);
          setIsPaused(false);
          setIsDone(true);
          break;
        }
        case 'ERROR': {
          setIsAnalyzing(false);
          setIsRunning(false);
          setIsPaused(false);
          showToast(`Erreur : ${msg.message}`);
          break;
        }
      }
    };

    return worker;
  }, [showToast]);

  // Initialize Web Worker
  useEffect(() => {
    const worker = initWorker();
    return () => {
      worker.terminate();
      if (workerRef.current === worker) {
        workerRef.current = null;
      }
    };
  }, [initWorker]);

  const startPainting = useCallback(
    (
      activeSrc: LoadedSource,
      activeRec: StyleRecipe,
      activeSet: MasterSettings,
      adjOverride?: SourceAdjustments,
      soloOverride?: string | null
    ) => {
      const activeAdj = adjOverride ?? sourceAdjustments;
      const activeSolo = soloOverride !== undefined ? soloOverride : soloPassId;
      const effectiveRec: StyleRecipe = activeSolo
        ? {
            ...activeRec,
            passes: activeRec.passes.map((p) => ({
              ...p,
              enabled: p.id === activeSolo,
            })),
          }
        : activeRec;

      if (effectiveRec.passes.every((p) => !p.enabled)) {
        setIsAnalyzing(false);
        setIsRunning(false);
        setIsPaused(false);
        showToast('Activez au moins une couche dans la recette multi-outils.');
        return;
      }

      const worker = workerRef.current ?? initWorker();

      try {
        const nextRunId = ++runIdRef.current;
        const { width, height, rgba } = extractWorkingRgba(
          activeSrc,
          activeSet.workResolution,
          activeSet.paperColor,
          activeAdj,
          Boolean(activeSet.useNativeResolution)
        );

        origPixelsRef.current = {
          width,
          height,
          rgba: new Uint8ClampedArray(rgba),
        };
        setOrigVersion((v) => v + 1);
        setCanvasDims({ width, height });
        setHasPaintedFrame(false);
        setIsAnalyzing(false);
        setIsRunning(true);
        setIsPaused(false);
        setIsDone(false);
        setProgress(null);
        setTimelapseReady(false);
        timelapseRef.current.clear();
        lastTimelapseCaptureRef.current = { time: 0, pct: -10 };
        if (paintCanvasRef.current) {
          paintCanvasRef.current.dataset.progressPct = '0';
        }

        const adjKey = `${activeAdj.cropPreset}:${activeAdj.brightness}:${activeAdj.contrast.toFixed(2)}:${activeAdj.saturation.toFixed(2)}`;
        const effectiveImageId = activeSrc.hasAlpha
          ? `${activeSrc.id}:${adjKey}:${rgbToHex(
              activeSet.paperColor[0],
              activeSet.paperColor[1],
              activeSet.paperColor[2]
            )}`
          : `${activeSrc.id}:${adjKey}`;

        const bufferCopy = rgba.slice().buffer;
        const transfer: Transferable[] = [bufferCopy];
        let focusMaskBuffer: ArrayBuffer | undefined;
        if (
          focusMaskRef.current &&
          focusMaskRef.current.width === width &&
          focusMaskRef.current.height === height
        ) {
          focusMaskBuffer = focusMaskRef.current.data.slice().buffer;
          transfer.push(focusMaskBuffer);
        }

        const req: WorkerRequest = {
          type: 'START',
          runId: nextRunId,
          imageId: effectiveImageId,
          width,
          height,
          rgbaBuffer: bufferCopy,
          focusMaskBuffer,
          recipe: effectiveRec,
          settings: activeSet,
          speed: speedRef.current,
        };
        worker.postMessage(req, transfer);
      } catch (err) {
        setIsAnalyzing(false);
        setIsRunning(false);
        setIsPaused(false);
        showToast(
          err instanceof Error
            ? `Erreur de démarrage : ${err.message}`
            : 'Erreur lors du démarrage de la peinture.'
        );
      }
    },
    [initWorker, showToast, sourceAdjustments, soloPassId]
  );

  // Trigger initial paint on mount (StrictMode-safe)
  const initialStartRef = useRef({ source, recipe, settings });
  useEffect(() => {
    const init = initialStartRef.current;
    startPainting(init.source, init.recipe, init.settings);
    return () => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      workerRef.current?.postMessage({ type: 'CANCEL' });
    };
  }, [startPainting]);

  const scheduleRestart = useCallback(
    (
      nextSrc: LoadedSource,
      nextRec: StyleRecipe,
      nextSet: MasterSettings,
      immediate = false
    ) => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      if (immediate) {
        startPainting(nextSrc, nextRec, nextSet);
      } else {
        restartTimerRef.current = setTimeout(() => {
          startPainting(nextSrc, nextRec, nextSet);
        }, 120);
      }
    },
    [startPainting]
  );

  const loadImageFile = useCallback(
    async (file: File) => {
      try {
        const decoded = await decodeImageToCanvas(file, 2400);
        const nextSrc: LoadedSource = {
          id: `file-${file.name}-${file.size}-${Date.now()}`,
          name: file.name || 'image-importee',
          demoKind: null,
          fullCanvas: decoded.canvas,
          naturalWidth: decoded.naturalWidth,
          naturalHeight: decoded.naturalHeight,
          hasAlpha: decoded.hasAlpha,
        };
        const latest = latestStateRef.current;
        setSource(nextSrc);
        setResetViewSignal((s) => s + 1);
        scheduleRestart(nextSrc, latest.recipe, latest.settings, true);
        showToast(`Image chargée : ${nextSrc.name}`);
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Impossible de décoder cette image.'
        );
      }
    },
    [scheduleRestart, showToast]
  );

  // Global drag-and-drop & Ctrl+V clipboard image paste across the entire window
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (isSupportedImageFile(file)) {
        void loadImageFile(file);
      } else {
        showToast(`Format non reconnu comme image : ${file.name}`);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        const imgFile = Array.from(files).find(isSupportedImageFile);
        if (imgFile) {
          void loadImageFile(imgFile);
          return;
        }
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        const blob = item.getAsFile();
        if (blob && isSupportedImageFile(blob)) {
          void loadImageFile(blob);
          break;
        }
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [loadImageFile, showToast]);

  const handleTogglePlayPause = useCallback(() => {
    const worker = workerRef.current;
    if (!worker) return;
    const latest = latestStateRef.current;

    if (latest.isDone || (!latest.isRunning && !latest.isPaused)) {
      startPainting(latest.source, latest.recipe, latest.settings);
      return;
    }

    if (latest.isPaused) {
      setIsPaused(false);
      worker.postMessage({ type: 'RESUME', runId: runIdRef.current });
    } else {
      setIsPaused(true);
      worker.postMessage({ type: 'PAUSE', runId: runIdRef.current });
    }
  }, [startPainting]);

  const handleStepPass = useCallback(() => {
    const worker = workerRef.current;
    if (!worker) return;
    const latest = latestStateRef.current;
    if (latest.isDone) return;
    setIsRunning(true);
    setIsPaused(false);
    worker.postMessage({ type: 'STEP_PASS', runId: runIdRef.current });
  }, []);

  // Studio keyboard shortcuts (Space, R, N, C, O, 0)
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlayPause();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        const latest = latestStateRef.current;
        startPainting(latest.source, latest.recipe, latest.settings);
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleStepPass();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setCompareEnabled((v) => !v);
      } else if (e.key === 'o' || e.key === 'O') {
        setExternalPeekOriginal(true);
      } else if (e.key === '0') {
        setResetViewSignal((s) => s + 1);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'o' || e.key === 'O') {
        setExternalPeekOriginal(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleTogglePlayPause, handleStepPass, startPainting]);

  const handleSelectPreset = (presetId: string) => {
    const chosen = cloneStyleRecipe(getPresetById(presetId));
    if (presetId === 'photorealistic') {
      chosen.passes = getPhotorealisticPasses(photorealFinish);
      chosen.grainIntensity = photorealFinish === 'painterly-fine' ? 0.14 : 0.06;
    } else if (presetId === 'manga') {
      chosen.passes = getMangaPasses(mangaFinish);
      chosen.paletteMode = mangaFinish === 'bw' ? 'charcoal' : 'faithful';
    }
    const nextSettings: MasterSettings = {
      ...settings,
      realism: chosen.defaultRealism,
      detail: chosen.defaultDetail,
      expressiveness: chosen.defaultExpressiveness,
      grainIntensity: chosen.grainIntensity,
      substrate: chosen.substrate,
      paperColor: [...chosen.paperColor],
      paletteMode: chosen.paletteMode,
      maxTotalStrokes: chosen.recommendedMaxStrokes ?? 40000,
    };
    setRecipe(chosen);
    setSettings(nextSettings);
    scheduleRestart(source, chosen, nextSettings, true);
  };

  const handleChangePhotorealFinish = (finish: PhotorealFinish) => {
    setPhotorealFinish(finish);
    if (recipe.id !== 'photorealistic') return;
    const grain = finish === 'painterly-fine' ? 0.14 : 0.06;
    const nextRecipe: StyleRecipe = {
      ...recipe,
      grainIntensity: grain,
      passes: getPhotorealisticPasses(finish),
    };
    const nextSettings: MasterSettings = {
      ...settings,
      grainIntensity: grain,
      maxTotalStrokes: Math.max(
        settings.maxTotalStrokes,
        nextRecipe.recommendedMaxStrokes ?? 85000
      ),
    };
    setRecipe(nextRecipe);
    setSettings(nextSettings);
    scheduleRestart(source, nextRecipe, nextSettings, true);
  };

  const handleChangeMangaFinish = (finish: MangaFinish) => {
    setMangaFinish(finish);
    if (recipe.id !== 'manga') return;
    const palette = finish === 'bw' ? 'charcoal' : 'faithful';
    const nextRecipe: StyleRecipe = {
      ...recipe,
      paletteMode: palette,
      passes: getMangaPasses(finish),
    };
    const nextSettings: MasterSettings = {
      ...settings,
      paletteMode: palette,
      maxTotalStrokes: Math.max(
        settings.maxTotalStrokes,
        nextRecipe.recommendedMaxStrokes ?? 55000
      ),
    };
    setRecipe(nextRecipe);
    setSettings(nextSettings);
    scheduleRestart(source, nextRecipe, nextSettings, true);
  };

  const handleUpdateSettings = (patch: Partial<MasterSettings>) => {
    const nextSettings = { ...settings, ...patch };
    setSettings(nextSettings);
    scheduleRestart(source, recipe, nextSettings, false);
  };

  const handleUpdateRecipe = (nextRecipe: StyleRecipe) => {
    setRecipe(nextRecipe);
    scheduleRestart(source, nextRecipe, settings, false);
  };

  const handleResetRecipe = () => {
    const base = cloneStyleRecipe(getPresetById(recipe.id));
    if (base.id === 'photorealistic') {
      base.passes = getPhotorealisticPasses(photorealFinish);
      base.grainIntensity = photorealFinish === 'painterly-fine' ? 0.14 : 0.06;
    } else if (base.id === 'manga') {
      base.passes = getMangaPasses(mangaFinish);
      base.paletteMode = mangaFinish === 'bw' ? 'charcoal' : 'faithful';
    }
    setRecipe(base);
    scheduleRestart(source, base, settings, true);
  };

  const handleSelectDemo = (demoId: 'demo-photo' | 'demo-illustration') => {
    const nextSrc: LoadedSource = {
      id: demoId,
      name:
        demoId === 'demo-photo'
          ? 'Nature morte crépusculaire'
          : 'Illustration Botanique',
      demoKind: demoId,
      fullCanvas: null,
      naturalWidth: settings.workResolution,
      naturalHeight: Math.round(settings.workResolution * 0.75),
      hasAlpha: false,
    };
    setSource(nextSrc);
    setResetViewSignal((s) => s + 1);
    scheduleRestart(nextSrc, recipe, settings, true);
  };

  const handleChangeSourceMode = (mode: SourceMode) => {
    const nextSettings = { ...settings, sourceMode: mode };
    setSettings(nextSettings);
    scheduleRestart(source, recipe, nextSettings, true);
  };

  const handleChangeSpeed = (nextSpeed: PlaybackSpeed) => {
    setSpeed(nextSpeed);
    speedRef.current = nextSpeed;
    workerRef.current?.postMessage({ type: 'SET_SPEED', speed: nextSpeed });
  };

  const handleExportPng = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) {
        downloadBlob(blob, `atelier-pictural-${recipe.id}.png`);
        showToast('Image PNG exportée');
      }
    }, 'image/png');
  };

  const handleExportJpeg = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob(
      (blob) => {
        if (blob) {
          downloadBlob(blob, `atelier-pictural-${recipe.id}.jpg`);
          showToast('Image JPEG exportée');
        }
      },
      'image/jpeg',
      0.92
    );
  };

  const handleExportSvg = () => {
    workerRef.current?.postMessage({
      type: 'REQUEST_SVG',
      runId: runIdRef.current,
    });
  };

  const handleExportVideo = async () => {
    setIsExportingVideo(true);
    showToast('Encodage de la vidéo timelapse en cours...');
    try {
      const blob = await timelapseRef.current.exportWebM(24);
      downloadBlob(blob, `atelier-pictural-${recipe.id}-timelapse.webm`);
      showToast('Timelapse WebM téléchargé');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur export vidéo');
    } finally {
      setIsExportingVideo(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      version: 1,
      recipe,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    downloadBlob(blob, `recette-${recipe.id}.json`);
    showToast('Recette JSON exportée');
  };

  const handleImportJson = (text: string) => {
    try {
      const { recipe: validRecipe, settings: validSettings } =
        validateImportedRecipe(text, settings);
      setSoloPassId(null);
      setRecipe(validRecipe);
      setSettings(validSettings);
      scheduleRestart(source, validRecipe, validSettings, true);
      showToast(`Recette importée : ${validRecipe.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'JSON invalide');
    }
  };

  const handleUpdateAdjustments = (patch: Partial<SourceAdjustments>) => {
    const next = { ...sourceAdjustments, ...patch };
    setSourceAdjustments(next);
    if (patch.cropPreset && patch.cropPreset !== sourceAdjustments.cropPreset) {
      focusMaskRef.current = null;
      setFocusMaskCount(0);
    }
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = setTimeout(() => {
      startPainting(source, recipe, settings, next, soloPassId);
    }, 180);
  };

  const handleResetAdjustments = () => {
    setSourceAdjustments(DEFAULT_ADJUSTMENTS);
    focusMaskRef.current = null;
    setFocusMaskCount(0);
    startPainting(source, recipe, settings, DEFAULT_ADJUSTMENTS, soloPassId);
  };

  const handleUpdateFocusMask = (
    data: Float32Array | null,
    width: number,
    height: number
  ) => {
    if (!data) {
      focusMaskRef.current = null;
      setFocusMaskCount(0);
      return;
    }
    focusMaskRef.current = { width, height, data };
    let activeCount = 0;
    for (let i = 0; i < data.length; i += 8) {
      if (data[i] > 0.05) activeCount++;
    }
    setFocusMaskCount(activeCount);
  };

  const handleManualStroke = (
    toolId: ToolId,
    points: StrokePoint[],
    radius: number,
    color: [number, number, number],
    opacity: number
  ) => {
    workerRef.current?.postMessage({
      type: 'APPLY_MANUAL_STROKE',
      runId: runIdRef.current,
      toolId,
      points,
      radius,
      color,
      opacity,
    } satisfies WorkerRequest);
  };

  const handleToggleSoloPass = (passId: string) => {
    const nextSolo = soloPassId === passId ? null : passId;
    setSoloPassId(nextSolo);
    startPainting(source, recipe, settings, sourceAdjustments, nextSolo);
  };

  const handleSaveCustomStyle = (name: string) => {
    const cleanName = name.trim() || `${recipe.name} (Perso)`;
    const entry: SavedCustomStyle = {
      id: `custom-${Date.now()}`,
      name: cleanName.slice(0, 48),
      savedAt: Date.now(),
      recipe: cloneStyleRecipe(recipe),
      settings: {
        realism: settings.realism,
        detail: settings.detail,
        expressiveness: settings.expressiveness,
        grainIntensity: settings.grainIntensity,
        substrate: settings.substrate,
        paperColor: [...settings.paperColor],
        paletteMode: settings.paletteMode,
        maxTotalStrokes: settings.maxTotalStrokes,
      },
    };
    const next = [entry, ...savedStyles].slice(0, 20);
    setSavedStyles(next);
    try {
      localStorage.setItem(STORAGE_STYLES_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
    showToast(`Style sauvegardé : ${entry.name}`);
  };

  const handleLoadCustomStyle = (entry: SavedCustomStyle) => {
    const loadedRec = cloneStyleRecipe(entry.recipe);
    const nextSet: MasterSettings = {
      ...settings,
      ...entry.settings,
      paperColor: [...entry.settings.paperColor],
    };
    setSoloPassId(null);
    setRecipe(loadedRec);
    setSettings(nextSet);
    scheduleRestart(source, loadedRec, nextSet, true);
    showToast(`Style chargé : ${entry.name}`);
  };

  const handleDeleteCustomStyle = (id: string) => {
    const next = savedStyles.filter((s) => s.id !== id);
    setSavedStyles(next);
    try {
      localStorage.setItem(STORAGE_STYLES_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const handleCaptureCompareA = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    setCompareSnapshotA({
      dataUrl: canvas.toDataURL('image/png'),
      label: recipe.name,
      width: canvas.width,
      height: canvas.height,
    });
    setCompareEnabled(true);
    showToast(`Rendu A capturé (${recipe.name}) — changez de style pour comparer !`);
  };

  const handleExportHd2k = () => {
    if (isExportingHd) return;
    setIsExportingHd(true);

    const srcLongEdge = source.fullCanvas
      ? Math.max(source.fullCanvas.width, source.fullCanvas.height)
      : 2048;
    const hdTargetRes = Math.min(3200, Math.max(2048, srcLongEdge));
    showToast(`Calcul du rendu HD (${hdTargetRes} px) en cours...`);

    const hdSettings: MasterSettings = {
      ...settings,
      workResolution: hdTargetRes,
      useNativeResolution: false,
      maxTotalStrokes: Math.max(settings.maxTotalStrokes, 110000),
    };
    const { width, height, rgba } = extractWorkingRgba(
      source,
      hdTargetRes,
      hdSettings.paperColor,
      sourceAdjustments,
      false
    );
    const hdWorker = new Worker(
      new URL('../worker/paintWorker.ts', import.meta.url),
      { type: 'module' }
    );
    let lastFrameBuffer: ArrayBuffer | null = null;
    let lastW = width;
    let lastH = height;

    hdWorker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      if (m.type === 'FRAME') {
        lastFrameBuffer = m.rgbaBuffer;
        lastW = m.width;
        lastH = m.height;
        if (m.isFinal) {
          const outCanvas = document.createElement('canvas');
          outCanvas.width = lastW;
          outCanvas.height = lastH;
          const ctx = outCanvas.getContext('2d');
          if (ctx && lastFrameBuffer) {
            ctx.putImageData(
              new ImageData(new Uint8ClampedArray(lastFrameBuffer), lastW, lastH),
              0,
              0
            );
            outCanvas.toBlob((blob) => {
              if (blob) {
                downloadBlob(blob, `atelier-pictural-${recipe.id}-2048px.png`);
                showToast(`Export PNG HD (${lastW}×${lastH}) téléchargé`);
              }
            }, 'image/png');
          }
          setIsExportingHd(false);
          hdWorker.terminate();
        }
      } else if (m.type === 'ERROR') {
        setIsExportingHd(false);
        showToast(`Erreur Export HD : ${m.message}`);
        hdWorker.terminate();
      }
    };

    hdWorker.onerror = () => {
      setIsExportingHd(false);
      showToast('Erreur du worker HD 2048 px.');
      hdWorker.terminate();
    };

    const buf = rgba.slice().buffer;
    hdWorker.postMessage(
      {
        type: 'START',
        runId: 1,
        imageId: `${source.id}:hd2k`,
        width,
        height,
        rgbaBuffer: buf,
        recipe,
        settings: hdSettings,
        speed: 'turbo',
      } satisfies WorkerRequest,
      [buf]
    );
  };

  return (
    <div className="studio-shell">
      <TopBar
        activeDemoId={source.demoKind}
        sourceName={source.name}
        naturalWidth={source.naturalWidth}
        naturalHeight={source.naturalHeight}
        canvasWidth={canvasDims.width}
        canvasHeight={canvasDims.height}
        sourceMode={settings.sourceMode}
        classification={classification}
        effectiveKind={effectiveKind}
        hasPaintedFrame={hasPaintedFrame}
        timelapseReady={timelapseReady}
        isExportingVideo={isExportingVideo}
        isExportingHd={isExportingHd}
        onUploadFile={loadImageFile}
        onSelectDemo={handleSelectDemo}
        onChangeSourceMode={handleChangeSourceMode}
        onExportPng={handleExportPng}
        onExportHd2k={handleExportHd2k}
        onExportJpeg={handleExportJpeg}
        onExportSvg={handleExportSvg}
        onExportVideo={handleExportVideo}
        onExportJson={handleExportJson}
      />

      <div className="workspace-grid">
        <LeftPanel
          activeRecipe={recipe}
          photorealFinish={photorealFinish}
          mangaFinish={mangaFinish}
          settings={settings}
          sourceAdjustments={sourceAdjustments}
          onSelectPreset={(id) => {
            setSoloPassId(null);
            handleSelectPreset(id);
          }}
          onChangePhotorealFinish={handleChangePhotorealFinish}
          onChangeMangaFinish={handleChangeMangaFinish}
          onUpdateSettings={handleUpdateSettings}
          onUpdateAdjustments={handleUpdateAdjustments}
          onResetAdjustments={handleResetAdjustments}
        />

        <CanvasViewport
          paintCanvasRef={paintCanvasRef}
          origCanvasRef={origCanvasRef}
          origPixelsRef={origPixelsRef}
          canvasWidth={canvasDims.width}
          canvasHeight={canvasDims.height}
          isAnalyzing={isAnalyzing}
          isRunning={isRunning}
          isPaused={isPaused}
          isDone={isDone}
          speed={speed}
          progress={progress}
          compareEnabled={compareEnabled}
          compareSnapshotA={compareSnapshotA}
          focusMaskCount={focusMaskCount}
          externalPeekOriginal={externalPeekOriginal}
          resetViewSignal={resetViewSignal}
          onToggleCompare={() => setCompareEnabled((v) => !v)}
          onCaptureCompareA={handleCaptureCompareA}
          onClearCompareA={() => setCompareSnapshotA(null)}
          onUpdateFocusMask={handleUpdateFocusMask}
          onApplyFocusMask={() => startPainting(source, recipe, settings)}
          onManualStroke={handleManualStroke}
          onTogglePlayPause={handleTogglePlayPause}
          onStepPass={handleStepPass}
          onRestart={() => startPainting(source, recipe, settings)}
          onChangeSpeed={handleChangeSpeed}
          onDropFile={loadImageFile}
        />

        <RightInspector
          recipe={recipe}
          settings={settings}
          soloPassId={soloPassId}
          savedStyles={savedStyles}
          onUpdateRecipe={handleUpdateRecipe}
          onResetRecipe={() => {
            setSoloPassId(null);
            handleResetRecipe();
          }}
          onToggleSoloPass={handleToggleSoloPass}
          onUpdateSettings={handleUpdateSettings}
          onSaveCustomStyle={handleSaveCustomStyle}
          onLoadCustomStyle={handleLoadCustomStyle}
          onDeleteCustomStyle={handleDeleteCustomStyle}
          onExportJson={handleExportJson}
          onImportJson={handleImportJson}
        />
      </div>

      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
};
