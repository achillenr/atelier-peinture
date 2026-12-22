import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  Film,
  Image as ImageIcon,
  Palette,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  DetectedSourceKind,
  SourceClassification,
  SourceMode,
} from '../../core/types';

interface TopBarProps {
  activeDemoId: string | null;
  sourceName: string;
  naturalWidth: number;
  naturalHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  sourceMode: SourceMode;
  classification: SourceClassification | null;
  effectiveKind: DetectedSourceKind;
  hasPaintedFrame: boolean;
  timelapseReady: boolean;
  isExportingVideo: boolean;
  isExportingHd: boolean;
  onUploadFile: (file: File) => void;
  onSelectDemo: (demoId: 'demo-photo' | 'demo-illustration') => void;
  onChangeSourceMode: (mode: SourceMode) => void;
  onExportPng: () => void;
  onExportHd2k: () => void;
  onExportJpeg: () => void;
  onExportSvg: () => void;
  onExportVideo: () => void;
  onExportJson: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeDemoId,
  sourceName,
  naturalWidth,
  naturalHeight,
  canvasWidth,
  canvasHeight,
  sourceMode,
  classification,
  effectiveKind,
  hasPaintedFrame,
  timelapseReady,
  isExportingVideo,
  isExportingHd,
  onUploadFile,
  onSelectDemo,
  onChangeSourceMode,
  onExportPng,
  onExportHd2k,
  onExportJpeg,
  onExportSvg,
  onExportVideo,
  onExportJson,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const confidencePct = classification
    ? Math.round(classification.confidence * 100)
    : 0;

  const sourceTooltip = classification
    ? `${sourceName} (${naturalWidth}×${naturalHeight} px)\n• Bruit/Micro-texture : ${classification.metrics.noiseFloor}\n• Aplats : ${Math.round(classification.metrics.flatAreaRatio * 100)}%\n• Couleurs dominantes : ${Math.round(classification.metrics.dominantBucketRatio * 100)}%\n• Contours francs : ${Math.round(classification.metrics.sharpEdgeRatio * 100)}%`
    : `${sourceName} (${naturalWidth}×${naturalHeight} px)`;

  const dimLabel = `${canvasWidth}×${canvasHeight}`;

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark">
          <Palette size={18} />
        </div>
        <div>
          <div className="brand-title">Atelier Pictural</div>
          <div className="brand-sub">Moteur de Peinture & Dessin par Touches</div>
        </div>
      </div>

      <div className="topbar-group">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUploadFile(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="btn"
          onClick={() => fileInputRef.current?.click()}
          title="Importer une image (ou glisser-déposer / Ctrl+V)"
        >
          <Upload size={14} />
          Importer une image
        </button>

        <button
          type="button"
          className={`btn ${activeDemoId === 'demo-photo' ? 'btn-active' : ''}`}
          onClick={() => onSelectDemo('demo-photo')}
        >
          <ImageIcon size={14} />
          Photo démo
        </button>

        <button
          type="button"
          className={`btn ${activeDemoId === 'demo-illustration' ? 'btn-active' : ''}`}
          onClick={() => onSelectDemo('demo-illustration')}
        >
          <Sparkles size={14} />
          Illustration démo
        </button>
      </div>

      <div className="topbar-group">
        <div className="pill-select-group" title={sourceTooltip}>
          <span className={`source-dot ${effectiveKind}`} />
          <span style={{ color: 'var(--text-secondary)' }}>Source :</span>
          <span style={{ fontWeight: 600 }}>
            {effectiveKind === 'photo' ? 'Photo réaliste' : 'Illustration'}
            {sourceMode === 'auto' && classification ? ` (${confidencePct}%)` : ''}
          </span>
          <span style={{ color: 'var(--border-strong)' }}>|</span>
          <select
            aria-label="Mode d'analyse source"
            className="select-inline"
            value={sourceMode}
            onChange={(e) => onChangeSourceMode(e.target.value as SourceMode)}
          >
            <option value="auto">Auto</option>
            <option value="photo">Forcer Photo</option>
            <option value="illustration">Forcer Illustration</option>
          </select>
        </div>

        <div className="dropdown-wrap" ref={dropdownRef}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setExportOpen((v) => !v)}
          >
            <Download size={14} />
            Exporter
            <ChevronDown size={13} />
          </button>

          {exportOpen && (
            <div className="dropdown-menu">
              <button
                type="button"
                className="dropdown-item"
                disabled={!hasPaintedFrame}
                onClick={() => {
                  setExportOpen(false);
                  onExportPng();
                }}
              >
                <span>Image PNG ({dimLabel})</span>
                <span className="dropdown-hint">Sans perte</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                disabled={isExportingHd}
                onClick={() => {
                  setExportOpen(false);
                  onExportHd2k();
                }}
              >
                <span>{isExportingHd ? 'Rendu HD / Natif…' : 'Re-rendu PNG HD / Natif'}</span>
                <span className="dropdown-hint">Impression</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                disabled={!hasPaintedFrame}
                onClick={() => {
                  setExportOpen(false);
                  onExportJpeg();
                }}
              >
                <span>Image JPEG ({dimLabel})</span>
                <span className="dropdown-hint">Qualité 92%</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                disabled={!timelapseReady || isExportingVideo}
                onClick={() => {
                  setExportOpen(false);
                  onExportVideo();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Film size={13} />
                  {isExportingVideo ? 'Encodage...' : 'Timelapse Vidéo'}
                </span>
                <span className="dropdown-hint">WebM</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                disabled={!hasPaintedFrame}
                onClick={() => {
                  setExportOpen(false);
                  onExportSvg();
                }}
              >
                <span>Trajectoires SVG</span>
                <span className="dropdown-hint">Courbes</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  setExportOpen(false);
                  onExportJson();
                }}
              >
                <span>Recette & Paramètres</span>
                <span className="dropdown-hint">JSON</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
