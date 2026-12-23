/**
 * FLOZ ECA - Ratsnest generator
 * Shortest set of airwires still needed to join every pad of each net, given the copper that is
 * really on the board (tracks, vias, layers and filled zones).
 */

import { PCBData, Point2D } from '../types';
import { CopperCluster, CopperConnectivity } from './copperConnectivity';

export interface RatsnestLine {
  id: string;
  netName: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Points of a cluster an airwire may start from */
function anchors(cluster: CopperCluster): Point2D[] {
  const pts: Point2D[] = [];
  cluster.items.forEach((item) => {
    if (item.track) pts.push({ x: item.track.x1, y: item.track.y1 }, { x: item.track.x2, y: item.track.y2 });
    else pts.push(item.anchor);
  });
  return pts;
}

export class RatsnestGenerator {
  public static generate(pcb: PCBData): RatsnestLine[] {
    const lines: RatsnestLine[] = [];

    CopperConnectivity.clustersByNet(pcb).forEach((all, netName) => {
      // Copper without a pad does not need connecting; DRC reports it separately as dangling
      const clusters = all.filter((c) => c.items.some((i) => i.kind === 'pad'));
      if (clusters.length < 2) return;

      const points = clusters.map(anchors);
      const n = clusters.length;
      const best = Array.from({ length: n }, () => ({ dist: Infinity, from: 0, a: points[0][0], b: points[0][0] }));
      const inTree = new Array<boolean>(n).fill(false);

      const relax = (u: number) => {
        for (let v = 0; v < n; v++) {
          if (inTree[v]) continue;
          for (const a of points[u]) {
            for (const b of points[v]) {
              const dist = Math.hypot(a.x - b.x, a.y - b.y);
              if (dist < best[v].dist) best[v] = { dist, from: u, a, b };
            }
          }
        }
      };

      inTree[0] = true;
      relax(0);
      for (let k = 1; k < n; k++) {
        let v = -1;
        for (let i = 0; i < n; i++) if (!inTree[i] && (v < 0 || best[i].dist < best[v].dist)) v = i;
        const { a, b, from } = best[v];
        lines.push({ id: `rat_${netName}_${from}_${v}`, netName, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        inTree[v] = true;
        relax(v);
      }
    });

    return lines;
  }
}
