import React, { useEffect, useRef, useState } from 'react';
import {
  Brush,
  Camera,
  Crosshair,
  Eye,
  Hand,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  SplitSquareHorizontal,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { hexToRgb } from '../../core/color/color';
import { TOOL_LIST, TOOL_REGISTRY } from '../../core/tools';
import type {
  PlaybackSpeed,
  RenderProgress,
  StrokePoint,
  ToolId,
} from '../../core/types';
import { isSupportedImageFile } from '../utils/imageLoader';

interface CompareSnapshotA {
  dataUrl: string;
  label: string;
  width: number;
  height: number;
}

interface CanvasViewportProps {
  paintCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  origCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  origPixelsRef: React.RefObject<{
    width: number;
    height: number;
    rgba: Uint8ClampedArray;
  } | null>;
  canvasWidth: number;
  canvasHeight: number;
  isAnalyzing: boolean;
  isRunning: boolean;
  isPaused: boolean;
  isDone: boolean;
  speed: PlaybackSpeed;
  progress: RenderProgress | null;
  compareEnabled: boolean;
  compareSnapshotA: CompareSnapshotA | null;
  focusMaskCount: number;
  externalPeekOriginal: boolean;
  resetViewSignal: number;
  onToggleCompare: () => void;
  onCaptureCompareA: () => void;
  onClearCompareA: () => void;
  onUpdateFocusMask: (
    data: Float32Array | null,
    width: number,
    height: number
  ) => void;
  onApplyFocusMask: () => void;
  onManualStroke: (
    toolId: ToolId,
    points: StrokePoint[],
    radius: number,
    color: [number, number, number],
    opacity: number
  ) => void;
  onTogglePlayPause: () => void;
  onStepPass: () => void;
  onRestart: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onDropFile: (file: File) => void;
}

const SPEEDS: Array<{ id: PlaybackSpeed; label: string }> = [
  { id: 'slow', label: 'Lent' },
  { id: 'normal', label: 'Normal' },
  { id: 'fast', label: 'Rapide' },
  { id: 'turbo', label: 'Turbo' },
];

export const CanvasViewport: React.FC<CanvasViewportProps> = ({
  paintCanvasRef,
  origCanvasRef,
  origPixelsRef,
  canvasWidth,
  canvasHeight,
  isAnalyzing,
  isRunning,
  isPaused,
  isDone,
  speed,
  progress,
  compareEnabled,
  compareSnapshotA,
  focusMaskCount,
  externalPeekOriginal,
  resetViewSignal,
  onToggleCompare,
  onCaptureCompareA,
  onClearCompareA,
  onUpdateFocusMask,
  onApplyFocusMask,
  onManualStroke,
  onTogglePlayPause,
  onStepPass,
  onRestart,
  onChangeSpeed,
  onDropFile,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const focusCanvasRef = useRef<HTMLCanvasElement>(null);
  const focusDataRef = useRef<Float32Array | null>(null);
  const manualPtsRef = useRef<StrokePoint[]>([]);
  const manualColorRef = useRef<[number, number, number]>([220, 70, 60]);

  const [viewportSize, setViewportSize] = useState({ w: 800, h: 600 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });

  const [canvasMode, setCanvasMode] = useState<'nav' | 'focus' | 'retouch'>('nav');
  const [isDrawingOverlay, setIsDrawingOverlay] = useState(false);
  const [retouchTool, setRetouchTool] = useState<ToolId>('precision');
  const [retouchRadius, setRetouchRadius] = useState(6);
  const [retouchOpacity, setRetouchOpacity] = useState(0.85);
  const [retouchColor, setRetouchColor] = useState('#e09145');
  const [retouchAutoSample, setRetouchAutoSample] = useState(true);

  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const [splitPct, setSplitPct] = useState(48);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [buttonPeekOriginal, setButtonPeekOriginal] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  const peekOriginal = buttonPeekOriginal || externalPeekOriginal;

  // Reset focus canvas when dimensions change or mask cleared externally
  useEffect(() => {
    const fc = focusCanvasRef.current;
    if (fc) {
      const ctx = fc.getContext('2d');
      ctx?.clearRect(0, 0, fc.width, fc.height);
    }
    focusDataRef.current = null;
  }, [canvasWidth, canvasHeight]);

  const stageCoordsFromPointer = (clientX: number, clientY: number): [number, number] | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * canvasWidth;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * canvasHeight;
    return [
      Math.max(0, Math.min(canvasWidth - 1, x)),
      Math.max(0, Math.min(canvasHeight - 1, y)),
    ];
  };

  const paintFocusBrushAt = (cx: number, cy: number) => {
    if (
      !focusDataRef.current ||
      focusDataRef.current.length !== canvasWidth * canvasHeight
    ) {
      focusDataRef.current = new Float32Array(canvasWidth * canvasHeight);
    }
    const data = focusDataRef.current;
    const r = Math.max(16, Math.round(Math.min(canvasWidth, canvasHeight) * 0.045));
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(canvasWidth - 1, Math.ceil(cx + r));
    const y1 = Math.min(canvasHeight - 1, Math.ceil(cy + r));
    for (let py = y0; py <= y1; py++) {
      const dy = py - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const falloff = 1 - Math.sqrt(d2) / r;
        const idx = py * canvasWidth + px;
        data[idx] = Math.min(1, Math.max(data[idx], falloff * 1.15));
      }
    }
    const fc = focusCanvasRef.current;
    const ctx = fc?.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  // Reset zoom & pan cleanly on image switch or shortcut '0'
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [resetViewSignal]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportSize({
          w: entry.contentRect.width,
          h: entry.contentRect.height,
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Native non-passive wheel listener for cursor-centered zoom without passive console warnings
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const dx = e.clientX - (rect.left + rect.width * 0.5);
      const dy = e.clientY - (rect.top + rect.height * 0.5);
      const prevZoom = zoomRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(
        0.3,
        Math.min(4.0, Number((prevZoom * factor).toFixed(3)))
      );
      if (nextZoom === prevZoom) return;

      const scaleRatio = nextZoom / prevZoom;
      const prevPan = panRef.current;
      const nextPan = {
        x: dx - (dx - prevPan.x) * scaleRatio,
        y: dy - (dy - prevPan.y) * scaleRatio,
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  // PointerEvents for unified mouse + touch + stylus panning & split divider drag
  useEffect(() => {
    if (!isPanning && !draggingSplit && !isDrawingOverlay) return;

    const onMove = (e: PointerEvent) => {
      if (isPanning) {
        setPan({
          x: panStartRef.current.panX + (e.clientX - panStartRef.current.x),
          y: panStartRef.current.panY + (e.clientY - panStartRef.current.y),
        });
      }
      if (draggingSplit && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        setSplitPct(Math.max(4, Math.min(96, pct)));
      }
      if (isDrawingOverlay) {
        const pt = stageCoordsFromPointer(e.clientX, e.clientY);
        if (!pt) return;
        if (canvasMode === 'focus') {
          paintFocusBrushAt(pt[0], pt[1]);
        } else if (canvasMode === 'retouch') {
          const pts = manualPtsRef.current;
          const prev = pts[pts.length - 1];
          const dist = prev ? Math.hypot(pt[0] - prev.x, pt[1] - prev.y) : 999;
          if (dist >= 1.5) {
            const angle = prev ? Math.atan2(pt[1] - prev.y, pt[0] - prev.x) : 0;
            pts.push({ x: pt[0], y: pt[1], pressure: 0.9, angle });
          }
        }
      }
    };

    const onUp = () => {
      setIsPanning(false);
      setDraggingSplit(false);
      if (isDrawingOverlay) {
        setIsDrawingOverlay(false);
        if (canvasMode === 'focus' && focusDataRef.current) {
          onUpdateFocusMask(focusDataRef.current, canvasWidth, canvasHeight);
        } else if (canvasMode === 'retouch' && manualPtsRef.current.length > 0) {
          onManualStroke(
            retouchTool,
            manualPtsRef.current,
            retouchRadius,
            manualColorRef.current,
            retouchOpacity
          );
          manualPtsRef.current = [];
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isPanning, draggingSplit, isDrawingOverlay, canvasMode, canvasWidth, canvasHeight, retouchTool, retouchRadius, retouchOpacity]);

  const availW = Math.max(240, viewportSize.w - 48);
  const availH = Math.max(220, viewportSize.h - 150);
  const fitScale = Math.min(
    availW / Math.max(1, canvasWidth),
    availH / Math.max(1, canvasHeight),
    1.15
  );
  const displayW = Math.max(120, Math.round(canvasWidth * fitScale));
  const displayH = Math.max(120, Math.round(canvasHeight * fitScale));

  const activeToolName = progress
    ? TOOL_REGISTRY[progress.toolId]?.meta.shortName ?? progress.toolId
    : 'Prêt';

  return (
    <main
      ref={viewportRef}
      className="viewport"
      onPointerDown={(e) => {
        const target = e.target as HTMLElement;
        if (
          target.closest('.compare-divider') ||
          target.closest('.playback-dock') ||
          target.closest('.viewport-top-tools') ||
          target.closest('.retouch-bar') ||
          target.closest('button') ||
          target.closest('input') ||
          target.closest('select')
        ) {
          return;
        }
        if (canvasMode === 'focus' || canvasMode === 'retouch') {
          const pt = stageCoordsFromPointer(e.clientX, e.clientY);
          if (pt) {
            setIsDrawingOverlay(true);
            if (canvasMode === 'focus') {
              paintFocusBrushAt(pt[0], pt[1]);
            } else {
              let rgb: [number, number, number] = hexToRgb(retouchColor) ?? [224, 145, 69];
              if (retouchAutoSample && origPixelsRef.current) {
                const { width: ow, height: oh, rgba: oRgba } = origPixelsRef.current;
                const sx = Math.max(0, Math.min(ow - 1, Math.round(pt[0])));
                const sy = Math.max(0, Math.min(oh - 1, Math.round(pt[1])));
                const o = (sy * ow + sx) * 4;
                rgb = [oRgba[o], oRgba[o + 1], oRgba[o + 2]];
              }
              manualColorRef.current = rgb;
              manualPtsRef.current = [{ x: pt[0], y: pt[1], pressure: 0.9, angle: 0 }];
            }
            return;
          }
        }
        setIsPanning(true);
        panStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          panX: pan.x,
          panY: pan.y,
        };
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepthRef.current++;
        setIsDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current = 0;
        setIsDragOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f && isSupportedImageFile(f)) {
          onDropFile(f);
        }
      }}
    >
      <div className="viewport-grid-bg" />

      {/* Top floating viewport controls */}
      <div className="viewport-top-tools">
        <div className="floating-pill">
          <button
            type="button"
            className={`btn ${compareEnabled ? 'btn-active' : ''}`}
            onClick={onToggleCompare}
            title="Activer le rideau comparateur Avant / Après (Touche C)"
          >
            <SplitSquareHorizontal size={14} />
            {compareSnapshotA ? 'A / B' : 'Avant / Après'}
          </button>

          <button
            type="button"
            className={`btn ${compareSnapshotA ? 'btn-active' : ''}`}
            onClick={onCaptureCompareA}
            disabled={!isDone && !isPaused}
            title="Capturer le rendu actuel comme Référence A pour comparer deux styles"
          >
            <Camera size={14} />
            Capturer A
          </button>

          {compareSnapshotA && (
            <button
              type="button"
              className="btn btn-icon"
              title="Effacer la capture A et revenir à Original / Peint"
              onClick={onClearCompareA}
            >
              <Trash2 size={12} />
            </button>
          )}

          <button
            type="button"
            className={`btn ${peekOriginal ? 'btn-active' : ''}`}
            onPointerDown={() => setButtonPeekOriginal(true)}
            onPointerUp={() => setButtonPeekOriginal(false)}
            onPointerLeave={() => setButtonPeekOriginal(false)}
            onPointerCancel={() => setButtonPeekOriginal(false)}
            title="Maintenir pour afficher l’image originale (Touche O)"
          >
            <Eye size={14} />
            Voir l’original
          </button>
        </div>

        <div className="floating-pill">
          <button
            type="button"
            className={`btn ${canvasMode === 'nav' ? 'btn-active' : ''}`}
            onClick={() => setCanvasMode('nav')}
            title="Navigation (déplacer / zoomer)"
          >
            <Hand size={13} />
          </button>
          <button
            type="button"
            className={`btn ${canvasMode === 'focus' ? 'btn-active' : ''}`}
            onClick={() => setCanvasMode('focus')}
            title="Peindre une zone de Focus prioritaire (visage, texte, détails)"
          >
            <Crosshair size={13} />
            Focus{focusMaskCount > 0 ? ' •' : ''}
          </button>
          <button
            type="button"
            className={`btn ${canvasMode === 'retouch' ? 'btn-active' : ''}`}
            onClick={() => setCanvasMode('retouch')}
            title="Retouche manuelle directe sur l’œuvre (en pause ou terminé)"
          >
            <Brush size={13} />
            Retouche
          </button>
        </div>

        <div className="floating-pill">
          <button
            type="button"
            className="btn btn-icon"
            title="Dézoomer"
            onClick={() => setZoom((z) => Math.max(0.3, Number((z * 0.85).toFixed(2))))}
          >
            <ZoomOut size={14} />
          </button>
          <span
            style={{
              minWidth: 44,
              textAlign: 'center',
              fontSize: 11.5,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn btn-icon"
            title="Zoomer"
            onClick={() => setZoom((z) => Math.min(4, Number((z * 1.15).toFixed(2))))}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            title="Réinitialiser la vue (Touche 0)"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            <Maximize2 size={13} />
          </button>
        </div>
      </div>

      {isAnalyzing && (
        <div className="analyzing-pill">
          <Loader2 size={14} className="spin-icon" color="#e09145" />
          Analyse structurelle & orientation de l’image…
        </div>
      )}

      {/* Interactive Artwork Stage */}
      <div
        ref={stageRef}
        className="stage-container"
        style={{
          width: displayW,
          height: displayH,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          cursor:
            canvasMode === 'nav'
              ? isPanning
                ? 'grabbing'
                : 'grab'
              : 'crosshair',
        }}
      >
        <canvas
          ref={paintCanvasRef}
          width={canvasWidth}
          height={canvasHeight}
          className="stage-canvas"
          style={{ width: displayW, height: displayH }}
        />

        <canvas
          ref={focusCanvasRef}
          width={canvasWidth}
          height={canvasHeight}
          className="stage-canvas"
          style={{
            width: displayW,
            height: displayH,
            pointerEvents: 'none',
            opacity: canvasMode === 'focus' ? 0.95 : 0,
            transition: 'opacity 0.15s ease',
          }}
        />

        <div
          className="compare-original-wrap"
          style={{
            opacity: peekOriginal || compareEnabled ? 1 : 0,
            clipPath: peekOriginal
              ? 'inset(0 0 0 0)'
              : compareEnabled
              ? `inset(0 ${100 - splitPct}% 0 0)`
              : 'inset(0 100% 0 0)',
          }}
        >
          {compareSnapshotA && !peekOriginal ? (
            <img
              src={compareSnapshotA.dataUrl}
              alt={compareSnapshotA.label}
              className="stage-canvas"
              style={{ width: displayW, height: displayH, objectFit: 'fill' }}
            />
          ) : (
            <canvas
              ref={origCanvasRef}
              width={canvasWidth}
              height={canvasHeight}
              className="stage-canvas"
              style={{ width: displayW, height: displayH }}
            />
          )}
        </div>

        {peekOriginal && <span className="compare-tag left">Original</span>}

        {compareEnabled && !peekOriginal && (
          <>
            <span className="compare-tag left">
              {compareSnapshotA ? `A : ${compareSnapshotA.label}` : 'Original'}
            </span>
            <span className="compare-tag right">
              {compareSnapshotA ? 'B : Actuel' : 'Œuvre peinte'}
            </span>
            <div
              className="compare-divider"
              style={{ left: `${splitPct}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDraggingSplit(true);
              }}
            >
              <div className="compare-handle">↔</div>
            </div>
          </>
        )}
      </div>

      {isDragOver && (
        <div className="drop-overlay">
          <Upload size={28} color="#e09145" />
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            Déposez votre photo ou illustration ici
          </div>
        </div>
      )}

      {canvasMode === 'focus' && (
        <div className="floating-pill retouch-bar">
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Peignez les zones prioritaires sur le canevas
          </span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setCanvasMode('nav');
              onApplyFocusMask();
            }}
          >
            Appliquer le focus
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              focusDataRef.current = null;
              const fc = focusCanvasRef.current;
              fc?.getContext('2d')?.clearRect(0, 0, canvasWidth, canvasHeight);
              onUpdateFocusMask(null, canvasWidth, canvasHeight);
            }}
          >
            Effacer
          </button>
        </div>
      )}

      {canvasMode === 'retouch' && (
        <div className="floating-pill retouch-bar">
          <select
            className="select-inline"
            value={retouchTool}
            onChange={(e) => setRetouchTool(e.target.value as ToolId)}
          >
            {TOOL_LIST.map((t) => (
              <option key={t.meta.id} value={t.meta.id}>
                {t.meta.shortName}
              </option>
            ))}
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
            <span>{retouchRadius}px</span>
            <input
              type="range"
              min={2}
              max={28}
              step={1}
              style={{ width: 64 }}
              value={retouchRadius}
              onChange={(e) => setRetouchRadius(Number(e.target.value))}
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
            <span>{Math.round(retouchOpacity * 100)}%</span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              style={{ width: 56 }}
              value={retouchOpacity}
              onChange={(e) => setRetouchOpacity(Number(e.target.value))}
            />
          </label>
          <label className="checkbox-inline" style={{ fontSize: 11 }}>
            <input
              type="checkbox"
              checked={retouchAutoSample}
              onChange={(e) => setRetouchAutoSample(e.target.checked)}
            />
            <span>Pipette auto</span>
          </label>
          {!retouchAutoSample && (
            <input
              type="color"
              value={retouchColor}
              onChange={(e) => setRetouchColor(e.target.value)}
              style={{ width: 24, height: 22, border: 'none', background: 'transparent' }}
            />
          )}
        </div>
      )}

      {/* Bottom Floating Playback & Telemetry Dock */}
      <div
        className="playback-dock"
        title="Raccourcis clavier : Espace (Lecture/Pause) · R (Relancer) · N (Passe suiv.) · C (Avant/Après) · O (Original) · 0 (Vue 100%)"
      >
        <div className="dock-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onTogglePlayPause}
              title="Lecture / Pause (Touche Espace)"
            >
              {isRunning && !isPaused ? (
                <>
                  <Pause size={14} />
                  Pause
                </>
              ) : isDone ? (
                <>
                  <RotateCcw size={14} />
                  Repeindre
                </>
              ) : (
                <>
                  <Play size={14} />
                  {isPaused ? 'Reprendre' : 'Peindre'}
                </>
              )}
            </button>

            <button
              type="button"
              className="btn"
              disabled={isDone || !progress}
              onClick={onStepPass}
              title="Terminer la passe active puis mettre en pause (Touche N)"
            >
              <SkipForward size={13} />
              Passe suiv.
            </button>

            <button
              type="button"
              className="btn"
              onClick={onRestart}
              title="Recommencer depuis la feuille vierge (Touche R)"
            >
              <RotateCcw size={13} />
              Relancer
            </button>
          </div>

          <div className="speed-seg" title="Vitesse d’exécution en direct">
            {SPEEDS.map((sp) => (
              <button
                key={sp.id}
                type="button"
                className={`speed-btn ${speed === sp.id ? 'active' : ''}`}
                onClick={() => onChangeSpeed(sp.id)}
              >
                {sp.label}
              </button>
            ))}
          </div>
        </div>

        <div className="progress-track">
          <div
            className="progress-fill"
            style={{
              width: `${isDone ? 100 : progress?.progressPct ?? 0}%`,
            }}
          />
        </div>

        <div className="telemetry-row">
          <span>
            {progress ? (
              <>
                <strong>
                  Passe {progress.currentPassIndex + 1}/{progress.totalPasses}
                </strong>{' '}
                · {progress.passName}{' '}
                <span style={{ color: 'var(--accent)' }}>({activeToolName})</span>
              </>
            ) : (
              'Prêt à peindre'
            )}
          </span>

          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {progress
              ? `${progress.strokeCount.toLocaleString('fr-FR')} touches · ΔE ${progress.meanDeltaE.toFixed(1)}`
              : `${canvasWidth}×${canvasHeight} px`}
          </span>
        </div>
      </div>
    </main>
  );
};
