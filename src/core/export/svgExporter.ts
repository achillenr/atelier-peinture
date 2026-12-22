import { rgbToHex } from '../color/color';
import type { PassConfig, StrokeRecord } from '../types';

/**
 * Converts recorded painting strokes into a clean layered SVG document
 * grouped by recipe pass (<g id="pass-N">) using smooth quadratic Bézier curves.
 */
export function exportStrokesToSvg(
  width: number,
  height: number,
  paperColor: [number, number, number],
  passes: PassConfig[],
  records: StrokeRecord[]
): string {
  const bgHex = rgbToHex(paperColor[0], paperColor[1], paperColor[2]);
  const grouped = new Map<number, StrokeRecord[]>();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    let list = grouped.get(rec.passIndex);
    if (!list) {
      list = [];
      grouped.set(rec.passIndex, list);
    }
    list.push(rec);
  }

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
  );
  lines.push(`  <rect width="${width}" height="${height}" fill="${bgHex}" />`);

  const enabledPasses = passes.filter((p) => p.enabled);
  const sortedIndices = Array.from(grouped.keys()).sort((a, b) => a - b);

  for (const passIdx of sortedIndices) {
    const passInfo = enabledPasses[passIdx];
    const passName = escapeXml(passInfo ? passInfo.name : `Passe ${passIdx + 1}`);
    const toolId = escapeXml(passInfo ? passInfo.toolId : 'unknown');
    const items = grouped.get(passIdx) ?? [];

    lines.push(
      `  <g id="pass-${passIdx + 1}" data-name="${passName}" data-tool="${toolId}">`
    );

    for (let i = 0; i < items.length; i++) {
      const r = items[i];
      const op = r.opacity.toFixed(2);
      if (r.isDot || r.points.length <= 1) {
        const [cx, cy] = r.points[0] ?? [0, 0];
        lines.push(
          `    <circle cx="${cx}" cy="${cy}" r="${r.radius}" fill="${r.color}" fill-opacity="${op}" />`
        );
      } else {
        const dStr = buildSmoothPathD(r.points);
        const strokeWidth = (r.radius * 2).toFixed(2);
        lines.push(
          `    <path d="${dStr}" stroke="${r.color}" stroke-width="${strokeWidth}" stroke-opacity="${op}" stroke-linecap="round" stroke-linejoin="round" fill="none" />`
        );
      }
    }

    lines.push('  </g>');
  }

  lines.push('</svg>');
  return lines.join('\n');
}

function buildSmoothPathD(pts: Array<[number, number]>): string {
  if (pts.length === 2) {
    return `M${pts[0][0]} ${pts[0][1]} L${pts[1][0]} ${pts[1][1]}`;
  }

  const parts: string[] = [`M${pts[0][0]} ${pts[0][1]}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = Number(((pts[i][0] + pts[i + 1][0]) * 0.5).toFixed(1));
    const midY = Number(((pts[i][1] + pts[i + 1][1]) * 0.5).toFixed(1));
    parts.push(`Q${pts[i][0]} ${pts[i][1]} ${midX} ${midY}`);
  }
  const last = pts[pts.length - 1];
  parts.push(`L${last[0]} ${last[1]}`);
  return parts.join(' ');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
