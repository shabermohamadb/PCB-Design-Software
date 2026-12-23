/**
 * FLOZ ECA - Geometry of the finished board
 *
 * Built from the same layer data as the Gerber files, so the 3D view shows what will be made:
 * filled zones with their clearances, mask openings, silkscreen clipped to the mask and real holes.
 *
 * Board coordinates are millimetres with Y down. Here X points right, Y up and Z out of the top
 * side, with the middle of the board at the origin.
 */

import * as THREE from 'three';
import { BoundingBox2D, PCBData, PCBLayerId, Point2D } from '@core/types';
import { segmentShape, shapeToPolygon } from '@core/geometry/shapes';
import { PolygonSet, PolygonWithHoles } from '@core/geometry/polygonOps';
import { boardCopperLayers, boardHoles, footprintWorldBounds } from '@core/pcb/boardItems';
import { boardGraphics, footprintGraphics, plotLayer, PlotStroke } from '@core/pcb/layerPlot';

export const DEFAULT_THICKNESS_MM = 1.6;
/** Round shapes are drawn with this many sides */
const ARC_STEPS = 20;
/** Height of each sheet above the bare board. Larger than in reality, so that the sheets never flicker. */
const LIFT = { copper: 0.02, mask: 0.04, silkscreen: 0.055 };
/** Space around the parts when no outline has been drawn yet */
const MARGIN_WITHOUT_OUTLINE_MM = 2;

export interface BoardGeometry {
  /** Middle of the board in board coordinates */
  center: Point2D;
  size: { width: number; height: number };
  thickness: number;
  hasOutline: boolean;
  /** Bare laminate with every hole in it */
  body: THREE.BufferGeometry;
  /** Copper inside plated holes of parts */
  barrels: THREE.BufferGeometry;
  /** Copper inside vias. The solder mask covers them, so they only show when looking through the board. */
  viaBarrels: THREE.BufferGeometry;
  copper: Map<PCBLayerId, THREE.BufferGeometry>;
  mask: { top: THREE.BufferGeometry; bottom: THREE.BufferGeometry };
  silkscreen: { top: THREE.BufferGeometry; bottom: THREE.BufferGeometry };
}

export function boardThickness(pcb: PCBData): number {
  return pcb.boardThickness && pcb.boardThickness > 0 ? pcb.boardThickness : DEFAULT_THICKNESS_MM;
}

/** Area of the board. Without an outline it is the area around everything placed so far. */
export function boardArea(pcb: PCBData): { points: Point2D[]; bounds: BoundingBox2D; hasOutline: boolean } | null {
  const hasOutline = pcb.boardOutline.length >= 3;
  let points = pcb.boardOutline;
  if (!hasOutline) {
    const boxes = [
      ...pcb.footprints.map(footprintWorldBounds),
      ...pcb.tracks.map((t) => ({ minX: Math.min(t.x1, t.x2), minY: Math.min(t.y1, t.y2), maxX: Math.max(t.x1, t.x2), maxY: Math.max(t.y1, t.y2) })),
      ...pcb.vias.map((v) => ({ minX: v.x, minY: v.y, maxX: v.x, maxY: v.y })),
    ];
    if (boxes.length === 0) return null;
    const m = MARGIN_WITHOUT_OUTLINE_MM;
    const b = boxes.reduce((a, c) => ({ minX: Math.min(a.minX, c.minX), minY: Math.min(a.minY, c.minY), maxX: Math.max(a.maxX, c.maxX), maxY: Math.max(a.maxY, c.maxY) }));
    points = [
      { x: b.minX - m, y: b.minY - m },
      { x: b.maxX + m, y: b.minY - m },
      { x: b.maxX + m, y: b.maxY + m },
      { x: b.minX - m, y: b.maxY + m },
    ];
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { points, hasOutline, bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } };
}

/** Height of a copper layer. Inner layers follow the stackup, or are spread evenly without one. */
export function copperHeight(pcb: PCBData, layer: PCBLayerId, thickness = boardThickness(pcb)): number {
  if (layer === 'F.Cu') return thickness / 2 + LIFT.copper;
  if (layer === 'B.Cu') return -thickness / 2 - LIFT.copper;
  const layers = boardCopperLayers(pcb);
  const inside = (pcb.stackup || []).filter((l) => l.type === 'copper' || l.type === 'core' || l.type === 'prepreg');
  const total = inside.reduce((sum, l) => sum + (l.thicknessMm || 0), 0);
  const at = inside.findIndex((l) => l.type === 'copper' && (l.name || '').startsWith(layer));
  if (total > 0 && at > 0) {
    const above = inside.slice(0, at).reduce((sum, l) => sum + (l.thicknessMm || 0), 0) + inside[at].thicknessMm / 2;
    return thickness / 2 - (above / total) * thickness;
  }
  return thickness / 2 - (layers.indexOf(layer) / (layers.length - 1)) * thickness;
}

const strokePolygons = (strokes: PlotStroke[]): Point2D[][] =>
  strokes.flatMap((s) => {
    const points = s.closed && s.points.length > 2 ? [...s.points, s.points[0]] : s.points;
    if (points.length === 1) return [shapeToPolygon(segmentShape(points[0].x, points[0].y, points[0].x, points[0].y, s.width), 0, 8)];
    return points.slice(1).map((p, i) => shapeToPolygon(segmentShape(points[i].x, points[i].y, p.x, p.y, s.width), 0, 8));
  });

function layerPolygons(pcb: PCBData, layer: PCBLayerId): PolygonSet {
  const plot = plotLayer(pcb, layer);
  return PolygonSet.of([...plot.shapes.map((s) => shapeToPolygon(s, 0, ARC_STEPS)), ...strokePolygons(plot.strokes), ...plot.regions]);
}

/** Openings that are milled out of the board, apart from round holes */
function cutouts(pcb: PCBData, board: PolygonSet): Point2D[][] {
  const drawn = [boardGraphics(pcb, 'Edge.Cuts'), ...pcb.footprints.map((fp) => footprintGraphics(fp, 'Edge.Cuts'))].flatMap((g) => g.strokes);
  return drawn
    .filter((s) => s.closed && s.points.length >= 3)
    .map((s) => s.points)
    // A drawing of the outline itself is not an opening
    .filter((points) => PolygonSet.of([points]).area() < board.area() * 0.9);
}

/** Flat sheet facing up or down */
function sheet(polygons: PolygonWithHoles[], center: Point2D, z: number, up: boolean): THREE.BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  polygons.forEach((poly) => {
    const flat = (points: Point2D[]) => points.map((p) => new THREE.Vector2(p.x - center.x, center.y - p.y));
    const outer = flat(poly.outer);
    const holes = poly.holes.map(flat);
    const all = [outer, ...holes].flat();
    const base = positions.length / 3;
    all.forEach((p) => positions.push(p.x, p.y, z));
    THREE.ShapeUtils.triangulateShape(outer, holes).forEach(([a, b, c]) => {
      const turn = (all[b].x - all[a].x) * (all[c].y - all[a].y) - (all[b].y - all[a].y) * (all[c].x - all[a].x);
      index.push(base + a, ...(turn > 0 === up ? [base + b, base + c] : [base + c, base + b]));
    });
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const normals = new Float32Array(positions.length);
  for (let i = 2; i < normals.length; i += 3) normals[i] = up ? 1 : -1;
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Upright walls along closed outlines */
function walls(outlines: Point2D[][], center: Point2D, top: number, bottom: number): THREE.BufferGeometry {
  const positions: number[] = [];
  outlines.forEach((points) =>
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length];
      const [ax, ay, bx, by] = [p.x - center.x, center.y - p.y, q.x - center.x, center.y - q.y];
      positions.push(ax, ay, top, ax, ay, bottom, bx, by, bottom, ax, ay, top, bx, by, bottom, bx, by, top);
    })
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Zones must have been filled before. Returns null when there is nothing on the board. */
export function buildBoardGeometry(pcb: PCBData): BoardGeometry | null {
  const area = boardArea(pcb);
  if (!area) return null;
  const { bounds } = area;
  const center = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  const thickness = boardThickness(pcb);
  const top = thickness / 2;

  const holes = boardHoles(pcb);
  // Vias are covered by the solder mask, so their holes cannot be seen from outside
  const open = holes.filter((h) => h.kind !== 'via').map((h) => shapeToPolygon(h.shape, 0, ARC_STEPS));
  const outline = PolygonSet.of([area.points]);
  const removed = PolygonSet.of([...open, ...cutouts(pcb, outline)]);
  const board = outline.subtract(removed);
  const drilled = PolygonSet.of(holes.map((h) => shapeToPolygon(h.shape, 0, ARC_STEPS)));

  const boardPolygons = board.polygons();
  const boardPieces = board.pieces();
  const faces = [sheet(boardPieces, center, top, true), sheet(boardPieces, center, -top, false), walls(boardPolygons.flatMap((p) => [p.outer, ...p.holes]), center, top, -top)];
  const body = merge(faces);

  const copper = new Map<PCBLayerId, THREE.BufferGeometry>();
  boardCopperLayers(pcb).forEach((layer) => {
    const polygons = layerPolygons(pcb, layer).intersect(outline).subtract(layer === 'F.Cu' || layer === 'B.Cu' ? removed : drilled).pieces();
    copper.set(layer, sheet(polygons, center, copperHeight(pcb, layer, thickness), layer !== 'B.Cu'));
  });

  const side = (front: boolean) => {
    const prefix = front ? 'F' : 'B';
    const sign = front ? 1 : -1;
    const maskArea = board.subtract(layerPolygons(pcb, `${prefix}.Mask` as PCBLayerId));
    const ink = layerPolygons(pcb, `${prefix}.Silkscreen` as PCBLayerId).intersect(maskArea);
    return {
      mask: sheet(maskArea.pieces(), center, sign * (top + LIFT.mask), front),
      silkscreen: sheet(ink.pieces(), center, sign * (top + LIFT.silkscreen), front),
    };
  };
  const front = side(true);
  const back = side(false);

  const barrels = (kind: 'pad' | 'via') =>
    walls(holes.filter((h) => h.plated && h.kind === kind).map((h) => shapeToPolygon(h.shape, 0, ARC_STEPS)), center, top + LIFT.copper, -top - LIFT.copper);

  return {
    center,
    size: { width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY },
    thickness,
    hasOutline: area.hasOutline,
    body,
    barrels: barrels('pad'),
    viaBarrels: barrels('via'),
    copper,
    mask: { top: front.mask, bottom: back.mask },
    silkscreen: { top: front.silkscreen, bottom: back.silkscreen },
  };
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  parts.forEach((part) => {
    const flat = part.index ? part.toNonIndexed() : part;
    for (const v of flat.attributes.position.array) positions.push(v);
    for (const v of flat.attributes.normal.array) normals.push(v);
    part.dispose();
    flat.dispose();
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

export function disposeBoardGeometry(g: BoardGeometry): void {
  [g.body, g.barrels, g.viaBarrels, ...g.copper.values(), g.mask.top, g.mask.bottom, g.silkscreen.top, g.silkscreen.bottom].forEach((x) => x.dispose());
}
