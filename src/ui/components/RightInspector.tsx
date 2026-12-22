import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FileJson,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { TOOL_LIST } from '../../core/tools';
import type { SavedCustomStyle } from '../App';
import type {
  MasterSettings,
  PassConfig,
  PassMode,
  StyleRecipe,
  ToolId,
} from '../../core/types';

interface RightInspectorProps {
  recipe: StyleRecipe;
  settings: MasterSettings;
  soloPassId: string | null;
  savedStyles: SavedCustomStyle[];
  onUpdateRecipe: (next: StyleRecipe) => void;
  onResetRecipe: () => void;
  onToggleSoloPass: (passId: string) => void;
  onUpdateSettings: (patch: Partial<MasterSettings>) => void;
  onSaveCustomStyle: (name: string) => void;
  onLoadCustomStyle: (entry: SavedCustomStyle) => void;
  onDeleteCustomStyle: (id: string) => void;
  onExportJson: () => void;
  onImportJson: (jsonText: string) => void;
}

const PASS_MODES: Array<{ value: PassMode; label: string }> = [
  { value: 'fill', label: 'Ébauche / Aplat' },
  { value: 'guided', label: 'Guidé par formes' },
  { value: 'detail', label: 'Micro-détails (ΔE)' },
  { value: 'smudge', label: 'Estompage / Fondu' },
  { value: 'hatch', label: 'Hachures directionnelles' },
  { value: 'contour', label: 'Contours / Encrage' },
  { value: 'stipple', label: 'Pointillisme' },
  { value: 'screentone', label: 'Trames manga (screentone)' },
  { value: 'engraving', label: 'Gravure taille-douce' },
];

const RESOLUTION_OPTIONS = [640, 960, 1280, 1600];

export const RightInspector: React.FC<RightInspectorProps> = ({
  recipe,
  settings,
  soloPassId,
  savedStyles,
  onUpdateRecipe,
  onResetRecipe,
  onToggleSoloPass,
  onUpdateSettings,
  onSaveCustomStyle,
  onLoadCustomStyle,
  onDeleteCustomStyle,
  onExportJson,
  onImportJson,
}) => {
  const [tab, setTab] = useState<'recipe' | 'advanced'>('recipe');
  const [expandedPasses, setExpandedPasses] = useState<Record<string, boolean>>({});
  const [customStyleName, setCustomStyleName] = useState('');
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const togglePassAdv = (id: string) => {
    setExpandedPasses((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updatePass = (index: number, patch: Partial<PassConfig>) => {
    const nextPasses = recipe.passes.map((p, idx) =>
      idx === index ? { ...p, ...patch } : p
    );
    onUpdateRecipe({ ...recipe, passes: nextPasses });
  };

  const movePass = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= recipe.passes.length) return;
    const next = [...recipe.passes];
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    onUpdateRecipe({ ...recipe, passes: next });
  };

  const duplicatePass = (index: number) => {
    const src = recipe.passes[index];
    const copy: PassConfig = {
      ...src,
      id: `${src.id}-copy-${Date.now()}`,
      name: `${src.name} (copie)`,
    };
    const next = [...recipe.passes];
    next.splice(index + 1, 0, copy);
    onUpdateRecipe({ ...recipe, passes: next });
  };

  const deletePass = (index: number) => {
    if (recipe.passes.length <= 1) return;
    const next = recipe.passes.filter((_, i) => i !== index);
    onUpdateRecipe({ ...recipe, passes: next });
  };

  const addPass = () => {
    const newPass: PassConfig = {
      id: `custom-${Date.now()}`,
      name: `Couche ${recipe.passes.length + 1}`,
      enabled: true,
      toolId: 'oil',
      mode: 'guided',
      minRadius: 3,
      maxRadius: 8,
      opacity: 0.7,
      lengthScale: 1.0,
      curvature: 0.8,
      errorThreshold: 5,
      maxStrokes: 3500,
      colorJitter: 0.1,
      angleJitter: 0.1,
      smudge: 0.2,
      toothStrength: 0.5,
      saliencyWeight: 0.6,
      spacing: 0.85,
    };
    onUpdateRecipe({ ...recipe, passes: [...recipe.passes, newPass] });
  };

  return (
    <aside className="side-panel right">
      <div className="tabs-bar">
        <button
          type="button"
          className={`tab-btn ${tab === 'recipe' ? 'active' : ''}`}
          onClick={() => setTab('recipe')}
        >
          Recette Multi-Outils ({recipe.passes.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'advanced' ? 'active' : ''}`}
          onClick={() => setTab('advanced')}
        >
          Avancé & JSON
        </button>
      </div>

      {tab === 'recipe' ? (
        <div className="section-block">
          <div className="section-header">
            <span>Couches de peinture / dessin</span>
            <button
              type="button"
              className="btn"
              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
              onClick={onResetRecipe}
              title="Restaurer les couches par défaut de ce preset"
            >
              <RotateCcw size={11} />
              Défaut
            </button>
          </div>

          {recipe.passes.map((pass, idx) => {
            const isAdvOpen = !!expandedPasses[pass.id];
            const chiselDeg = Math.round(((pass.chiselAngle ?? 0.6) * 180) / Math.PI);

            return (
              <div
                key={pass.id}
                className={`pass-card ${pass.enabled ? '' : 'disabled'}`}
              >
                <div className="pass-header">
                  <div className="pass-title-wrap">
                    <input
                      type="checkbox"
                      checked={pass.enabled}
                      title="Activer / désactiver la couche"
                      onChange={(e) =>
                        updatePass(idx, { enabled: e.target.checked })
                      }
                    />
                    <span
                      style={{
                        fontSize: 11.5,
                        color: 'var(--text-secondary)',
                        fontWeight: 600,
                      }}
                    >
                      {idx + 1}.
                    </span>
                    <input
                      type="text"
                      aria-label={`Nom de la couche ${idx + 1}`}
                      className="pass-name-input"
                      value={pass.name}
                      onChange={(e) =>
                        updatePass(idx, { name: e.target.value })
                      }
                    />
                  </div>

                  <div style={{ display: 'flex', gap: 2 }}>
                    <button
                      type="button"
                      className={`btn btn-icon ${soloPassId === pass.id ? 'btn-active' : ''}`}
                      style={{ width: 24, height: 24 }}
                      onClick={() => onToggleSoloPass(pass.id)}
                      title="Mode Solo : isoler uniquement cette couche"
                    >
                      <Eye size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ width: 24, height: 24 }}
                      disabled={idx === 0}
                      onClick={() => movePass(idx, -1)}
                      title="Monter la couche"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ width: 24, height: 24 }}
                      disabled={idx === recipe.passes.length - 1}
                      onClick={() => movePass(idx, 1)}
                      title="Descendre la couche"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ width: 24, height: 24 }}
                      onClick={() => duplicatePass(idx)}
                      title="Dupliquer la couche"
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ width: 24, height: 24 }}
                      disabled={recipe.passes.length <= 1}
                      onClick={() => deletePass(idx)}
                      title="Supprimer la couche"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                <div className="pass-grid-2">
                  <label className="mini-label">
                    Outil / Médium
                    <select
                      className="field-select"
                      style={{ height: 28, fontSize: 11.5 }}
                      value={pass.toolId}
                      onChange={(e) =>
                        updatePass(idx, { toolId: e.target.value as ToolId })
                      }
                    >
                      {TOOL_LIST.map((t) => (
                        <option key={t.meta.id} value={t.meta.id}>
                          {t.meta.shortName}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="mini-label">
                    Mode de passe
                    <select
                      className="field-select"
                      style={{ height: 28, fontSize: 11.5 }}
                      value={pass.mode}
                      onChange={(e) =>
                        updatePass(idx, { mode: e.target.value as PassMode })
                      }
                    >
                      {PASS_MODES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="pass-grid-2">
                  <div className="slider-row">
                    <div className="slider-label-row" style={{ fontSize: 11 }}>
                      <span>Rayon min</span>
                      <span className="slider-val">{pass.minRadius.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={25}
                      step={0.05}
                      value={pass.minRadius}
                      onChange={(e) =>
                        updatePass(idx, {
                          minRadius: Number(e.target.value),
                          maxRadius: Math.max(
                            Number(e.target.value),
                            pass.maxRadius
                          ),
                        })
                      }
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-label-row" style={{ fontSize: 11 }}>
                      <span>Rayon max</span>
                      <span className="slider-val">{pass.maxRadius.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={48}
                      step={0.5}
                      value={pass.maxRadius}
                      onChange={(e) =>
                        updatePass(idx, {
                          maxRadius: Math.max(
                            pass.minRadius,
                            Number(e.target.value)
                          ),
                        })
                      }
                    />
                  </div>
                </div>

                <div className="pass-grid-2">
                  <div className="slider-row">
                    <div className="slider-label-row" style={{ fontSize: 11 }}>
                      <span>Opacité</span>
                      <span className="slider-val">
                        {Math.round(pass.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={pass.opacity}
                      onChange={(e) =>
                        updatePass(idx, { opacity: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-label-row" style={{ fontSize: 11 }}>
                      <span>Estompage</span>
                      <span className="slider-val">
                        {Math.round(pass.smudge * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={pass.smudge}
                      onChange={(e) =>
                        updatePass(idx, { smudge: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>

                <div className="pass-grid-2">
                  <div className="slider-row">
                    <div className="slider-label-row" style={{ fontSize: 11 }}>
                      <span>Accroche grain</span>
                      <span className="slider-val">
                        {Math.round(pass.toothStrength * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={pass.toothStrength}
                      onChange={(e) =>
                        updatePass(idx, { toothStrength: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="slider-row">
                    <div className="slider-label-row" style={{ fontSize: 11 }}>
                      <span>Seuil ΔE</span>
                      <span className="slider-val">{pass.errorThreshold}</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={18}
                      step={0.5}
                      value={pass.errorThreshold}
                      onChange={(e) =>
                        updatePass(idx, { errorThreshold: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>

                <button
                  type="button"
                  className="pass-adv-toggle"
                  onClick={() => togglePassAdv(pass.id)}
                >
                  <span>Options avancées (courbe, jitter, budget…)</span>
                  {isAdvOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>

                {isAdvOpen && (
                  <div className="pass-adv-panel">
                    <div className="pass-grid-2">
                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Longueur</span>
                          <span className="slider-val">{pass.lengthScale.toFixed(2)}×</span>
                        </div>
                        <input
                          type="range"
                          min={0.3}
                          max={2.5}
                          step={0.05}
                          value={pass.lengthScale}
                          onChange={(e) =>
                            updatePass(idx, { lengthScale: Number(e.target.value) })
                          }
                        />
                      </div>

                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Courbure</span>
                          <span className="slider-val">
                            {Math.round(pass.curvature * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={pass.curvature}
                          onChange={(e) =>
                            updatePass(idx, { curvature: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    <div className="pass-grid-2">
                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Espacement</span>
                          <span className="slider-val">{pass.spacing.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          min={0.4}
                          max={2.2}
                          step={0.05}
                          value={pass.spacing}
                          onChange={(e) =>
                            updatePass(idx, { spacing: Number(e.target.value) })
                          }
                        />
                      </div>

                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Budget couches</span>
                          <span className="slider-val">
                            {pass.maxStrokes.toLocaleString('fr-FR')}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={200}
                          max={50000}
                          step={500}
                          value={pass.maxStrokes}
                          onChange={(e) =>
                            updatePass(idx, { maxStrokes: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    <div className="pass-grid-2">
                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Protection bords</span>
                          <span className="slider-val">
                            {Math.round((pass.edgeProtection ?? 0) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={pass.edgeProtection ?? 0}
                          onChange={(e) =>
                            updatePass(idx, { edgeProtection: Number(e.target.value) })
                          }
                        />
                      </div>

                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Éclat / Vibrance</span>
                          <span className="slider-val">
                            {Math.round((pass.vibrance ?? 0) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={pass.vibrance ?? 0}
                          onChange={(e) =>
                            updatePass(idx, { vibrance: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    <div className="pass-grid-2">
                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Jitter couleur</span>
                          <span className="slider-val">
                            {Math.round(pass.colorJitter * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={0.8}
                          step={0.02}
                          value={pass.colorJitter}
                          onChange={(e) =>
                            updatePass(idx, { colorJitter: Number(e.target.value) })
                          }
                        />
                      </div>

                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Jitter angle</span>
                          <span className="slider-val">
                            {Math.round(pass.angleJitter * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1.0}
                          step={0.02}
                          value={pass.angleJitter}
                          onChange={(e) =>
                            updatePass(idx, { angleJitter: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    {pass.toolId === 'marker' && (
                      <div className="slider-row">
                        <div className="slider-label-row" style={{ fontSize: 11 }}>
                          <span>Angle pointe biseautée</span>
                          <span className="slider-val">{chiselDeg}°</span>
                        </div>
                        <input
                          type="range"
                          min={-90}
                          max={90}
                          step={5}
                          value={chiselDeg}
                          onChange={(e) =>
                            updatePass(idx, {
                              chiselAngle: (Number(e.target.value) * Math.PI) / 180,
                            })
                          }
                        />
                      </div>
                    )}

                    <label className="checkbox-inline">
                      <input
                        type="checkbox"
                        checked={!!pass.highlightOnly}
                        onChange={(e) =>
                          updatePass(idx, { highlightOnly: e.target.checked })
                        }
                      />
                      <span>Rehauts hautes lumières uniquement</span>
                    </label>

                    <label className="checkbox-inline">
                      <input
                        type="checkbox"
                        checked={!!pass.shadowOnly}
                        onChange={(e) =>
                          updatePass(idx, { shadowOnly: e.target.checked })
                        }
                      />
                      <span>Ombres profondes uniquement</span>
                    </label>
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            className="btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={addPass}
          >
            <Plus size={14} />
            Ajouter une couche d’outil
          </button>
        </div>
      ) : (
        <div className="section-block">
          <div className="section-header">
            <span>Paramètres globaux du moteur</span>
          </div>

          <div className="control-card">
            <div className="slider-row">
              <div className="slider-label-row">
                <span>Expressivité / Chaos</span>
                <span className="slider-val">{settings.expressiveness} / 10</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                step={1}
                value={settings.expressiveness}
                onChange={(e) =>
                  onUpdateSettings({ expressiveness: Number(e.target.value) })
                }
              />
              <div className="slider-extremes">
                <span>Discipliné</span>
                <span>Gestuel / Jitter</span>
              </div>
            </div>

            <label className="mini-label">
              Résolution de travail (côté long)
              <select
                className="field-select"
                value={
                  settings.useNativeResolution
                    ? 'native'
                    : String(settings.workResolution)
                }
                onChange={(e) => {
                  if (e.target.value === 'native') {
                    onUpdateSettings({ useNativeResolution: true });
                  } else {
                    onUpdateSettings({
                      useNativeResolution: false,
                      workResolution: Number(e.target.value),
                    });
                  }
                }}
              >
                {RESOLUTION_OPTIONS.map((res) => (
                  <option key={res} value={String(res)}>
                    {res} px{' '}
                    {res === 960 ? '(Équilibré)' : res >= 1280 ? '(HD)' : '(Rapide)'}
                  </option>
                ))}
                <option value="native">Native (max 3200 px)</option>
              </select>
            </label>

            <div className="slider-row">
              <div className="slider-label-row">
                <span>Budget max de touches</span>
                <span className="slider-val">
                  {settings.maxTotalStrokes.toLocaleString('fr-FR')}
                </span>
              </div>
              <input
                type="range"
                min={2000}
                max={160000}
                step={1000}
                value={settings.maxTotalStrokes}
                onChange={(e) =>
                  onUpdateSettings({ maxTotalStrokes: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="section-header">
            <span>Bibliothèque personnelle</span>
          </div>

          <div className="control-card">
            <div className="seed-row">
              <input
                type="text"
                className="field-input"
                placeholder={`Nom (ex: ${recipe.name} Perso)`}
                value={customStyleName}
                onChange={(e) => setCustomStyleName(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary"
                title="Sauvegarder ce style dans le navigateur"
                onClick={() => {
                  onSaveCustomStyle(customStyleName);
                  setCustomStyleName('');
                }}
              >
                <BookmarkPlus size={14} />
              </button>
            </div>

            {savedStyles.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Aucun style personnel sauvegardé pour l’instant.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {savedStyles.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      padding: '4px 6px',
                      borderRadius: 6,
                      background: 'var(--bg-input)',
                    }}
                  >
                    <button
                      type="button"
                      className="btn"
                      style={{
                        flex: 1,
                        justifyContent: 'flex-start',
                        border: 'none',
                        background: 'transparent',
                        padding: '2px 4px',
                        fontSize: 11.5,
                      }}
                      onClick={() => onLoadCustomStyle(item)}
                    >
                      {item.name}
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ width: 22, height: 22 }}
                      title="Supprimer ce style"
                      onClick={() => onDeleteCustomStyle(item.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="section-header">
            <span>Recette JSON</span>
          </div>

          <div className="control-card">
            <input
              ref={jsonInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const text = await file.text();
                  onImportJson(text);
                }
                e.target.value = '';
              }}
            />

            <button
              type="button"
              className="btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={onExportJson}
            >
              <FileJson size={14} />
              Exporter la recette (.json)
            </button>

            <button
              type="button"
              className="btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => jsonInputRef.current?.click()}
            >
              <Upload size={14} />
              Importer une recette (.json)
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
