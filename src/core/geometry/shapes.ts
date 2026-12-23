/**
 * FLOZ ECA - Exact copper shape geometry
 *
 * Every copper item is described as a "stadium" shape: a convex core (a point, a segment or a
 * convex polygon) grown by a radius. Tracks are segments, vias are points, rounded pads are inner
 * rectangles with a corner radius. The distance between two such shapes is the distance between
 * their cores minus both radii, which is exact, so the DRC, the router, the ratsnest and the zone
 * filler all measure the same thing.
 */

import { BoundingBox2D, Point2D } from '../types';

export interface CopperShape {
  /** 1 point (circle), 2 points (stadium) or 3+ points (convex polygon) */
  core: Point2D[];
  /** Radius the core is grown by, in mm */
  radius: number;
}

export function circleShape(x: number, y: number, diameter: number): CopperShape {
  return { core: [{ x, y }], radius: diameter / 2 };
}

export function segmentShape(x1: number, y1: number, x2: number, y2: number, width: number): CopperShape {
  if (Math.abs(x1 - x2) < 1e-9 && Math.abs(y1 - y2) < 1e-9) return circleShape(x1, y1, width);
  return { core: [{ x: x1, y: y1 }, { x: x2, y: y2 }], radius: width / 2 };
}

export function shapeBounds(shape: CopperShape, margin = 0): BoundingBox2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of shape.core) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const r = shape.radius + margin;
  return { minX: minX - r, minY: minY - r, maxX: maxX + r, maxY: maxY + r };
}

export function boundsOverlap(a: BoundingBox2D, b: BoundingBox2D, margin = 0): boolean {
  return (
    a.minX - margin <= b.maxX && a.maxX + margin >= b.minX && a.minY - margin <= b.maxY && a.maxY + margin >= b.minY
  );
}

export function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Point2D, q: Point2D, r: Point2D) =>
    Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  return (
    (d1 === 0 && on(c, d, a)) || (d2 === 0 && on(c, d, b)) || (d3 === 0 && on(a, b, c)) || (d4 === 0 && on(a, b, d))
  );
}

export function segmentToSegmentDistance(a: Point2D, b: Point2D, c: Point2D, d: Point2D): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(
    pointToSegmentDistance(a, c, d),
    pointToSegmentDistance(b, c, d),
    pointToSegmentDistance(c, a, b),
    pointToSegmentDistance(d, a, b)
  );
}

/**
 * The edges of a large polygon sorted into horizontal rows, so that a question about one place does
 * not have to look at every edge. A filled ground plane easily has ten thousand of them.
 */
class EdgeRows {
  private readonly minY: number;
  private readonly rowHeight: number;
  private readonly rows: number[][];
  /** Marks the edges a query has already seen */
  private readonly seen: Uint32Array;
  private query = 0;

  constructor(private readonly polygon: Point2D[]) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of polygon) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const count = Math.min(1024, Math.ceil(polygon.length / 8));
    this.minY = minY;
    this.rowHeight = (maxY - minY) / count || 1;
    this.rows = Array.from({ length: count }, () => []);
    this.seen = new Uint32Array(polygon.length);
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const last = this.row(Math.max(polygon[i].y, polygon[j].y));
      for (let r = this.row(Math.min(polygon[i].y, polygon[j].y)); r <= last; r++) this.rows[r].push(i);
    }
  }

  private row(y: number): number {
    return Math.max(0, Math.min(this.rows.length - 1, Math.floor((y - this.minY) / this.rowHeight)));
  }

  /** Ends of the edges that may cross the height y, by the index of their second corner */
  public at(y: number): number[] {
    return this.rows[this.row(y)];
  }

  /** Calls `visit` for each edge near the heights from y0 to y1, until it returns true */
  public some(y0: number, y1: number, visit: (a: Point2D, b: Point2D) => boolean): boolean {
    this.query++;
    const { polygon, seen, query } = this;
    for (let r = this.row(y0), last = this.row(y1); r <= last; r++) {
      for (const i of this.rows[r]) {
        if (seen[i] === query) continue;
        seen[i] = query;
        if (visit(polygon[i === 0 ? polygon.length - 1 : i - 1], polygon[i])) return true;
      }
    }
    return false;
  }
}

const INDEX_FROM = 64;
const edgeRows = new WeakMap<Point2D[], { length: number; rows: EdgeRows }>();

function rowsOf(polygon: Point2D[]): EdgeRows | null {
  if (polygon.length < INDEX_FROM) return null;
  let entry = edgeRows.get(polygon);
  if (!entry || entry.length !== polygon.length) {
    entry = { length: polygon.length, rows: new EdgeRows(polygon) };
    edgeRows.set(polygon, entry);
  }
  return entry.rows;
}

function someEdge(polygon: Point2D[], y0: number, y1: number, visit: (a: Point2D, b: Point2D) => boolean): boolean {
  const rows = rowsOf(polygon);
  if (rows) return rows.some(y0, y1, visit);
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) if (visit(polygon[j], polygon[i])) return true;
  return false;
}

/** Even-odd containment test for any simple polygon */
export function pointInPolygon(p: Point2D, polygon: Point2D[]): boolean {
  let inside = false;
  const rows = rowsOf(polygon);
  if (rows) {
    for (const i of rows.at(p.y)) {
      const a = polygon[i];
      const b = polygon[i === 0 ? polygon.length - 1 : i - 1];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function coreEdges(core: Point2D[]): Array<[Point2D, Point2D]> {
  if (core.length === 1) return [[core[0], core[0]]];
  if (core.length === 2) return [[core[0], core[1]]];
  return core.map((p, i) => [p, core[(i + 1) % core.length]]);
}

function coreDistance(a: Point2D[], b: Point2D[]): number {
  if (a.length === 1 && b.length === 1) return Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y);
  if (a.length >= 3 && pointInPolygon(b[0], a)) return 0;
  if (b.length >= 3 && pointInPolygon(a[0], b)) return 0;
  let best = Infinity;
  for (const [p, q] of coreEdges(a)) {
    for (const [r, s] of coreEdges(b)) {
      const d = segmentToSegmentDistance(p, q, r, s);
      if (d < best) best = d;
      if (best === 0) return 0;
    }
  }
  return best;
}

/** Edge to edge distance between two shapes. Zero or negative means the copper touches. */
export function shapeDistance(a: CopperShape, b: CopperShape): number {
  return coreDistance(a.core, b.core) - a.radius - b.radius;
}

/** Signed distance from a point to a shape: negative inside, by the depth below the edge */
export function pointToShapeDistance(p: Point2D, shape: CopperShape): number {
  if (shape.core.length >= 3 && pointInPolygon(p, shape.core)) {
    return -Math.min(...coreEdges(shape.core).map(([a, b]) => pointToSegmentDistance(p, a, b))) - shape.radius;
  }
  return coreDistance([p], shape.core) - shape.radius;
}

/**
 * Distance from a shape to a filled polygon. Zero or negative means they touch or overlap. With a
 * `limit`, everything farther away counts as `limit`, which is much faster for large polygons.
 */
export function shapeToPolygonDistance(shape: CopperShape, polygon: Point2D[], limit = Infinity): number {
  if (pointInPolygon(shape.core[0], polygon)) return -shape.radius;
  if (limit === Infinity) return shapeToOutlineDistance(shape, polygon);
  const edges = coreEdges(shape.core);
  let best = limit + shape.radius;
  someEdgeNear(shape, polygon, limit, (c, d) => {
    for (const [a, b] of edges) best = Math.min(best, segmentToSegmentDistance(a, b, c, d));
    return best === 0;
  });
  return best - shape.radius;
}

function someEdgeNear(shape: CopperShape, polygon: Point2D[], margin: number, visit: (c: Point2D, d: Point2D) => boolean): boolean {
  const box = shapeBounds(shape, margin);
  return someEdge(polygon, box.minY, box.maxY, (c, d) => {
    if ((c.x < box.minX && d.x < box.minX) || (c.x > box.maxX && d.x > box.maxX) || (c.y < box.minY && d.y < box.minY) || (c.y > box.maxY && d.y > box.maxY)) return false;
    return visit(c, d);
  });
}

/** True when a shape overlaps a filled polygon or comes within `tolerance` of it. Same answer as the
 * distance would give, but only looks at the polygon edges next to the shape. */
export function shapeTouchesPolygon(shape: CopperShape, polygon: Point2D[], tolerance = 0): boolean {
  const edges = coreEdges(shape.core);
  const reach = shape.radius + tolerance;
  return (
    someEdgeNear(shape, polygon, tolerance, (c, d) => edges.some(([a, b]) => segmentToSegmentDistance(a, b, c, d) <= reach)) ||
    pointInPolygon(shape.core[0], polygon) ||
    (shape.core.length >= 3 && pointInPolygon(polygon[0], shape.core))
  );
}

/** Distance from a shape to the boundary line of a polygon, whichever side the shape is on */
export function shapeToOutlineDistance(shape: CopperShape, polygon: Point2D[]): number {
  let best = Infinity;
  const edges = coreEdges(shape.core);
  for (let i = 0; i < polygon.length; i++) {
    const c = polygon[i];
    const d = polygon[(i + 1) % polygon.length];
    for (const [a, b] of edges) {
      const dist = segmentToSegmentDistance(a, b, c, d);
      if (dist < best) best = dist;
    }
    if (best === 0) break;
  }
  return best - shape.radius;
}

export function polygonArea(points: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Approximates a shape by a polygon that always contains it, for polygon clipping */
export function shapeToPolygon(shape: CopperShape, grow = 0, arcSteps = 32): Point2D[] {
  const r = shape.radius + grow;
  if (r <= 1e-9) return shape.core.map((p) => ({ ...p }));
  // Circumscribed so the polygon never cuts inside the true round edge
  const rr = r / Math.cos(Math.PI / arcSteps);
  const pts: Point2D[] = [];
  for (const c of shape.core) {
    for (let i = 0; i < arcSteps; i++) {
      const a = ((i + 0.5) / arcSteps) * Math.PI * 2;
      pts.push({ x: c.x + rr * Math.cos(a), y: c.y + rr * Math.sin(a) });
    }
  }
  return convexHull(pts);
}

export function convexHull(points: Point2D[]): Point2D[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const half = (list: Point2D[]) => {
    const out: Point2D[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half(pts.reverse())];
}

/** Uniform grid index for fast neighbour queries over bounding boxes */
export class SpatialGrid<T> {
  private cells = new Map<string, number[]>();
  private items: Array<{ value: T; bounds: BoundingBox2D }> = [];
  private large: number[] = [];

  constructor(private readonly cellSize = 2) {}

  public insert(value: T, bounds: BoundingBox2D): void {
    const idx = this.items.push({ value, bounds }) - 1;
    const x0 = Math.floor(bounds.minX / this.cellSize);
    const x1 = Math.floor(bounds.maxX / this.cellSize);
    const y0 = Math.floor(bounds.minY / this.cellSize);
    const y1 = Math.floor(bounds.maxY / this.cellSize);
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= 400)) {
      this.large.push(idx);
      return;
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`;
        const cell = this.cells.get(key);
        if (cell) cell.push(idx);
        else this.cells.set(key, [idx]);
      }
    }
  }

  public query(bounds: BoundingBox2D, margin = 0): T[] {
    const box = {
      minX: bounds.minX - margin,
      minY: bounds.minY - margin,
      maxX: bounds.maxX + margin,
      maxY: bounds.maxY + margin,
    };
    const found = new Set<number>();
    const x0 = Math.floor(box.minX / this.cellSize);
    const x1 = Math.floor(box.maxX / this.cellSize);
    const y0 = Math.floor(box.minY / this.cellSize);
    const y1 = Math.floor(box.maxY / this.cellSize);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.items.length + 400) {
      this.items.forEach((_, i) => found.add(i));
    } else {
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          this.cells.get(`${x},${y}`)?.forEach((i) => found.add(i));
        }
      }
      this.large.forEach((i) => found.add(i));
    }
    const out: T[] = [];
    [...found]
      .sort((a, b) => a - b)
      .forEach((i) => {
        if (boundsOverlap(this.items[i].bounds, box)) out.push(this.items[i].value);
      });
    return out;
  }
}
