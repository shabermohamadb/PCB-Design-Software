/**
 * FLOZ ECA - Polygon boolean and offset operations in millimetres
 * Thin wrapper around clipper-lib, which works on integers. One unit here is 10 nm.
 */

import ClipperLib, { ExPolygon, Path, Paths } from 'clipper-lib';
import { Point2D } from '../types';

const SCALE = 1e5;
const ARC_TOLERANCE_MM = 0.003;
const SORT_FROM = 200;

export interface PolygonWithHoles {
  outer: Point2D[];
  holes: Point2D[][];
}

const toPath = (pts: Point2D[]): Path => pts.map((p) => ({ X: Math.round(p.x * SCALE), Y: Math.round(p.y * SCALE) }));
const fromPath = (path: Path): Point2D[] => path.map((p) => ({ x: p.X / SCALE, y: p.Y / SCALE }));

function execute(clipType: number, subject: Paths, clip: Paths): Paths {
  const clipper = new ClipperLib.Clipper();
  if (subject.length + clip.length < SORT_FROM) {
    clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
    if (clip.length > 0) clipper.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  } else {
    // Clipper keeps the lowest points of all paths in one sorted list and walks along it for each new
    // one. Adding the paths in that order saves the walk, which takes seconds for thousands of pads.
    const lowest = (path: Path) => path.reduce((y, p) => Math.max(y, p.Y), -Infinity);
    [...subject.map((path) => ({ path, type: ClipperLib.PolyType.ptSubject })), ...clip.map((path) => ({ path, type: ClipperLib.PolyType.ptClip }))]
      .map((entry) => ({ ...entry, y: lowest(entry.path) }))
      .sort((a, b) => a.y - b.y)
      .forEach(({ path, type }) => clipper.AddPath(path, type, true));
  }
  const out: Paths = [];
  clipper.Execute(clipType, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out;
}

/** A set of polygons with holes that boolean operations can be chained on */
export class PolygonSet {
  private constructor(private readonly paths: Paths) {}

  /** Union of any number of simple polygons, whichever way their points run */
  public static of(polygons: Point2D[][]): PolygonSet {
    const paths = polygons.filter((p) => p.length >= 3).map((p) => {
      const path = toPath(p);
      return ClipperLib.Clipper.Area(path) < 0 ? path.reverse() : path;
    });
    return new PolygonSet(paths.length ? execute(ClipperLib.ClipType.ctUnion, paths, []) : []);
  }

  public union(other: PolygonSet): PolygonSet {
    return new PolygonSet(execute(ClipperLib.ClipType.ctUnion, [...this.paths, ...other.paths], []));
  }

  public subtract(other: PolygonSet): PolygonSet {
    return new PolygonSet(execute(ClipperLib.ClipType.ctDifference, this.paths, other.paths));
  }

  public intersect(other: PolygonSet): PolygonSet {
    return new PolygonSet(execute(ClipperLib.ClipType.ctIntersection, this.paths, other.paths));
  }

  /** Grows (positive) or shrinks (negative) every outline by a distance in mm */
  public offset(distance: number): PolygonSet {
    if (this.paths.length === 0 || distance === 0) return this;
    const co = new ClipperLib.ClipperOffset(2, ARC_TOLERANCE_MM * SCALE);
    co.AddPaths(this.paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    const out: Paths = [];
    co.Execute(out, distance * SCALE);
    return new PolygonSet(out);
  }

  public clean(tolerance = 0.001): PolygonSet {
    const cleaned = ClipperLib.Clipper.CleanPolygons(this.paths, tolerance * SCALE).filter((p) => p.length >= 3);
    return new PolygonSet(cleaned);
  }

  public get isEmpty(): boolean {
    return this.paths.length === 0;
  }

  /** Total area in square millimetres, holes excluded */
  public area(): number {
    return Math.abs(this.paths.reduce((sum, p) => sum + ClipperLib.Clipper.Area(p), 0)) / (SCALE * SCALE);
  }

  /**
   * The same area cut into pieces with about `maxHoles` holes each or fewer. Dividing an area with hundreds of holes into
   * triangles takes far longer in one piece.
   */
  public pieces(maxHoles = 40): PolygonWithHoles[] {
    const whole = this.polygons();
    const holes = whole.reduce((sum, p) => sum + p.holes.length, 0);
    if (whole.every((p) => p.holes.length <= maxHoles)) return whole;
    const [x0, y0, x1, y1] = this.paths.flat().reduce(([l, t, r, b], p) => [Math.min(l, p.X), Math.min(t, p.Y), Math.max(r, p.X), Math.max(b, p.Y)], [Infinity, Infinity, -Infinity, -Infinity]);
    const cells = Math.ceil(Math.sqrt(holes / maxHoles) * 1.2);
    // A grid of equal cells, first cut into columns and then across
    const cut = (set: PolygonSet, i: number, across: boolean): PolygonSet => {
      const [from, to] = across ? [y0, y1] : [x0, x1];
      const a = Math.round(from + ((to - from) * i) / cells);
      const b = Math.round(from + ((to - from) * (i + 1)) / cells);
      const [l, t, r, d] = across ? [x0, a, x1, b] : [a, y0, b, y1];
      return new PolygonSet(execute(ClipperLib.ClipType.ctIntersection, set.paths, [[{ X: l, Y: t }, { X: r, Y: t }, { X: r, Y: d }, { X: l, Y: d }]]));
    };
    const each = Array.from({ length: cells }, (_, i) => i);
    return each.flatMap((column) => {
      const strip = cut(this, column, false);
      return each.flatMap((row) => cut(strip, row, true).polygons());
    });
  }

  public polygons(): PolygonWithHoles[] {
    if (this.paths.length === 0) return [];
    const clipper = new ClipperLib.Clipper();
    clipper.AddPaths(this.paths, ClipperLib.PolyType.ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    clipper.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return ClipperLib.JS.PolyTreeToExPolygons(tree).map((e: ExPolygon) => ({
      outer: fromPath(e.outer),
      holes: e.holes.map(fromPath),
    }));
  }
}

/**
 * Joins the holes of a polygon to its outline with zero-width cuts, giving one closed outline that
 * every consumer (canvas, Gerber regions, KiCad, 3D) can use without special hole support.
 */
export function fracturePolygon(poly: PolygonWithHoles): Point2D[] {
  let outline = poly.outer.map((p) => ({ ...p }));
  const holes = poly.holes
    .map((h) => {
      let start = 0;
      h.forEach((p, i) => {
        if (p.x < h[start].x) start = i;
      });
      return [...h.slice(start), ...h.slice(0, start)];
    })
    .sort((a, b) => a[0].x - b[0].x);

  for (const hole of holes) {
    const start = hole[0];
    // Nearest outline edge straight to the left of the hole
    let bestX = -Infinity;
    let bestIdx = -1;
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % outline.length];
      if (a.y === b.y) {
        if (a.y === start.y) {
          const x = Math.max(a.x, b.x);
          if (x <= start.x && x > bestX) {
            bestX = x;
            bestIdx = i;
          }
        }
        continue;
      }
      if (start.y < Math.min(a.y, b.y) || start.y > Math.max(a.y, b.y)) continue;
      const x = a.x + ((start.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (x <= start.x + 1e-9 && x > bestX) {
        bestX = x;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) continue;
    const bridge = { x: bestX, y: start.y };
    outline = [
      ...outline.slice(0, bestIdx + 1),
      bridge,
      ...hole,
      { ...start },
      { ...bridge },
      ...outline.slice(bestIdx + 1),
    ];
  }
  return outline;
}
