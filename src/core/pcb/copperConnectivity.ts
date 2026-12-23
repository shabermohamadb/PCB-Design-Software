/**
 * FLOZ ECA - Physical copper connectivity
 *
 * Works out which pads, tracks, vias and filled zones really touch, layer by layer, using exact
 * geometry and a union-find. The result drives the ratsnest, the unconnected-net check and the
 * short-circuit check.
 */

import { PCBData, PCBZone, Point2D } from '../types';
import { CopperItem, collectCopperItems, normalizeNet } from './boardItems';
import { SpatialGrid, boundsOverlap, pointInPolygon, shapeBounds, shapeDistance, shapeTouchesPolygon } from '../geometry/shapes';

/** Copper closer than this is treated as touching. Below any fabrication tolerance. */
export const TOUCH_TOLERANCE = 1e-4;

export class DisjointSet {
  private parent: number[];
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
  }
  public find(i: number): number {
    let root = i;
    while (this.parent[root] !== root) root = this.parent[root];
    while (this.parent[i] !== root) {
      const next = this.parent[i];
      this.parent[i] = root;
      i = next;
    }
    return root;
  }
  public union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

export interface FilledIsland {
  zone: PCBZone;
  polygon: Point2D[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  netName: string;
}

export function polygonBounds(points: Point2D[]) {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of points) {
    if (p.x < b.minX) b.minX = p.x;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.y > b.maxY) b.maxY = p.y;
  }
  return b;
}

/** Copper islands of every zone that has been filled. Unfilled zones contribute no copper. */
export function filledIslands(pcb: PCBData): FilledIsland[] {
  const out: FilledIsland[] = [];
  (pcb.zones || []).forEach((zone) => {
    if (!zone.isFilled) return;
    (zone.filledPolygons || []).forEach((polygon) => {
      if (polygon.length >= 3) out.push({ zone, polygon, bounds: polygonBounds(polygon), netName: normalizeNet(zone.netName) });
    });
  });
  return out;
}

export interface CopperCluster {
  /** Items of one net that are joined by copper */
  items: CopperItem[];
  islands: FilledIsland[];
}

export class CopperConnectivity {
  /**
   * Groups the copper of each net into physically connected clusters. A fully routed net has
   * exactly one cluster that contains pads.
   */
  public static clustersByNet(pcb: PCBData): Map<string, CopperCluster[]> {
    const items = collectCopperItems(pcb);
    const islands = filledIslands(pcb);
    const set = new DisjointSet(items.length + islands.length);

    const grid = new SpatialGrid<number>(2);
    items.forEach((item, i) => {
      if (!item.netName) return;
      for (const j of grid.query(item.bounds, TOUCH_TOLERANCE)) {
        const other = items[j];
        if (other.netName !== item.netName || !other.layers.some((l) => item.layers.includes(l))) continue;
        if (set.find(i) === set.find(j)) continue;
        if (shapeDistance(item.shape, other.shape) <= TOUCH_TOLERANCE) set.union(i, j);
      }
      grid.insert(i, item.bounds);
    });

    islands.forEach((island, k) => {
      if (!island.netName) return;
      for (const i of grid.query(island.bounds, TOUCH_TOLERANCE)) {
        const item = items[i];
        if (item.netName !== island.netName || !item.layers.includes(island.zone.layer)) continue;
        if (set.find(i) !== set.find(items.length + k) && shapeTouchesPolygon(item.shape, island.polygon, TOUCH_TOLERANCE)) set.union(i, items.length + k);
      }
      // Overlapping zones of the same net on the same layer are one conductor
      for (let m = 0; m < k; m++) {
        const other = islands[m];
        if (other.netName !== island.netName || other.zone.layer !== island.zone.layer) continue;
        if (!boundsOverlap(other.bounds, island.bounds)) continue;
        if (shapesTouch(island.polygon, other.polygon)) set.union(items.length + m, items.length + k);
      }
    });

    const byRoot = new Map<number, CopperCluster>();
    const byNet = new Map<string, CopperCluster[]>();
    const clusterFor = (index: number, net: string) => {
      const root = set.find(index);
      let cluster = byRoot.get(root);
      if (!cluster) {
        cluster = { items: [], islands: [] };
        byRoot.set(root, cluster);
        const list = byNet.get(net);
        if (list) list.push(cluster);
        else byNet.set(net, [cluster]);
      }
      return cluster;
    };
    items.forEach((item, i) => item.netName && clusterFor(i, item.netName).items.push(item));
    islands.forEach((island, k) => island.netName && clusterFor(items.length + k, island.netName).islands.push(island));
    return byNet;
  }
}

function shapesTouch(a: Point2D[], b: Point2D[]): boolean {
  const near = polygonBounds(b);
  for (let i = 0; i < a.length; i++) {
    const seg = { core: [a[i], a[(i + 1) % a.length]], radius: 0 };
    if (!boundsOverlap(shapeBounds(seg), near, TOUCH_TOLERANCE)) continue;
    if (shapeTouchesPolygon(seg, b, TOUCH_TOLERANCE)) return true;
  }
  return pointInPolygon(b[0], a);
}
