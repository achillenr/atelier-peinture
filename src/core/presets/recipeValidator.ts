import { SUBSTRATE_INFO } from '../substrate/paper';
import { TOOL_REGISTRY } from '../tools';
import type {
  MasterSettings,
  PaletteMode,
  PassConfig,
  PassMode,
  SourceMode,
  StyleRecipe,
  SubstrateId,
  ToolId,
} from '../types';
import { cloneStyleRecipe, getPresetById, STYLE_PRESETS } from './presets';

const VALID_MODES = new Set<PassMode>([
  'fill',
  'guided',
  'detail',
  'smudge',
  'hatch',
  'contour',
  'stipple',
  'screentone',
  'engraving',
]);

const VALID_PALETTES = new Set<PaletteMode>([
  'faithful',
  'graphite',
  'charcoal',
  'sanguine-chalk',
  'sepia',
  'limited-12',
  'limited-24',
]);

const VALID_SOURCE_MODES = new Set<SourceMode>(['auto', 'photo', 'illustration']);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return val < min ? min : val > max ? max : val;
}

function sanitizePaperColor(
  raw: unknown,
  fallback: [number, number, number]
): [number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 3) return [...fallback];
  return [
    Math.round(clampNum(raw[0], 0, 255, fallback[0])),
    Math.round(clampNum(raw[1], 0, 255, fallback[1])),
    Math.round(clampNum(raw[2], 0, 255, fallback[2])),
  ];
}

function validatePass(raw: unknown, index: number): PassConfig {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`La couche #${index + 1} n'est pas un objet valide.`);
  }
  const p = raw as Record<string, unknown>;
  if (typeof p.toolId !== 'string' || !(p.toolId in TOOL_REGISTRY)) {
    throw new Error(
      `Outil inconnu "${String(p.toolId)}" dans la couche #${index + 1}.`
    );
  }
  if (typeof p.mode !== 'string' || !VALID_MODES.has(p.mode as PassMode)) {
    throw new Error(
      `Mode de passe invalide "${String(p.mode)}" dans la couche #${index + 1}.`
    );
  }

  const minRadius = clampNum(p.minRadius, 0.5, 40, 3);
  const maxRadius = clampNum(p.maxRadius, minRadius, 60, Math.max(minRadius, 8));

  return {
    id: typeof p.id === 'string' && p.id.trim() ? p.id : `imported-${index + 1}`,
    name:
      typeof p.name === 'string' && p.name.trim()
        ? p.name.trim().slice(0, 64)
        : `Couche ${index + 1}`,
    enabled: typeof p.enabled === 'boolean' ? p.enabled : true,
    toolId: p.toolId as ToolId,
    mode: p.mode as PassMode,
    minRadius,
    maxRadius,
    opacity: clampNum(p.opacity, 0.05, 1, 0.7),
    lengthScale: clampNum(p.lengthScale, 0.3, 2.5, 1.0),
    curvature: clampNum(p.curvature, 0, 1, 0.8),
    errorThreshold: clampNum(p.errorThreshold, 0.5, 30, 5),
    maxStrokes: Math.round(clampNum(p.maxStrokes, 50, 80000, 3000)),
    colorJitter: clampNum(p.colorJitter, 0, 0.8, 0.1),
    angleJitter: clampNum(p.angleJitter, 0, 1.0, 0.1),
    smudge: clampNum(p.smudge, 0, 1, 0),
    toothStrength: clampNum(p.toothStrength, 0, 1, 0.5),
    saliencyWeight: clampNum(p.saliencyWeight, 0, 1, 0.5),
    spacing: clampNum(p.spacing, 0.4, 2.2, 0.85),
    chiselAngle:
      typeof p.chiselAngle === 'number' && Number.isFinite(p.chiselAngle)
        ? clampNum(p.chiselAngle, -Math.PI, Math.PI, 0.6)
        : undefined,
    highlightOnly: typeof p.highlightOnly === 'boolean' ? p.highlightOnly : undefined,
    shadowOnly: typeof p.shadowOnly === 'boolean' ? p.shadowOnly : undefined,
    edgeProtection:
      typeof p.edgeProtection === 'number' && Number.isFinite(p.edgeProtection)
        ? clampNum(p.edgeProtection, 0, 1, 0)
        : undefined,
    vibrance:
      typeof p.vibrance === 'number' && Number.isFinite(p.vibrance)
        ? clampNum(p.vibrance, 0, 1.2, 0)
        : undefined,
  };
}

/**
 * Validates and clamps an imported JSON recipe + optional settings object,
 * protecting the worker from unknown tools, NaNs, or extreme memory allocations.
 */
export function validateImportedRecipe(
  jsonText: string,
  fallbackSettings: MasterSettings
): { recipe: StyleRecipe; settings: MasterSettings } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Fichier JSON illisible ou syntaxiquement invalide.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Le JSON importé doit contenir un objet recette.');
  }

  const root = parsed as Record<string, unknown>;
  const rawRecipe = (root.recipe && typeof root.recipe === 'object'
    ? root.recipe
    : root) as Record<string, unknown>;

  if (!Array.isArray(rawRecipe.passes) || rawRecipe.passes.length === 0) {
    throw new Error('La recette doit contenir au moins une couche dans "passes".');
  }

  const validatedPasses = rawRecipe.passes.map((p, idx) => validatePass(p, idx));
  const knownId =
    typeof rawRecipe.id === 'string' &&
    STYLE_PRESETS.some((p) => p.id === rawRecipe.id);
  const base = cloneStyleRecipe(
    getPresetById(knownId ? (rawRecipe.id as string) : 'oil-impressionist')
  );

  const substrateCandidate = rawRecipe.substrate;
  const substrate: SubstrateId =
    typeof substrateCandidate === 'string' && substrateCandidate in SUBSTRATE_INFO
      ? (substrateCandidate as SubstrateId)
      : base.substrate;

  const paletteCandidate = rawRecipe.paletteMode;
  const paletteMode: PaletteMode =
    typeof paletteCandidate === 'string' &&
    VALID_PALETTES.has(paletteCandidate as PaletteMode)
      ? (paletteCandidate as PaletteMode)
      : base.paletteMode;

  const recipe: StyleRecipe = {
    ...base,
    id: typeof rawRecipe.id === 'string' && rawRecipe.id.trim() ? rawRecipe.id : base.id,
    name:
      typeof rawRecipe.name === 'string' && rawRecipe.name.trim()
        ? rawRecipe.name.trim().slice(0, 64)
        : base.name,
    description:
      typeof rawRecipe.description === 'string'
        ? rawRecipe.description.slice(0, 320)
        : base.description,
    substrate,
    paperColor: sanitizePaperColor(rawRecipe.paperColor, base.paperColor),
    grainIntensity: clampNum(rawRecipe.grainIntensity, 0, 1.4, base.grainIntensity),
    paletteMode,
    defaultRealism: Math.round(
      clampNum(rawRecipe.defaultRealism, 1, 10, base.defaultRealism)
    ),
    defaultDetail: Math.round(
      clampNum(rawRecipe.defaultDetail, 1, 10, base.defaultDetail)
    ),
    defaultExpressiveness: Math.round(
      clampNum(rawRecipe.defaultExpressiveness, 0, 10, base.defaultExpressiveness)
    ),
    recommendedMaxStrokes:
      typeof rawRecipe.recommendedMaxStrokes === 'number' &&
      Number.isFinite(rawRecipe.recommendedMaxStrokes)
        ? Math.round(clampNum(rawRecipe.recommendedMaxStrokes, 1000, 200000, 40000))
        : base.recommendedMaxStrokes,
    passes: validatedPasses,
  };

  const rawSettings =
    root.settings && typeof root.settings === 'object'
      ? (root.settings as Record<string, unknown>)
      : null;

  const settings: MasterSettings = rawSettings
    ? {
        realism: Math.round(
          clampNum(rawSettings.realism, 1, 10, recipe.defaultRealism)
        ),
        detail: Math.round(clampNum(rawSettings.detail, 1, 10, recipe.defaultDetail)),
        expressiveness: Math.round(
          clampNum(rawSettings.expressiveness, 0, 10, recipe.defaultExpressiveness)
        ),
        grainIntensity: clampNum(
          rawSettings.grainIntensity,
          0,
          1.4,
          recipe.grainIntensity
        ),
        substrate:
          typeof rawSettings.substrate === 'string' &&
          rawSettings.substrate in SUBSTRATE_INFO
            ? (rawSettings.substrate as SubstrateId)
            : recipe.substrate,
        paperColor: sanitizePaperColor(rawSettings.paperColor, recipe.paperColor),
        paletteMode:
          typeof rawSettings.paletteMode === 'string' &&
          VALID_PALETTES.has(rawSettings.paletteMode as PaletteMode)
            ? (rawSettings.paletteMode as PaletteMode)
            : recipe.paletteMode,
        sourceMode:
          typeof rawSettings.sourceMode === 'string' &&
          VALID_SOURCE_MODES.has(rawSettings.sourceMode as SourceMode)
            ? (rawSettings.sourceMode as SourceMode)
            : fallbackSettings.sourceMode,
        workResolution: Math.round(
          clampNum(rawSettings.workResolution, 320, 3200, fallbackSettings.workResolution)
        ),
        useNativeResolution:
          typeof rawSettings.useNativeResolution === 'boolean'
            ? rawSettings.useNativeResolution
            : undefined,
        maxTotalStrokes: Math.round(
          clampNum(rawSettings.maxTotalStrokes, 1000, 200000, fallbackSettings.maxTotalStrokes)
        ),
        seed: Math.max(
          1,
          Math.round(clampNum(rawSettings.seed, 1, 999999999, fallbackSettings.seed))
        ),
      }
    : {
        ...fallbackSettings,
        realism: recipe.defaultRealism,
        detail: recipe.defaultDetail,
        expressiveness: recipe.defaultExpressiveness,
        substrate: recipe.substrate,
        paperColor: [...recipe.paperColor],
        grainIntensity: recipe.grainIntensity,
        paletteMode: recipe.paletteMode,
      };

  return { recipe, settings };
}
