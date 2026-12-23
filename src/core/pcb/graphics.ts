/**
 * FLOZ ECA - Graphic primitives of footprints and boards as stroked polylines
 *
 * Rectangles, circles and texts are positioned by their centre. Angles are in degrees, measured in
 * the same direction as canvas angles (clockwise on screen, Y down).
 */

import { FootprintGraphicShape, Point2D } from '../types';

export interface GraphicStroke {
  points: Point2D[];
  closed: boolean;
  width: number;
}

const DEFAULT_STROKE = 0.12;

export function arcPoints(cx: number, cy: number, r: number, startDeg: number, endDeg: number): Point2D[] {
  let sweep = endDeg - startDeg;
  while (sweep <= 0) sweep += 360;
  const steps = Math.max(4, Math.ceil(sweep / 10));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((startDeg + (sweep * i) / steps) * Math.PI) / 180;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

/** Local-coordinate strokes of a shape. Text has no stroke outline here and returns nothing. */
export function shapeStrokes(s: FootprintGraphicShape): GraphicStroke[] {
  const width = s.strokeWidth || DEFAULT_STROKE;
  const x = s.x || 0;
  const y = s.y || 0;
  switch (s.type) {
    case 'line':
      return s.points && s.points.length >= 2 ? [{ points: s.points, closed: false, width }] : [];
    case 'polygon':
      return s.points && s.points.length >= 2 ? [{ points: s.points, closed: true, width }] : [];
    case 'rect': {
      const w = (s.width || 0) / 2;
      const h = (s.height || 0) / 2;
      if (w <= 0 || h <= 0) return [];
      return [
        {
          points: [
            { x: x - w, y: y - h },
            { x: x + w, y: y - h },
            { x: x + w, y: y + h },
            { x: x - w, y: y + h },
          ],
          closed: true,
          width,
        },
      ];
    }
    case 'circle':
      return s.radius ? [{ points: arcPoints(x, y, s.radius, 0, 360).slice(0, -1), closed: true, width }] : [];
    case 'arc':
      if (s.points && s.points.length >= 2) return [{ points: s.points, closed: false, width }];
      return s.radius ? [{ points: arcPoints(x, y, s.radius, s.startAngle || 0, s.endAngle ?? 360), closed: false, width }] : [];
    default:
      return [];
  }
}

/** Individual segments of a stroke */
export function strokeSegments(stroke: GraphicStroke): Array<[Point2D, Point2D]> {
  const out: Array<[Point2D, Point2D]> = [];
  for (let i = 0; i + 1 < stroke.points.length; i++) out.push([stroke.points[i], stroke.points[i + 1]]);
  if (stroke.closed && stroke.points.length > 2) out.push([stroke.points[stroke.points.length - 1], stroke.points[0]]);
  return out;
}
