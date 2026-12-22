import type {
  MasterSettings,
  PlaybackSpeed,
  RenderProgress,
  SourceClassification,
  DetectedSourceKind,
  StrokePoint,
  StyleRecipe,
  ToolId,
} from '../core/types';

export type WorkerRequest =
  | {
      type: 'START';
      runId: number;
      imageId: string;
      width: number;
      height: number;
      rgbaBuffer: ArrayBuffer;
      focusMaskBuffer?: ArrayBuffer;
      recipe: StyleRecipe;
      settings: MasterSettings;
      speed: PlaybackSpeed;
    }
  | {
      type: 'APPLY_MANUAL_STROKE';
      runId: number;
      toolId: ToolId;
      points: StrokePoint[];
      radius: number;
      color: [number, number, number];
      opacity: number;
    }
  | {
      type: 'PAUSE';
      runId: number;
    }
  | {
      type: 'RESUME';
      runId: number;
    }
  | {
      type: 'STEP_PASS';
      runId: number;
    }
  | {
      type: 'SET_SPEED';
      speed: PlaybackSpeed;
    }
  | {
      type: 'CANCEL';
      runId?: number;
    }
  | {
      type: 'REQUEST_SVG';
      runId: number;
    };

export type WorkerResponse =
  | {
      type: 'ANALYZING';
      runId: number;
    }
  | {
      type: 'ANALYSIS_READY';
      runId: number;
      classification: SourceClassification;
      effectiveKind: DetectedSourceKind;
    }
  | {
      type: 'FRAME';
      runId: number;
      width: number;
      height: number;
      rgbaBuffer: ArrayBuffer;
      isFinal: boolean;
    }
  | {
      type: 'PROGRESS';
      runId: number;
      progress: RenderProgress;
    }
  | {
      type: 'PAUSED';
      runId: number;
      progress: RenderProgress;
    }
  | {
      type: 'DONE';
      runId: number;
      progress: RenderProgress;
    }
  | {
      type: 'SVG_READY';
      runId: number;
      svg: string;
    }
  | {
      type: 'ERROR';
      runId: number;
      message: string;
    };
