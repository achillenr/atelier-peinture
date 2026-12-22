import type { ToolId } from '../types';
import type { PaintTool, ToolMetadata } from './base';
import { oilBrushTool } from './oilBrush';
import { watercolorTool } from './watercolor';
import { pastelTool } from './pastel';
import { pencilTool } from './pencil';
import { charcoalTool } from './charcoal';
import { markerTool } from './marker';
import { inkPenTool } from './inkPen';
import { airbrushTool } from './airbrush';
import { precisionBrushTool } from './precisionBrush';
import { paletteKnifeTool } from './paletteKnife';

export type { PaintTool, ToolMetadata };

export const TOOL_REGISTRY: Record<ToolId, PaintTool> = {
  oil: oilBrushTool,
  watercolor: watercolorTool,
  pastel: pastelTool,
  pencil: pencilTool,
  charcoal: charcoalTool,
  marker: markerTool,
  ink: inkPenTool,
  airbrush: airbrushTool,
  precision: precisionBrushTool,
  'palette-knife': paletteKnifeTool,
};

export const TOOL_LIST: PaintTool[] = [
  oilBrushTool,
  watercolorTool,
  pastelTool,
  pencilTool,
  charcoalTool,
  markerTool,
  inkPenTool,
  airbrushTool,
  precisionBrushTool,
  paletteKnifeTool,
];

export function getTool(id: ToolId): PaintTool {
  return TOOL_REGISTRY[id];
}
