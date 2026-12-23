/**
 * FLOZ ECA - Polygon boolean and offset operations in millimetres
 * Thin wrapper around clipper-lib, which works on integers. One unit here is 10 nm.
 */

import ClipperLib, { ExPolygon, Path, Paths } from 'clipper-lib';
import { Point2D } from '../types';

const SCALE = 1e5;
const ARC_TOLERANCE_MM = 0.003;

export interface PolygonWithHoles {
  outer: Point2D[];
  holes: Point2D[][];
}

const toPath = (pts: Point2D[]): Path => pts.map((p) => ({ X: Math.round(p.x * SCALE), Y: Math.round(p.y * SCALE) }));
const fromPath = (path: Path): Point2D[] => path.map((p) => ({ x: p.X / SCALE, y: p.Y / SCALE }));

function execute(clipType: number, subject: Paths, clip: Paths): Paths {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  if (clip.length > 0) clipper.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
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
