/**
 * FLOZ ECA - Wires as an electrical drawing
 *
 * One place for the rules by which wires connect, shared by the netlist and the editor:
 *  - things connect where they touch: a wire end or a pin on a wire, never by being close;
 *  - wires that only cross are not connected, unless a junction sits on the crossing;
 *  - every connection of three or more arms shows a dot, and wires are cut there, so that a wire on
 *    the sheet is always one straight piece between two ends, corners or dots.
 */

import { Point2D, SchematicSheet, SchematicWireSegment } from '../types';
import { SpatialGrid, pointToSegmentDistance } from '../geometry/shapes';
import { newId } from '../util/uuid';

/**
 * Two things this close are at the same place, in mm. It only absorbs rounding: positions are kept to
 * 0.001 mm and pins are at least 0.5 mm apart.
 */
export const TOUCH = 0.01;
/** Distance that counted as touching in projects saved before format 2.1 */
const FORMER_TOUCH = 0.15;

export const near = (a: Point2D, b: Point2D, reach = TOUCH) => Math.hypot(a.x - b.x, a.y - b.y) <= reach;
export const clean = (v: number) => Math.round(v * 1000) / 1000 || 0;
export const start = (w: { x1: number; y1: number }): Point2D => ({ x: w.x1, y: w.y1 });
export const end = (w: { x2: number; y2: number }): Point2D => ({ x: w.x2, y: w.y2 });
export const onWire = (p: Point2D, w: SchematicWireSegment, reach = TOUCH) => pointToSegmentDistance(p, start(w), end(w)) <= reach;
export const insideWire = (p: Point2D, w: SchematicWireSegment) => onWire(p, w) && !near(p, start(w)) && !near(p, end(w));

export function wire(a: Point2D, b: Point2D): SchematicWireSegment {
  return { id: newId('wire'), x1: clean(a.x), y1: clean(a.y), x2: clean(b.x), y2: clean(b.y) };
}

const boxOf = (a: Point2D, b: Point2D = a) => ({ minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) });

/** Finds the wires at a point */
export class WireIndex<W extends SchematicWireSegment = SchematicWireSegment> {
  private grid = new SpatialGrid<W>(20);
  constructor(wires: W[] = []) {
    wires.forEach((w) => this.add(w));
  }
  public add(w: W): void {
    this.grid.insert(w, boxOf(start(w), end(w)));
  }
  public at(p: Point2D): W[] {
    return this.grid.query(boxOf(p), TOUCH).filter((w) => onWire(p, w));
  }
  /** Wires that may touch a straight line */
  public along(a: Point2D, b: Point2D): W[] {
    return this.grid.query(boxOf(a, b), TOUCH);
  }
}

/** Finds points by position */
export class PointIndex<T> {
  private grid = new SpatialGrid<{ p: Point2D; value: T }>(5);
  public add(p: Point2D, value: T): void {
    this.grid.insert({ p, value }, boxOf(p));
  }
  public at(p: Point2D): T[] {
    return this.grid.query(boxOf(p), TOUCH).filter((e) => near(e.p, p)).map((e) => e.value);
  }
  /** Everything on a straight line */
  public along(a: Point2D, b: Point2D): Array<{ p: Point2D; value: T }> {
    return this.grid.query(boxOf(a, b), TOUCH).filter((e) => pointToSegmentDistance(e.p, a, b) <= TOUCH);
  }
}

/** Directions in which wires leave a point. Wires on top of each other count once. */
function directionsAt(p: Point2D, wires: SchematicWireSegment[]): number {
  const seen = new Set<number>();
  const add = (q: Point2D) => seen.add((Math.round((Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI) + 360) % 360);
  wires.forEach((w) => {
    if (!near(p, start(w))) add(start(w));
    if (!near(p, end(w))) add(end(w));
  });
  return seen.size;
}

/**
 * Brings the wires of a sheet into their one valid form without changing what is connected: pieces
 * that continue each other become one wire, wires are cut at branches, every branch has a dot and no
 * dot is left where there is none. `pins` are the places where parts, supplies and sheets connect.
 */
export function settleWires(sheet: SchematicSheet, pins: Point2D[]): SchematicSheet {
  const wires = sheet.wires.filter((w) => !near(start(w), end(w)));
  const wireAt = new WireIndex(wires);
  const pinAt = new PointIndex<Point2D>();
  pins.forEach((p) => pinAt.add(p, p));

  // ----- 1. Branches. They are found first: a wire end that makes a connection may vanish below. -----
  const joints: Point2D[] = [];
  const jointAt = new PointIndex<Point2D>();
  const looked = new PointIndex<true>();
  [...pins, ...wires.flatMap((w) => [start(w), end(w)]), ...sheet.junctions].forEach((p) => {
    if (looked.at(p).length > 0) return;
    looked.add(p, true);
    const directions = directionsAt(p, wireAt.at(p));
    if (directions === 0 || directions + pinAt.at(p).length < 3) return;
    const joint = { x: clean(p.x), y: clean(p.y) };
    joints.push(joint);
    jointAt.add(joint, joint);
  });

  // ----- 2. Wires on one line -----
  interface Run {
    a: Point2D;
    b: Point2D;
    from: number;
    to: number;
    of: SchematicWireSegment[];
  }
  const lines = new Map<string, { u: Point2D; wires: SchematicWireSegment[] }>();
  wires.forEach((w) => {
    const length = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    let u = { x: (w.x2 - w.x1) / length, y: (w.y2 - w.y1) / length };
    if (Math.abs(w.y1 - w.y2) <= 0.0015) u = { x: 1, y: 0 };
    else if (Math.abs(w.x1 - w.x2) <= 0.0015) u = { x: 0, y: 1 };
    else if (u.x < 0) u = { x: -u.x, y: -u.y };
    const key = `${u.x.toFixed(4)} ${(u.x * w.y1 - u.y * w.x1).toFixed(2)}`;
    const line = lines.get(key);
    if (line) line.wires.push(w);
    else lines.set(key, { u, wires: [w] });
  });

  const order = new Map(wires.map((w, i) => [w, i]));
  const out: Array<{ w: SchematicWireSegment; at: number }> = [];
  lines.forEach(({ u, wires: list }) => {
    const along = (p: Point2D) => p.x * u.x + p.y * u.y;
    const spans = list
      .map((w): Run => {
        const [a, b] = along(start(w)) <= along(end(w)) ? [start(w), end(w)] : [end(w), start(w)];
        return { a, b, from: along(a), to: along(b), of: [w] };
      })
      .sort((p, q) => p.from - q.from);
    const runs: Run[] = [];
    spans.forEach((s) => {
      const last = runs[runs.length - 1];
      if (!last || s.from > last.to + TOUCH) {
        runs.push(s);
        return;
      }
      last.of.push(...s.of);
      if (s.to > last.to) Object.assign(last, { b: s.b, to: s.to });
    });

    // ----- 3. Cut at the branches -----
    runs.forEach((run) => {
      const cuts = jointAt
        .along(run.a, run.b)
        .map((e) => e.p)
        .filter((p) => !near(p, run.a) && !near(p, run.b))
        .sort((p, q) => along(p) - along(q));
      const path = [run.a, ...cuts, run.b];
      const used = new Set<SchematicWireSegment>();
      path.slice(1).forEach((b, i) => {
        const a = path[i];
        const same = run.of.find((w) => !used.has(w) && ((near(start(w), a) && near(end(w), b)) || (near(start(w), b) && near(end(w), a))));
        const overlap = (w: SchematicWireSegment) => Math.min(along(b), Math.max(along(start(w)), along(end(w)))) - Math.max(along(a), Math.min(along(start(w)), along(end(w))));
        // A piece keeps the identity of the wire it is mostly made of, so that a selection stays valid
        const source = same ?? run.of.filter((w) => !used.has(w) && overlap(w) > TOUCH).sort((v, w) => overlap(w) - overlap(v))[0];
        if (source) used.add(source);
        const at = source ? order.get(source)! : Math.min(...run.of.map((w) => order.get(w)!)) + 0.5;
        if (same) out.push({ w: same, at });
        else out.push({ w: { ...wire(a, b), ...(source && { id: source.id }) }, at });
      });
    });
  });

  // ----- 4. Dots -----
  const existing = new PointIndex<SchematicSheet['junctions'][number]>();
  sheet.junctions.forEach((j) => existing.add(j, j));
  const junctions = joints.map((p) => {
    const j = existing.at(p)[0];
    if (!j) return { id: newId('junc'), x: p.x, y: p.y };
    return j.x === p.x && j.y === p.y ? j : { ...j, x: p.x, y: p.y };
  });
  const onBus = (sheet.buses ?? []).length === 0 ? [] : sheet.junctions.filter((j) => !junctions.some((k) => k.id === j.id) && sheet.buses!.some((b) => pointToSegmentDistance(j, start(b), end(b)) <= TOUCH));
  return { ...sheet, wires: out.sort((p, q) => p.at - q.at).map((o) => o.w), junctions: [...junctions, ...onBus] };
}

/**
 * Earlier versions connected things up to 0.15 mm apart. This closes such gaps, so that a project
 * keeps the connections it had when it is read by the exact rules.
 */
export function closeFormerGaps(sheet: SchematicSheet, pins: Point2D[]): SchematicSheet {
  const wires = [...sheet.wires];
  const grid = new SpatialGrid<Point2D>(5);
  const wireGrid = new SpatialGrid<SchematicWireSegment>(20);
  const ends = sheet.wires.flatMap((w) => [start(w), end(w)]);
  [...pins, ...ends].forEach((p) => grid.insert(p, boxOf(p)));
  sheet.wires.forEach((w) => wireGrid.insert(w, boxOf(start(w), end(w))));
  const apart = (a: Point2D, b: Point2D) => !near(a, b) && near(a, b, FORMER_TOUCH);
  const foot = (p: Point2D, w: SchematicWireSegment): Point2D => {
    const [dx, dy] = [w.x2 - w.x1, w.y2 - w.y1];
    const t = Math.max(0, Math.min(1, ((p.x - w.x1) * dx + (p.y - w.y1) * dy) / (dx * dx + dy * dy || 1)));
    return { x: clean(w.x1 + dx * t), y: clean(w.y1 + dy * t) };
  };
  /** Exact places something at this point was connected to, although it does not touch them */
  const missed = (p: Point2D): Point2D[] => [
    ...grid.query(boxOf(p), FORMER_TOUCH).filter((q) => apart(p, q)),
    ...wireGrid.query(boxOf(p), FORMER_TOUCH).filter((w) => !near(p, start(w), FORMER_TOUCH) && !near(p, end(w), FORMER_TOUCH)).map((w) => foot(p, w)).filter((q) => apart(p, q)),
  ];
  [...pins, ...ends].forEach((p) =>
    missed(p).forEach((q) => {
      const corner = { x: q.x, y: p.y };
      [wire(p, corner), wire(corner, q)].filter((w) => w.x1 !== w.x2 || w.y1 !== w.y2).forEach((w) => wires.push(w));
    })
  );
  const pull = <T extends Point2D>(list: T[]): T[] =>
    list.map((i) => {
      const q = missed(i)[0];
      return q ? { ...i, x: q.x, y: q.y } : i;
    });
  return { ...sheet, wires, junctions: pull(sheet.junctions), labels: pull(sheet.labels), powerSymbols: pull(sheet.powerSymbols) };
}

// ---------------------------------------------------------------------------
// Paths that touch nothing foreign
// ---------------------------------------------------------------------------

/** Right-angled path between two points */
export function elbowPath(a: Point2D, b: Point2D, horizontalFirst: boolean): Point2D[] {
  if (Math.abs(a.x - b.x) <= TOUCH / 2 || Math.abs(a.y - b.y) <= TOUCH / 2) return [a, b];
  return [a, horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b];
}

/** What is on the sheet, with the net of each thing, for finding paths that join nothing by mistake */
export class WirePathFinder {
  private points = new PointIndex<number>();
  private wires = new WireIndex<SchematicWireSegment & { net: number }>();
  private xs = new Set<number>();
  private ys = new Set<number>();

  constructor(private readonly step = 1.27) {}

  public addPoint(p: Point2D, net: number): void {
    this.points.add(p, net);
    this.xs.add(clean(p.x));
    this.ys.add(clean(p.y));
  }
  public addWire(a: Point2D, b: Point2D, net: number): void {
    this.wires.add({ ...wire(a, b), net });
    this.addPoint(a, net);
    this.addPoint(b, net);
  }

  /** Number of foreign things a path would connect to on its way */
  private contacts(path: Point2D[], own: Set<number>): number {
    let n = 0;
    path.slice(1).forEach((q, i) => (n += this.points.along(path[i], q).filter((e) => !own.has(e.value)).length));
    path.slice(1, -1).forEach((p) => (n += this.wires.at(p).filter((w) => !own.has(w.net)).length));
    return n;
  }

  /** Right-angled path between two points: a plain one if possible, else one with a jog or a detour */
  public find(a: Point2D, b: Point2D, net: number, horizontalFirst: boolean): Point2D[] {
    if (near(a, b)) return [a, b];
    // Whatever lies on the ends themselves is connected in any case
    const own = new Set([net, ...[a, b].flatMap((p) => [...this.points.at(p), ...this.wires.at(p).map((w) => w.net)])]);
    const candidates: Point2D[][] = [elbowPath(a, b, horizontalFirst), elbowPath(a, b, !horizontalFirst)];
    for (const k of [0, 2, -2, 1, -1, 3, -3, 4, -4, 6, -6]) {
      const d = k * this.step;
      const x = clean(k === 0 ? Math.round((a.x + b.x) / 2 / this.step) * this.step : k > 0 ? Math.max(a.x, b.x) + d : Math.min(a.x, b.x) + d);
      const y = clean(k === 0 ? Math.round((a.y + b.y) / 2 / this.step) * this.step : k > 0 ? Math.max(a.y, b.y) + d : Math.min(a.y, b.y) + d);
      const sideways = [a, { x, y: a.y }, { x, y: b.y }, b];
      const upright = [a, { x: a.x, y }, { x: b.x, y }, b];
      candidates.push(...(horizontalFirst ? [sideways, upright] : [upright, sideways]));
    }
    const tidy = (path: Point2D[]) => path.filter((p, i) => i === 0 || !near(p, path[i - 1]));
    const free = candidates.map(tidy).find((path) => this.contacts(path, own) === 0);
    if (free) return free;
    return this.detour(a, b, own) ?? tidy(candidates[0]);
  }

  /** Cheapest path along the lines beside everything in the way (Dijkstra, a corner costs extra) */
  private detour(a: Point2D, b: Point2D, own: Set<number>): Point2D[] | null {
    const margin = 20 * this.step;
    const axis = (used: Set<number>, p: number, q: number) => {
      const [low, high] = [Math.min(p, q) - margin, Math.max(p, q) + margin];
      const values = new Set([clean(p), clean(q)]);
      used.forEach((v) => [-1, -0.5, 0.5, 1].forEach((k) => values.add(clean(v + k * this.step))));
      return [...values].filter((v) => v >= low && v <= high).sort((s, t) => s - t);
    };
    const xs = axis(this.xs, a.x, b.x);
    const ys = axis(this.ys, a.y, b.y);
    const at = (i: number): Point2D => ({ x: xs[Math.floor(i / 2) % xs.length], y: ys[Math.floor(i / 2 / xs.length)] });
    const nodeOf = (p: Point2D) => 2 * (ys.indexOf(clean(p.y)) * xs.length + xs.indexOf(clean(p.x)));
    const count = 2 * xs.length * ys.length;
    const cost = new Float64Array(count).fill(Infinity);
    const from = new Int32Array(count).fill(-1);
    const done = new Uint8Array(count);
    const goal = nodeOf(b);
    // Binary heap of [cost, state]; a state is a place and the direction of travel (0 across, 1 up)
    const heap: Array<[number, number]> = [];
    const push = (e: [number, number]) => {
      let i = heap.push(e) - 1;
      for (let up = (i - 1) >> 1; i > 0 && heap[up][0] > e[0]; up = (i - 1) >> 1) {
        heap[i] = heap[up];
        i = up;
      }
      heap[i] = e;
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        let i = 0;
        for (let c = 1; c < heap.length; c = 2 * i + 1) {
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c];
          i = c;
        }
        heap[i] = last;
      }
      return top;
    };
    const mayTurn = new Map<number, boolean>();
    const turnable = (place: number, p: Point2D) => {
      let ok = mayTurn.get(place);
      if (ok === undefined) mayTurn.set(place, (ok = this.wires.at(p).every((w) => own.has(w.net))));
      return ok;
    };
    [0, 1].forEach((d) => {
      cost[nodeOf(a) + d] = 0;
      push([0, nodeOf(a) + d]);
    });
    while (heap.length > 0) {
      const [c, s] = pop();
      if (done[s]) continue;
      done[s] = 1;
      if (s === goal || s === goal + 1) {
        const path: Point2D[] = [];
        for (let i = s; i >= 0; i = from[i]) {
          const p = at(i);
          // A turn is a step on the spot
          if (path.length === 0 || path[0].x !== p.x || path[0].y !== p.y) path.unshift(p);
        }
        return path.filter((p, i) => i === 0 || i === path.length - 1 || !((path[i - 1].x === p.x && p.x === path[i + 1].x) || (path[i - 1].y === p.y && p.y === path[i + 1].y)));
      }
      const p = at(s);
      const direction = s % 2;
      const visit = (next: number, extra: number) => {
        if (done[next] || c + extra >= cost[next]) return;
        cost[next] = c + extra;
        from[next] = s;
        push([c + extra, next]);
      };
      if (turnable(s >> 1, p)) visit(s ^ 1, 5 * this.step);
      const column = (s >> 1) % xs.length;
      const row = Math.floor((s >> 1) / xs.length);
      [-1, 1].forEach((d) => {
        if (direction === 0 ? column + d < 0 || column + d >= xs.length : row + d < 0 || row + d >= ys.length) return;
        const next = s + (direction === 0 ? 2 * d : 2 * d * xs.length);
        const q = at(next);
        if (this.points.along(p, q).some((e) => !own.has(e.value))) return;
        visit(next, Math.abs(q.x - p.x) + Math.abs(q.y - p.y));
      });
    }
    return null;
  }
}
