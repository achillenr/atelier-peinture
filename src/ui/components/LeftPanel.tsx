import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Dices, Palette, SlidersHorizontal } from 'lucide-react';
import { hexToRgb, rgbToHex } from '../../core/color/color';
import { STYLE_PRESETS } from '../../core/presets/presets';
import { SUBSTRATE_INFO } from '../../core/substrate/paper';
import type {
  CropAspectPreset,
  MangaFinish,
  MasterSettings,
  PaletteMode,
  PhotorealFinish,
  SourceAdjustments,
  StyleRecipe,
  SubstrateId,
} from '../../core/types';

interface LeftPanelProps {
  activeRecipe: StyleRecipe;
  photorealFinish: PhotorealFinish;
  mangaFinish: MangaFinish;
  settings: MasterSettings;
  sourceAdjustments: SourceAdjustments;
  onSelectPreset: (presetId: string) => void;
  onChangePhotorealFinish: (finish: PhotorealFinish) => void;
  onChangeMangaFinish: (finish: MangaFinish) => void;
  onUpdateSettings: (patch: Partial<MasterSettings>) => void;
  onUpdateAdjustments: (patch: Partial<SourceAdjustments>) => void;
  onResetAdjustments: () => void;
}

const PAPER_SWATCHES: Array<{ label: string; color: [number, number, number] }> = [
  { label: 'Blanc pur', color: [250, 249, 246] },
  { label: 'Ivoire', color: [246, 242, 232] },
  { label: 'Crème chaud', color: [236, 226, 208] },
  { label: 'Gris mi-teintes', color: [194, 194, 192] },
  { label: 'Kraft / Vergé', color: [188, 173, 154] },
  { label: 'Anthracite', color: [48, 50, 56] },
];

const PALETTE_OPTIONS: Array<{ value: PaletteMode; label: string }> = [
  { value: 'faithful', label: 'Couleurs fidèles' },
  { value: 'graphite', label: 'Graphite monochrome' },
  { value: 'charcoal', label: 'Fusain contraste fort' },
  { value: 'sanguine-chalk', label: 'Sanguine & Craie blanche' },
  { value: 'sepia', label: 'Sépia classique' },
  { value: 'limited-12', label: 'Palette harmonisée (12)' },
  { value: 'limited-24', label: 'Palette harmonisée (24)' },
];

export const LeftPanel: React.FC<LeftPanelProps> = ({
  activeRecipe,
  photorealFinish,
  mangaFinish,
  settings,
  sourceAdjustments,
  onSelectPreset,
  onChangePhotorealFinish,
  onChangeMangaFinish,
  onUpdateSettings,
  onUpdateAdjustments,
  onResetAdjustments,
}) => {
  const [prepOpen, setPrepOpen] = useState(false);
  const isColorMatch = (a: [number, number, number], b: [number, number, number]) =>
    a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

  const paperHex = rgbToHex(
    settings.paperColor[0],
    settings.paperColor[1],
    settings.paperColor[2]
  );

  const supportsColorToggle =
    activeRecipe.id === 'academic-pencil' ||
    activeRecipe.id === 'free-sketch' ||
    activeRecipe.id === 'stipple-engraving';

  return (
    <aside className="side-panel">
      <div className="section-block">
        <div className="section-header">
          <span>Styles Artistiques ({STYLE_PRESETS.length})</span>
        </div>

        <div className="preset-grid">
          {STYLE_PRESETS.map((preset) => {
            const isActive = preset.id === activeRecipe.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-card ${isActive ? 'active' : ''}`}
                onClick={() => onSelectPreset(preset.id)}
              >
                <div className="preset-top">
                  <span
                    className="preset-dot"
                    style={{ background: preset.accentColor }}
                  />
                  <span className="preset-badge">{preset.badge}</span>
                </div>
                <span className="preset-name">{preset.name}</span>
              </button>
            );
          })}
        </div>

        <div className="preset-desc">{activeRecipe.description}</div>

        {activeRecipe.id === 'photorealistic' && (
          <div className="finish-panel">
            <div className="finish-label">Finition Photoréaliste</div>
            <div
              className="finish-seg"
              role="group"
              aria-label="Finition Photoréaliste"
            >
              <button
                type="button"
                className={`finish-btn ${
                  photorealFinish === 'hyperreal' ? 'active' : ''
                }`}
                onClick={() => onChangePhotorealFinish('hyperreal')}
              >
                <span className="finish-title">Hyperréaliste</span>
                <span className="finish-sub">Netteté max</span>
              </button>
              <button
                type="button"
                className={`finish-btn ${
                  photorealFinish === 'painterly-fine' ? 'active' : ''
                }`}
                onClick={() => onChangePhotorealFinish('painterly-fine')}
              >
                <span className="finish-title">Pictural fin</span>
                <span className="finish-sub">Touche visible</span>
              </button>
            </div>
          </div>
        )}

        {activeRecipe.id === 'manga' && (
          <div className="finish-panel">
            <div className="finish-label">Style Manga</div>
            <div className="finish-seg" role="group" aria-label="Style Manga">
              <button
                type="button"
                className={`finish-btn ${mangaFinish === 'bw' ? 'active' : ''}`}
                onClick={() => onChangeMangaFinish('bw')}
              >
                <span className="finish-title">Noir &amp; Blanc</span>
                <span className="finish-sub">Trames &amp; G-Pen</span>
              </button>
              <button
                type="button"
                className={`finish-btn ${mangaFinish === 'color' ? 'active' : ''}`}
                onClick={() => onChangeMangaFinish('color')}
              >
                <span className="finish-title">Couleur</span>
                <span className="finish-sub">Vif &amp; Cel-shading</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="section-block">
        <div className="section-header">
          <span>Réalisme & Détail</span>
        </div>

        <div className="control-card">
          <div className="slider-row">
            <div className="slider-label-row">
              <span>Degré de réalisme</span>
              <span className="slider-val">{settings.realism} / 10</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={settings.realism}
              onChange={(e) =>
                onUpdateSettings({ realism: Number(e.target.value) })
              }
            />
            <div className="slider-extremes">
              <span>Stylisé / Libre</span>
              <span>Photoréaliste</span>
            </div>
          </div>

          <div className="slider-row">
            <div className="slider-label-row">
              <span>Niveau de détail</span>
              <span className="slider-val">{settings.detail} / 10</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={settings.detail}
              onChange={(e) =>
                onUpdateSettings({ detail: Number(e.target.value) })
              }
            />
            <div className="slider-extremes">
              <span>Épuré</span>
              <span>Micro-détails</span>
            </div>
          </div>
        </div>
      </div>

      <div className="section-block">
        <div className="section-header">
          <span>Support & Papier</span>
        </div>

        <div className="control-card">
          <label className="mini-label">
            Texture du support
            <select
              className="field-select"
              value={settings.substrate}
              onChange={(e) =>
                onUpdateSettings({ substrate: e.target.value as SubstrateId })
              }
            >
              {(Object.keys(SUBSTRATE_INFO) as SubstrateId[]).map((subId) => (
                <option key={subId} value={subId}>
                  {SUBSTRATE_INFO[subId].label}
                </option>
              ))}
            </select>
          </label>

          <div className="mini-label">
            Teinte du papier / toile
            <div className="swatch-row">
              {PAPER_SWATCHES.map((sw) => (
                <button
                  key={sw.label}
                  type="button"
                  title={sw.label}
                  className={`swatch-btn ${
                    isColorMatch(sw.color, settings.paperColor) ? 'active' : ''
                  }`}
                  style={{
                    background: `rgb(${sw.color[0]}, ${sw.color[1]}, ${sw.color[2]})`,
                  }}
                  onClick={() => onUpdateSettings({ paperColor: [...sw.color] })}
                />
              ))}

              <label
                className="color-picker-wrap"
                title="Couleur personnalisée du papier"
                style={{ background: paperHex }}
              >
                <input
                  type="color"
                  aria-label="Couleur personnalisée du papier"
                  className="color-picker-input"
                  value={paperHex}
                  onChange={(e) => {
                    const rgb = hexToRgb(e.target.value);
                    if (rgb) onUpdateSettings({ paperColor: rgb });
                  }}
                />
              </label>
            </div>
          </div>

          <div className="slider-row">
            <div className="slider-label-row">
              <span>Intensité du grain</span>
              <span className="slider-val">
                {Math.round(settings.grainIntensity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1.4}
              step={0.05}
              value={settings.grainIntensity}
              onChange={(e) =>
                onUpdateSettings({ grainIntensity: Number(e.target.value) })
              }
            />
          </div>
        </div>
      </div>

      <div className="section-block">
        <button
          type="button"
          className="pass-adv-toggle"
          style={{ width: '100%', justifyContent: 'space-between', padding: '4px 2px' }}
          onClick={() => setPrepOpen((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <SlidersHorizontal size={12} />
            Préparation source (Crop &amp; Tonalité)
          </span>
          {prepOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        {prepOpen && (
          <div className="control-card">
            <label className="mini-label">
              Recadrage centré
              <select
                className="field-select"
                value={sourceAdjustments.cropPreset}
                onChange={(e) =>
                  onUpdateAdjustments({
                    cropPreset: e.target.value as CropAspectPreset,
                  })
                }
              >
                <option value="original">Original (sans recadrage)</option>
                <option value="1:1">Carré (1:1)</option>
                <option value="4:3">Paysage (4:3)</option>
                <option value="3:4">Portrait (3:4)</option>
                <option value="16:9">Cinéma (16:9)</option>
              </select>
            </label>

            <div className="slider-row">
              <div className="slider-label-row">
                <span>Luminosité source</span>
                <span className="slider-val">
                  {sourceAdjustments.brightness > 0
                    ? `+${sourceAdjustments.brightness}`
                    : sourceAdjustments.brightness}
                </span>
              </div>
              <input
                type="range"
                min={-40}
                max={40}
                step={2}
                value={sourceAdjustments.brightness}
                onChange={(e) =>
                  onUpdateAdjustments({ brightness: Number(e.target.value) })
                }
              />
            </div>

            <div className="slider-row">
              <div className="slider-label-row">
                <span>Contraste source</span>
                <span className="slider-val">
                  {Math.round(sourceAdjustments.contrast * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={1.6}
                step={0.05}
                value={sourceAdjustments.contrast}
                onChange={(e) =>
                  onUpdateAdjustments({ contrast: Number(e.target.value) })
                }
              />
            </div>

            <div className="slider-row">
              <div className="slider-label-row">
                <span>Saturation source</span>
                <span className="slider-val">
                  {Math.round(sourceAdjustments.saturation * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.6}
                step={0.05}
                value={sourceAdjustments.saturation}
                onChange={(e) =>
                  onUpdateAdjustments({ saturation: Number(e.target.value) })
                }
              />
            </div>

            <button
              type="button"
              className="btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={onResetAdjustments}
            >
              Réinitialiser l’image source
            </button>
          </div>
        )}
      </div>

      <div className="section-block">
        <div className="section-header">
          <span>Couleurs & Reproductibilité</span>
        </div>

        <div className="control-card">
          <label className="mini-label">
            Palette chromatique
            <select
              className="field-select"
              value={settings.paletteMode}
              onChange={(e) =>
                onUpdateSettings({ paletteMode: e.target.value as PaletteMode })
              }
            >
              {PALETTE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {supportsColorToggle && (
            <button
              type="button"
              className="quick-toggle-pill"
              onClick={() =>
                onUpdateSettings({
                  paletteMode:
                    settings.paletteMode === 'faithful'
                      ? activeRecipe.paletteMode
                      : 'faithful',
                })
              }
            >
              <Palette size={12} />
              {settings.paletteMode === 'faithful'
                ? 'Revenir au monochrome'
                : activeRecipe.id === 'stipple-engraving'
                ? 'Passer en Pointillisme couleur'
                : 'Passer en Crayons de couleur'}
            </button>
          )}

          <div className="mini-label">
            Graine aléatoire (Seed)
            <div className="seed-row">
              <input
                type="number"
                className="field-input"
                value={settings.seed}
                onChange={(e) =>
                  onUpdateSettings({ seed: Math.max(1, Number(e.target.value) || 1) })
                }
              />
              <button
                type="button"
                className="btn"
                title="Nouvelle graine aléatoire"
                onClick={() =>
                  onUpdateSettings({
                    seed: Math.floor(1000 + Math.random() * 90000),
                  })
                }
              >
                <Dices size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
