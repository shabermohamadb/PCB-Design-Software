/**
 * FLOZ ECA - Grid maze autorouter
 *
 * Routes the connections that are still missing with an A* search over every copper layer. Track
 * and via positions that would break a clearance, edge, hole or keepout rule are never entered, and
 * each finished connection is checked again with the exact geometry used by the DRC before it is
 * accepted. Connections that cannot be made legally are reported, not faked.
 */

import { ApexProject, NetClass, PCBData, PCBLayerId, PCBTrackSegment, PCBVia, Point2D } from '@core/types';
import {
  CopperItem,
  boardCopperLayers,
  boardHoles,
  collectCopperItems,
  normalizeNet,
  requiredClearance,
  resolveNetClass,
} from '../pcb/boardItems';
import { CopperCluster, CopperConnectivity, filledIslands } from '../pcb/copperConnectivity';
import { RatsnestGenerator } from '../pcb/ratsnest';
import { ZoneEngine } from '../pcb/zoneEngine';
import {
  CopperShape,
  circleShape,
  pointInPolygon,
  pointToSegmentDistance,
  pointToShapeDistance,
  segmentShape,
  shapeBounds,
  shapeDistance,
} from '../geometry/shapes';
import { InteractiveRouter } from './router';

export interface AutoRouteReport {
  /** Connections missing before routing */
  requested: number;
  routed: number;
  /** Connections still missing, by net */
  unrouted: Array<{ netName: string; count: number }>;
  tracksAdded: number;
  viasAdded: number;
  elapsedMs: number;
}

export interface AutoRouteProgress {
  attempt: number;
  netName: string;
  done: number;
  total: number;
}

export interface AutoRouteOptions {
  /** Search grid in mm. Raised automatically on boards too large for it. */
  gridMm?: number;
  /** Further rounds over the nets that are left unrouted */
  maxAttempts?: number;
  timeBudgetMs?: number;
}

const MAX_CELLS = 3_000_000;
/** Divides the 0.5 mm placement step evenly, so pads of 0.5 mm pitch packages lie on the grid */
const DEFAULT_GRID_MM = 0.125;
const VIA_COST_MM = 4;
/** Narrow tracks are widened again in steps of this length */
const WIDEN_STEP_MM = 1;
const BEND_COST = 0.4;
/** Track length that crosses the preferred direction of its layer is slightly dearer */
const CROSS_COST = 1.15;

const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];

/** Copper laid by this run. Only this may be taken up again to make room for another net. */
interface OwnCopper {
  ids: Set<string>;
  /** How often each net has been displaced; the more often, the dearer the next time */
  ripped: Map<string, number>;
}

const MAX_RIPS_PER_NET = 8;
/** Cost, in grid steps, of every step across copper that would have to be moved */
const RIP_COST = 6;

interface ObstacleMaps {
  /** Cells where a track centre, or a via centre, is not allowed */
  track: Uint8Array;
  via: Uint8Array;
  /** Extra cost of cells that are only taken by copper this run may move */
  softTrack: Float32Array | null;
  softVia: Float32Array | null;
}

interface RouteResult {
  tracks: PCBTrackSegment[];
  vias: PCBVia[];
}

export class AutoRouter {
  /** Routes every missing connection and returns the updated project */
  public static routeProject(project: ApexProject, options: AutoRouteOptions = { maxAttempts: 2, timeBudgetMs: 20_000 }): ApexProject {
    return this.route(project, options).project;
  }

  public static route(project: ApexProject, options: AutoRouteOptions = {}): { project: ApexProject; report: AutoRouteReport } {
    const run = this.run(project, options);
    for (;;) {
      const step = run.next();
      if (step.done) return step.value;
    }
  }

  /** Same as `route`, but lets the page stay responsive and can be cancelled */
  public static async routeAsync(
    project: ApexProject,
    options: AutoRouteOptions = {},
    onProgress?: (p: AutoRouteProgress) => void,
    isCancelled?: () => boolean
  ): Promise<{ project: ApexProject; report: AutoRouteReport } | null> {
    const run = this.run(project, options);
    for (;;) {
      const step = run.next();
      if (step.done) return step.value;
      onProgress?.(step.value);
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (isCancelled?.()) return null;
    }
  }

  private static *run(
    project: ApexProject,
    options: AutoRouteOptions
  ): Generator<AutoRouteProgress, { project: ApexProject; report: AutoRouteReport }> {
    const started = Date.now();
    const budget = options.timeBudgetMs ?? 60_000;
    const maxAttempts = options.maxAttempts ?? 4;
    const { designRules: rules, netGraph } = project;
    const refill = (pcb: PCBData) => (pcb.zones.some((z) => z.isFilled) ? ZoneEngine.refillAllZones(pcb, rules, netGraph) : pcb);

    const base = refill(project.pcb);
    const missing = countByNet(base);
    const requested = sum(missing);
    let best = { pcb: base, left: missing };

    // Short connections first: they have the fewest alternatives
    const lengths = new Map<string, number>();
    RatsnestGenerator.generate(base).forEach((r) =>
      lengths.set(r.netName, (lengths.get(r.netName) || 0) + Math.hypot(r.x2 - r.x1, r.y2 - r.y1))
    );
    const poured = new Set(base.zones.filter((z) => z.isFilled).map((z) => normalizeNet(z.netName)));
    const order = [...missing.keys()].sort((a, b) => lengths.get(a)! - lengths.get(b)!);
    const signals = order.filter((n) => !poured.has(n));

    if (requested > 0) {
      const grid = new RoutingGrid(base, project, options.gridMm ?? DEFAULT_GRID_MM);
      const own: OwnCopper = { ids: new Set(), ripped: new Map() };
      const outOfTime = () => Date.now() - started > budget;
      let queue = [...signals];
      let pcb = base;
      let work = 0;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const limit = work + order.length * 6;
        while (queue.length > 0 && work < limit && !outOfTime()) {
          const netName = queue.shift()!;
          yield { attempt, netName, done: Math.max(0, order.length - queue.length - 1), total: order.length };
          const res = grid.connectNet(pcb, netName, own);
          pcb = res.pcb;
          res.displaced.forEach((n) => !queue.includes(n) && queue.push(n));
          work++;
        }
        // Poured nets are joined to the copper left over after the signals are in place. A pour can
        // be cut into pieces by new tracks, so it is refilled every time.
        pcb = refill(pcb);
        for (let pass = 0; pass < 3; pass++) {
          const open = [...countByNet(pcb).keys()].filter((n) => poured.has(n));
          if (open.length === 0 || outOfTime()) break;
          for (const netName of open) {
            yield { attempt, netName, done: order.length, total: order.length };
            const res = grid.connectNet(pcb, netName, own);
            pcb = refill(res.pcb);
            res.displaced.forEach((n) => !queue.includes(n) && queue.push(n));
          }
        }
        const left = countByNet(pcb);
        if (sum(left) < sum(best.left)) best = { pcb, left };
        if (left.size === 0 || outOfTime()) break;
        queue = [...left.keys()].filter((n) => !poured.has(n));
        if (queue.length === 0) break;
      }
    }

    const unrouted = [...best.left].map(([netName, count]) => ({ netName, count }));
    return {
      project: { ...project, pcb: best.pcb },
      report: {
        requested,
        routed: requested - sum(best.left),
        unrouted,
        tracksAdded: best.pcb.tracks.length - base.tracks.length,
        viasAdded: best.pcb.vias.length - base.vias.length,
        elapsedMs: Date.now() - started,
      },
    };
  }
}

function countByNet(pcb: PCBData): Map<string, number> {
  const out = new Map<string, number>();
  RatsnestGenerator.generate(pcb).forEach((r) => out.set(r.netName, (out.get(r.netName) || 0) + 1));
  return out;
}

function sum(m: Map<string, number>): number {
  let n = 0;
  m.forEach((v) => (n += v));
  return n;
}

let idCounter = 0;
const newId = (prefix: string) => `${prefix}_auto_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;

/** Search space for one board */
class RoutingGrid {
  private readonly layers: PCBLayerId[];
  private readonly pitch: number;
  private readonly x0: number;
  private readonly y0: number;
  private readonly nx: number;
  private readonly ny: number;
  private readonly plane: number;
  /** Distance of every grid point to the board edge or a mounting hole, less the required gap */
  private readonly edgeRoom: Float32Array;
  private readonly cost: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Int32Array;
  private generation = 0;

  constructor(
    pcb: PCBData,
    private readonly project: ApexProject,
    gridMm: number
  ) {
    this.layers = boardCopperLayers(pcb);
    const outline = pcb.boardOutline.length >= 3 ? pcb.boardOutline : null;
    const pts = outline || collectCopperItems(pcb).map((i) => i.anchor);
    const margin = outline ? 0 : 5;
    const b = pts.reduce(
      (acc, p) => ({ x0: Math.min(acc.x0, p.x), y0: Math.min(acc.y0, p.y), x1: Math.max(acc.x1, p.x), y1: Math.max(acc.y1, p.y) }),
      { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
    );
    this.x0 = Math.floor(2 * (b.x0 - margin)) / 2;
    this.y0 = Math.floor(2 * (b.y0 - margin)) / 2;
    const w = b.x1 + margin - this.x0;
    const h = b.y1 + margin - this.y0;
    this.pitch = Math.max(gridMm, Math.sqrt((w * h * this.layers.length) / MAX_CELLS));
    this.nx = Math.floor(w / this.pitch) + 1;
    this.ny = Math.floor(h / this.pitch) + 1;
    this.plane = this.nx * this.ny;
    const cells = this.plane * this.layers.length;
    this.cost = new Float32Array(cells);
    this.from = new Int32Array(cells);
    this.stamp = new Int32Array(cells);

    this.edgeRoom = new Float32Array(this.plane).fill(1e6);
    const edge = project.designRules.boardEdgeClearance || 0;
    if (outline) {
      for (let iy = 0, i = 0; iy < this.ny; iy++) {
        for (let ix = 0; ix < this.nx; ix++, i++) {
          const p = this.point(ix, iy);
          let d = Infinity;
          for (let k = 0; k < outline.length; k++) {
            d = Math.min(d, pointToSegmentDistance(p, outline[k], outline[(k + 1) % outline.length]));
          }
          this.edgeRoom[i] = pointInPolygon(p, outline) ? d - edge : -1;
        }
      }
    }
    boardHoles(pcb).forEach((hole) => {
      if (hole.plated) return;
      const gap = hole.kind === 'mounting' ? edge : project.designRules.defaultNetClass.clearance;
      this.eachCell(hole.shape, gap + 3, (i, d) => {
        this.edgeRoom[i] = Math.min(this.edgeRoom[i], d - gap);
      });
    });
  }

  private point(ix: number, iy: number): Point2D {
    return { x: this.x0 + ix * this.pitch, y: this.y0 + iy * this.pitch };
  }

  /** Visits grid points within `reach` of a shape with their exact distance to it */
  private eachCell(shape: CopperShape, reach: number, visit: (index: number, distance: number) => void): void {
    const b = shapeBounds(shape, reach);
    const ix0 = Math.max(0, Math.ceil((b.minX - this.x0) / this.pitch));
    const ix1 = Math.min(this.nx - 1, Math.floor((b.maxX - this.x0) / this.pitch));
    const iy0 = Math.max(0, Math.ceil((b.minY - this.y0) / this.pitch));
    const iy1 = Math.min(this.ny - 1, Math.floor((b.maxY - this.y0) / this.pitch));
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const d = pointToShapeDistance(this.point(ix, iy), shape);
        if (d < reach) visit(iy * this.nx + ix, d);
      }
    }
  }

  /**
   * Joins all clusters of a net, as far as the rules allow. When there is no way through, copper
   * this run laid for other nets is taken up; those nets are returned to be connected again.
   */
  public connectNet(pcb: PCBData, netName: string, own: OwnCopper): { pcb: PCBData; displaced: Set<string> } {
    const { designRules: rules, netGraph } = this.project;
    const cls = resolveNetClass(netName, rules, netGraph);
    const widths = [...new Set([cls.trackWidth, Math.min(cls.trackWidth, rules.defaultNetClass.trackWidth), rules.minTrackWidth])]
      .filter((w) => w >= rules.minTrackWidth - 1e-9)
      .sort((a, b) => b - a);

    const displaced = new Set<string>();
    const givenUp = new Set<string>();
    let current = pcb;
    let maps: ObstacleMaps[] = [];
    const commit = (added: RouteResult) => {
      [...added.tracks, ...added.vias].forEach((c) => own.ids.add(c.id));
      current = { ...current, tracks: [...current.tracks, ...added.tracks], vias: [...current.vias, ...added.vias] };
      maps = [];
    };

    for (;;) {
      const clusters = (CopperConnectivity.clustersByNet(current).get(netName) || []).filter((c) => c.items.some((i) => i.kind === 'pad'));
      if (clusters.length < 2) break;
      clusters.sort((a, b) => a.items.length + a.islands.length * 1000 - (b.items.length + b.islands.length * 1000));
      const start = clusters.find((c) => !givenUp.has(clusterKey(c)));
      if (!start) break;
      const others = clusters.filter((c) => c !== start);

      let added: RouteResult | null = null;
      // Necking down can get a connection through a gap the class width does not fit
      for (let k = 0; k < widths.length && !added; k++) {
        maps[k] = maps[k] || this.obstacles(current, netName, widths[k], cls);
        const path = this.search(start, others, maps[k], widths[k]);
        added = path && this.toCopper(path, netName, widths[k], cls, current, start, clusters);
      }
      if (added) {
        commit(added);
        continue;
      }

      const width = Math.min(cls.trackWidth, rules.defaultNetClass.trackWidth);
      const path = this.search(start, others, this.obstacles(current, netName, width, cls, own), width);
      const cleared = path && this.takeUp(path, netName, width, cls, current, own);
      const replacement = cleared && this.toCopper(path, netName, width, cls, cleared.pcb, start, clusters);
      if (cleared && replacement) {
        current = cleared.pcb;
        cleared.nets.forEach((n) => {
          displaced.add(n);
          own.ripped.set(n, (own.ripped.get(n) || 0) + 1);
        });
        commit(replacement);
      } else {
        givenUp.add(clusterKey(start));
      }
    }
    return { pcb: current, displaced };
  }

  /** Removes this run's copper of other nets that a new path would touch, with the stubs that remain */
  private takeUp(path: number[], netName: string, width: number, cls: NetClass, pcb: PCBData, own: OwnCopper): { pcb: PCBData; nets: Set<string> } | null {
    const { designRules: rules, netGraph } = this.project;
    const { tracks, vias } = this.pathCopper(path, netName, width, cls);
    const copper = boardCopperLayers(pcb);
    const shapes = [
      ...tracks.map((t) => ({ layers: [t.layer], shape: segmentShape(t.x1, t.y1, t.x2, t.y2, t.width) })),
      ...vias.map((v) => ({ layers: copper, shape: circleShape(v.x, v.y, v.diameter) })),
    ];
    const removed = new Set<string>();
    const nets = new Set<string>();
    collectCopperItems(pcb).forEach((item) => {
      if (item.netName === netName || !own.ids.has(item.objectId)) return;
      const gap = requiredClearance(netName, item.netName, rules, netGraph);
      if (shapes.some((s) => s.layers.some((l) => item.layers.includes(l)) && shapeDistance(s.shape, item.shape) < gap)) {
        removed.add(item.objectId);
        nets.add(item.netName);
      }
    });
    if (removed.size === 0) return null;
    let next: PCBData = { ...pcb, tracks: pcb.tracks.filter((t) => !removed.has(t.id)), vias: pcb.vias.filter((v) => !removed.has(v.id)) };
    nets.forEach((net) => (next = pruneStubs(next, net, own.ids)));
    return { pcb: next, nets };
  }

  private obstacles(pcb: PCBData, netName: string, width: number, cls: NetClass, own?: OwnCopper): ObstacleMaps {
    const { designRules: rules, netGraph } = this.project;
    const track = new Uint8Array(this.plane * this.layers.length);
    const via = new Uint8Array(this.plane);
    const softTrack = own ? new Float32Array(track.length) : null;
    const softVia = own ? new Float32Array(this.plane) : null;
    // Cell centres are exact, but a diagonal step can dip closer to a corner in between
    const slack = this.pitch * 0.08;
    const half = width / 2 + slack;
    const viaHalf = cls.viaDiameter / 2 + slack;

    for (let i = 0; i < this.plane; i++) {
      if (this.edgeRoom[i] < half) for (let l = 0; l < this.layers.length; l++) track[l * this.plane + i] = 1;
      if (this.edgeRoom[i] < viaHalf) via[i] = 1;
    }
    collectCopperItems(pcb).forEach((item) => {
      if (item.netName === netName) {
        // Vias in solder pads wick solder away from the joint
        if (item.pad?.type === 'smd') this.eachCell(item.shape, viaHalf, (i) => (via[i] = 1));
        return;
      }
      const gap = requiredClearance(netName, item.netName, rules, netGraph);
      const layerIdx = item.layers.map((l) => this.layers.indexOf(l)).filter((l) => l >= 0);
      const rips = own?.ripped.get(item.netName) || 0;
      if (own?.ids.has(item.objectId) && rips < MAX_RIPS_PER_NET) {
        const price = RIP_COST * (1 + rips);
        this.eachCell(item.shape, gap + Math.max(half, viaHalf), (i, d) => {
          if (d < gap + half) layerIdx.forEach((l) => (softTrack![l * this.plane + i] = Math.max(softTrack![l * this.plane + i], price)));
          if (d < gap + viaHalf) softVia![i] = Math.max(softVia![i], price * 4);
        });
        return;
      }
      this.eachCell(item.shape, gap + Math.max(half, viaHalf), (i, d) => {
        if (d < gap + half) layerIdx.forEach((l) => (track[l * this.plane + i] = 1));
        if (d < gap + viaHalf) via[i] = 1;
      });
    });
    const holeGap = rules.minClearance || 0.25;
    boardHoles(pcb).filter((h) => !(own && h.kind === 'via' && own.ids.has(h.ownerId!) && softVia)).forEach((h) =>
      this.eachCell(h.shape, holeGap + cls.viaDrill / 2 + slack, (i) => (via[i] = 1))
    );
    (pcb.keepouts || []).forEach((k) => {
      if (k.points.length < 3 || !(k.noTracks || k.noVias)) return;
      for (let iy = 0, i = 0; iy < this.ny; iy++) {
        for (let ix = 0; ix < this.nx; ix++, i++) {
          const p = this.point(ix, iy);
          let d = Infinity;
          for (let e = 0; e < k.points.length; e++) d = Math.min(d, pointToSegmentDistance(p, k.points[e], k.points[(e + 1) % k.points.length]));
          if (pointInPolygon(p, k.points)) d = 0;
          if (k.noVias && d < viaHalf) via[i] = 1;
          if (k.noTracks && d < half) {
            this.layers.forEach((l, li) => {
              if (k.layer === 'All' || k.layer === l) track[li * this.plane + i] = 1;
            });
          }
        }
      }
    });
    return { track, via, softTrack, softVia };
  }

  /** Grid nodes that lie on the copper of a cluster and may carry a track */
  private clusterCells(cluster: CopperCluster, blocked: Uint8Array, width: number): number[] {
    const cells: number[] = [];
    cluster.items.forEach((item) => {
      const overlap = -0.02;
      item.layers.forEach((layer) => {
        const l = this.layers.indexOf(layer);
        if (l < 0) return;
        this.eachCell(item.shape, overlap + 1e-9, (i) => {
          const node = l * this.plane + i;
          if (!blocked[node]) cells.push(node);
        });
      });
    });
    cluster.islands.forEach((island) => {
      const l = this.layers.indexOf(island.zone.layer);
      if (l < 0) return;
      const poly = island.polygon;
      const inset = Math.ceil(width / 2 / this.pitch);
      for (let iy = 0; iy < this.ny; iy++) {
        const y = this.y0 + iy * this.pitch;
        const xs: number[] = [];
        for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
          const a = poly[k];
          const b = poly[j];
          if (a.y > y !== b.y > y) xs.push(((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x);
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const from = Math.max(0, Math.ceil((xs[k] - this.x0) / this.pitch) + inset);
          const to = Math.min(this.nx - 1, Math.floor((xs[k + 1] - this.x0) / this.pitch) - inset);
          for (let ix = from; ix <= to; ix++) {
            const node = l * this.plane + iy * this.nx + ix;
            if (!blocked[node]) cells.push(node);
          }
        }
      }
    });
    return cells;
  }

  private search(
    start: CopperCluster,
    others: CopperCluster[],
    maps: ObstacleMaps,
    width: number
  ): number[] | null {
    const sources = this.clusterCells(start, maps.track, width);
    if (sources.length === 0) return null;
    const goal = new Uint8Array(this.plane * this.layers.length);
    let gx0 = Infinity;
    let gy0 = Infinity;
    let gx1 = -Infinity;
    let gy1 = -Infinity;
    let goals = 0;
    others.forEach((c) =>
      this.clusterCells(c, maps.track, width).forEach((node) => {
        goal[node] = 1;
        goals++;
        const i = node % this.plane;
        const ix = i % this.nx;
        const iy = (i - ix) / this.nx;
        if (ix < gx0) gx0 = ix;
        if (ix > gx1) gx1 = ix;
        if (iy < gy0) gy0 = iy;
        if (iy > gy1) gy1 = iy;
      })
    );
    if (goals === 0) return null;

    const h = (ix: number, iy: number) => {
      const dx = ix < gx0 ? gx0 - ix : ix > gx1 ? ix - gx1 : 0;
      const dy = iy < gy0 ? gy0 - iy : iy > gy1 ? iy - gy1 : 0;
      return dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx;
    };

    const gen = ++this.generation;
    const heap = new MinHeap();
    const viaCost = VIA_COST_MM / this.pitch;
    sources.forEach((node) => {
      if (this.stamp[node] === gen) return;
      this.stamp[node] = gen;
      this.cost[node] = 0;
      this.from[node] = -1;
      const i = node % this.plane;
      const ix = i % this.nx;
      heap.push(node, h(ix, (i - ix) / this.nx));
    });

    while (heap.size > 0) {
      const key = heap.topKey();
      const node = heap.pop();
      const i = node % this.plane;
      const l = (node - i) / this.plane;
      const ix = i % this.nx;
      const iy = (i - ix) / this.nx;
      const g = this.cost[node];
      if (key > g + h(ix, iy) + 1e-3) continue; // superseded by a cheaper entry
      if (goal[node]) {
        const path = [node];
        while (this.from[path[path.length - 1]] >= 0) path.push(this.from[path[path.length - 1]]);
        return path.reverse();
      }
      const prev = this.from[node];
      const step = prev >= 0 && Math.abs(node - prev) < this.plane / 2 ? node - prev : 0;

      for (let d = 0; d < 8; d++) {
        const jx = ix + DX[d];
        const jy = iy + DY[d];
        if (jx < 0 || jy < 0 || jx >= this.nx || jy >= this.ny) continue;
        const delta = DY[d] * this.nx + DX[d];
        const next = node + delta;
        if (maps.track[next]) continue;
        const straight = DX[d] === 0 || DY[d] === 0;
        let c = straight ? 1 : 1.4142;
        if (straight && this.layers.length > 1 && (l % 2 === 0 ? DX[d] === 0 : DY[d] === 0)) c *= CROSS_COST;
        if (step !== 0 && step !== delta) c += BEND_COST;
        if (maps.softTrack) c += maps.softTrack[next];
        this.relax(next, node, g + c, gen, heap, h(jx, jy));
      }
      if (!maps.via[i]) {
        for (let m = 0; m < this.layers.length; m++) {
          const next = m * this.plane + i;
          if (m !== l && !maps.track[next]) this.relax(next, node, g + viaCost + (maps.softVia ? maps.softVia[i] + maps.softTrack![next] : 0), gen, heap, h(ix, iy));
        }
      }
    }
    return null;
  }

  private relax(next: number, node: number, cost: number, gen: number, heap: MinHeap, h: number): void {
    if (this.stamp[next] === gen && this.cost[next] <= cost + 1e-4) return;
    this.stamp[next] = gen;
    this.cost[next] = cost;
    this.from[next] = node;
    heap.push(next, cost + h);
  }

  /** Tracks and vias along a grid path */
  private pathCopper(path: number[], netName: string, width: number, cls: NetClass): RouteResult & { ends: [GridNode, GridNode] } {
    const { netGraph } = this.project;
    const netId = netGraph?.nets?.[netName]?.id || `net_${netName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
    const nodes = path.map((node) => {
      const i = node % this.plane;
      const ix = i % this.nx;
      return { l: (node - i) / this.plane, ix, iy: (i - ix) / this.nx };
    });
    const round = (v: number) => Math.round(v * 1e4) / 1e4;
    const at = (n: { ix: number; iy: number }) => {
      const p = this.point(n.ix, n.iy);
      return { x: round(p.x), y: round(p.y) };
    };
    const tracks: PCBTrackSegment[] = [];
    const vias: PCBVia[] = [];
    const addTrack = (a: Point2D, b: Point2D, l: number) => {
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-4) return;
      tracks.push({ id: newId('trk'), netId, netName, layer: this.layers[l], x1: a.x, y1: a.y, x2: b.x, y2: b.y, width });
    };

    let runStart = 0;
    for (let k = 1; k < nodes.length; k++) {
      const a = nodes[k - 1];
      const b = nodes[k];
      if (a.l !== b.l) {
        addTrack(at(nodes[runStart]), at(a), a.l);
        vias.push({
          id: newId('via'), netId, netName, ...at(a), diameter: cls.viaDiameter, drillDiameter: cls.viaDrill,
          startLayer: this.layers[0], endLayer: this.layers[this.layers.length - 1], type: 'through',
        });
        runStart = k;
        continue;
      }
      const c = nodes[k + 1];
      if (!c || c.l !== b.l) continue;
      if (c.ix - b.ix !== b.ix - a.ix || c.iy - b.iy !== b.iy - a.iy) {
        addTrack(at(nodes[runStart]), at(b), b.l);
        runStart = k;
      }
    }
    addTrack(at(nodes[runStart]), at(nodes[nodes.length - 1]), nodes[nodes.length - 1].l);
    return { tracks, vias, ends: [nodes[0], nodes[nodes.length - 1]] };
  }

  private toCopper(
    path: number[],
    netName: string,
    width: number,
    cls: NetClass,
    pcb: PCBData,
    start: CopperCluster,
    clusters: CopperCluster[]
  ): RouteResult | null {
    const { designRules: rules, netGraph } = this.project;
    const { tracks, vias, ends } = this.pathCopper(path, netName, width, cls);
    const items = collectCopperItems(pcb);
    const clear = (t: PCBTrackSegment) => InteractiveRouter.checkCollisions([t], netName, t.layer, t.width, pcb, rules, netGraph, items).length === 0;
    // End the track on the pad centre when there is room, so it follows the pad when parts move
    const stub = (node: GridNode, group: CopperCluster[]) => {
      const p = this.point(node.ix, node.iy);
      const layer = this.layers[node.l];
      let pad: CopperItem | undefined;
      group.forEach((c) =>
        c.items.forEach((item) => {
          if (item.kind === 'pad' && item.layers.includes(layer) && pointToShapeDistance(p, item.shape) <= 0) pad = item;
        })
      );
      if (!pad || Math.hypot(pad.anchor.x - p.x, pad.anchor.y - p.y) < 1e-4) return;
      const track: PCBTrackSegment = {
        id: newId('trk'), netId: tracks[0]?.netId || pad.pad?.netId || '', netName, layer, x1: p.x, y1: p.y,
        x2: Math.round(pad.anchor.x * 1e4) / 1e4, y2: Math.round(pad.anchor.y * 1e4) / 1e4, width,
      };
      if (clear(track)) tracks.push(track);
    };
    const legal =
      tracks.every(clear) && vias.every((v) => InteractiveRouter.checkViaCollisions(v, netName, pcb, rules, netGraph, items).length === 0);
    if (!legal || tracks.length + vias.length === 0) return null;
    if (width < cls.trackWidth) {
      const widened = tracks.flatMap((t) => this.widen(t, cls, clear));
      tracks.splice(0, tracks.length, ...widened);
    }
    stub(ends[0], [start]);
    stub(ends[1], clusters.filter((c) => c !== start));
    return { tracks, vias };
  }

  /** Gives a necked-down track its class width back wherever there is room for it */
  private widen(track: PCBTrackSegment, cls: NetClass, clear: (t: PCBTrackSegment) => boolean): PCBTrackSegment[] {
    const wider = [cls.trackWidth, Math.min(cls.trackWidth, this.project.designRules.defaultNetClass.trackWidth)].filter((w) => w > track.width);
    const steps = Math.max(1, Math.round(Math.hypot(track.x2 - track.x1, track.y2 - track.y1) / WIDEN_STEP_MM));
    const at = (k: number) => ({
      x: Math.round((track.x1 + ((track.x2 - track.x1) * k) / steps) * 1e4) / 1e4,
      y: Math.round((track.y1 + ((track.y2 - track.y1) * k) / steps) * 1e4) / 1e4,
    });
    const out: PCBTrackSegment[] = [];
    for (let k = 0; k < steps; k++) {
      const a = at(k);
      const b = at(k + 1);
      const piece = { ...track, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      const width = wider.find((w) => clear({ ...piece, width: w })) ?? track.width;
      const last = out[out.length - 1];
      if (last && last.width === width) Object.assign(last, { x2: b.x, y2: b.y });
      else out.push({ ...piece, id: out.length === 0 ? track.id : newId('trk'), width });
    }
    return out;
  }
}

interface GridNode {
  l: number;
  ix: number;
  iy: number;
}

/** Removes tracks and vias of a net, out of `ids`, that no longer lead anywhere */
function pruneStubs(pcb: PCBData, netName: string, ids: Set<string>): PCBData {
  let current = pcb;
  for (;;) {
    const items = collectCopperItems(current).filter((i) => i.netName === netName);
    const islands = filledIslands(current).filter((z) => z.netName === netName);
    const touches = (item: CopperItem, layers: PCBLayerId[], p: Point2D, reach: number) =>
      items.some((o) => o !== item && o.layers.some((l) => layers.includes(l)) && pointToShapeDistance(p, o.shape) <= reach) ||
      islands.some((z) => layers.includes(z.zone.layer) && pointInPolygon(p, z.polygon));
    const dead = new Set<string>();
    items.forEach((item) => {
      if (!ids.has(item.objectId)) return;
      const t = item.track;
      if (t && !(touches(item, item.layers, { x: t.x1, y: t.y1 }, 1e-3) && touches(item, item.layers, { x: t.x2, y: t.y2 }, 1e-3))) dead.add(t.id);
      if (item.via && item.layers.filter((l) => touches(item, [l], item.anchor, 1e-3)).length < 2) dead.add(item.via.id);
    });
    if (dead.size === 0) return current;
    current = { ...current, tracks: current.tracks.filter((t) => !dead.has(t.id)), vias: current.vias.filter((v) => !dead.has(v.id)) };
  }
}

function clusterKey(c: CopperCluster): string {
  return c.items.map((i) => i.id).sort().join('|');
}

class MinHeap {
  private keys: number[] = [];
  private nodes: number[] = [];

  public get size(): number {
    return this.nodes.length;
  }

  public topKey(): number {
    return this.keys[0];
  }

  public push(node: number, key: number): void {
    const { keys, nodes } = this;
    let i = nodes.length;
    nodes.push(node);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p];
      nodes[i] = nodes[p];
      i = p;
    }
    keys[i] = key;
    nodes[i] = node;
  }

  public pop(): number {
    const { keys, nodes } = this;
    const top = nodes[0];
    const key = keys.pop()!;
    const node = nodes.pop()!;
    const n = nodes.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c];
        nodes[i] = nodes[c];
        i = c;
      }
      keys[i] = key;
      nodes[i] = node;
    }
    return top;
  }
}
