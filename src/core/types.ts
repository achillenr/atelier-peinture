/**
 * Shared types for Atelier Pictural core engine, worker protocol, and UI.
 * Kept strictly DOM-free so src/core runs identically in Web Workers and Node tests.
 */

export type ToolId =
  | 'oil'
  | 'watercolor'
  | 'pastel'
  | 'pencil'
  | 'charcoal'
  | 'marker'
  | 'ink'
  | 'airbrush'
  | 'precision'
  | 'palette-knife';

export type PhotorealFinish = 'hyperreal' | 'painterly-fine';

export type MangaFinish = 'bw' | 'color';

export type SubstrateId =
  | 'cold-press'
  | 'pastel-canson'
  | 'fine-sketch'
  | 'linen-canvas'
  | 'bristol-smooth'
  | 'toned-charcoal';

export type SourceMode = 'auto' | 'photo' | 'illustration';

export type DetectedSourceKind = 'photo' | 'illustration';

export type PaletteMode =
  | 'faithful'
  | 'graphite'
  | 'charcoal'
  | 'sanguine-chalk'
  | 'sepia'
  | 'limited-12'
  | 'limited-24';

export type PassMode =
  | 'fill'
  | 'guided'
  | 'detail'
  | 'smudge'
  | 'hatch'
  | 'contour'
  | 'stipple'
  | 'screentone'
  | 'engraving';

export type CropAspectPreset = 'original' | '1:1' | '4:3' | '3:4' | '16:9';

export interface SourceAdjustments {
  brightness: number; // -40..40
  contrast: number; // 0.6..1.6
  saturation: number; // 0..1.6
  cropPreset: CropAspectPreset;
}

export type PlaybackSpeed = 'slow' | 'normal' | 'fast' | 'turbo';

export interface PassConfig {
  id: string;
  name: string;
  enabled: boolean;
  toolId: ToolId;
  mode: PassMode;
  minRadius: number;
  maxRadius: number;
  opacity: number;
  lengthScale: number;
  curvature: number;
  errorThreshold: number;
  maxStrokes: number;
  colorJitter: number;
  angleJitter: number;
  smudge: number;
  toothStrength: number;
  saliencyWeight: number;
  spacing: number;
  chiselAngle?: number;
  highlightOnly?: boolean;
  shadowOnly?: boolean;
  edgeProtection?: number;
  vibrance?: number;
}

export interface StyleRecipe {
  id: string;
  name: string;
  description: string;
  badge: string;
  accentColor: string;
  substrate: SubstrateId;
  paperColor: [number, number, number];
  grainIntensity: number;
  paletteMode: PaletteMode;
  defaultRealism: number;
  defaultDetail: number;
  defaultExpressiveness: number;
  recommendedMaxStrokes?: number;
  passes: PassConfig[];
}

export interface MasterSettings {
  realism: number; // 1..10 (1 = very stylized, 10 = photorealistic)
  detail: number; // 1..10 (1 = minimal, 10 = micro-detail)
  expressiveness: number; // 0..10 (jitter & organic chaos)
  grainIntensity: number; // 0..1.5
  substrate: SubstrateId;
  paperColor: [number, number, number];
  paletteMode: PaletteMode;
  sourceMode: SourceMode;
  workResolution: number;
  useNativeResolution?: boolean;
  maxTotalStrokes: number;
  seed: number;
}

export interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
  angle: number;
}

export interface StrokePath {
  points: StrokePoint[];
  radius: number;
  color: [number, number, number];
  opacity: number;
  smudge: number;
  toothStrength: number;
  bristleCount?: number;
  chiselAngle?: number;
  isDot?: boolean;
  edgeProtection?: number;
}

export interface StrokeBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface StrokeRecord {
  passIndex: number;
  toolId: ToolId;
  points: Array<[number, number]>;
  radius: number;
  color: string;
  opacity: number;
  isDot?: boolean;
}

export interface SourceClassification {
  detectedKind: DetectedSourceKind;
  confidence: number;
  metrics: {
    noiseFloor: number;
    flatAreaRatio: number;
    dominantBucketRatio: number;
    sharpEdgeRatio: number;
  };
}

export interface GuidanceMaps {
  width: number;
  height: number;
  targetRgba: Uint8ClampedArray;
  labL: Float32Array;
  labA: Float32Array;
  labB: Float32Array;
  luminance: Float32Array;
  angleMap: Float32Array;
  coherenceMap: Float32Array;
  gradMag: Float32Array;
  saliencyMap: Float32Array;
  edgeMap: Float32Array;
  classification: SourceClassification;
  effectiveKind: DetectedSourceKind;
}

export interface RenderProgress {
  currentPassIndex: number;
  totalPasses: number;
  passName: string;
  toolId: ToolId;
  strokeCount: number;
  progressPct: number;
  meanDeltaE: number;
  elapsedMs: number;
}

export interface DemoImageData {
  id: string;
  name: string;
  description: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}
