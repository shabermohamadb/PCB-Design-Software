/**
 * FLOZ ECA - Coupled differential pair routing
 * Routes the second conductor as a true parallel of the first, so the edge-to-edge gap stays
 * constant through every bend, and reports the resulting length difference.
 */

import { Point2D } from '@core/types';
import { RouteSegment, InteractiveRouter } from './router';

export interface DiffPairRouteResult {
  pSegments: RouteSegment[];
  nSegments: RouteSegment[];
  pLength: number;
  nLength: number;
  skewMm: number;
}

const length = (segs: RouteSegment[]) => segs.reduce((n, s) => n + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);

/** Name of the other half of a pair (USB_DP and USB_DM, CLK+ and CLK-, RX_P and RX_N), if any */
export function diffPairPartner(netName: string): string | null {
  const rules: Array<[RegExp, string]> = [
    [/\+$/, '-'],
    [/-$/, '+'],
    [/_P$/, '_N'],
    [/_N$/, '_P'],
    [/(^|_|\/)DP$/, '$1DM'],
    [/(^|_|\/)DM$/, '$1DP'],
    [/(^|_|\/)D\+$/, '$1D-'],
  ];
  for (const [re, to] of rules) if (re.test(netName)) return netName.replace(re, to);
  return null;
}

/** Parallel of a path at a signed distance to its left, with mitred corners */
export function offsetPath(path: RouteSegment[], distance: number): RouteSegment[] {
  const segs = path.filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 1e-9);
  if (segs.length === 0) return [];
  const moved = segs.map((s) => {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    const nx = (-(s.y2 - s.y1) / len) * distance;
    const ny = ((s.x2 - s.x1) / len) * distance;
    return { x1: s.x1 + nx, y1: s.y1 + ny, x2: s.x2 + nx, y2: s.y2 + ny };
  });
  for (let i = 0; i + 1 < moved.length; i++) {
    const a = moved[i];
    const b = moved[i + 1];
    const ax = a.x2 - a.x1;
    const ay = a.y2 - a.y1;
    const bx = b.x2 - b.x1;
    const by = b.y2 - b.y1;
    const det = ax * by - ay * bx;
    if (Math.abs(det) < 1e-12) continue;
    const t = ((b.x1 - a.x1) * by - (b.y1 - a.y1) * bx) / det;
    a.x2 = b.x1 = a.x1 + t * ax;
    a.y2 = b.y1 = a.y1 + t * ay;
  }
  return moved;
}

export class DiffPairRouter {
  /** Gap and width are edge-to-edge copper dimensions in mm */
  public static computeDiffPair(
    pStart: Point2D,
    nStart: Point2D,
    pEnd: Point2D,
    gap: number = 0.2,
    width: number = 0.2,
    posture: 0 | 1 = 0
  ): DiffPairRouteResult {
    const pSegments = InteractiveRouter.compute45DegreePath(pStart, pEnd, posture);
    const first = pSegments[0];
    // Which side of the first segment the other conductor starts on
    const side = (first.x2 - first.x1) * (nStart.y - first.y1) - (first.y2 - first.y1) * (nStart.x - first.x1);
    const parallel = offsetPath(pSegments, (side >= 0 ? 1 : -1) * (width + gap));
    const lead = parallel[0];
    const nSegments =
      lead && Math.hypot(lead.x1 - nStart.x, lead.y1 - nStart.y) > 1e-6
        ? [{ x1: nStart.x, y1: nStart.y, x2: lead.x1, y2: lead.y1 }, ...parallel]
        : parallel;
    const pLength = length(pSegments);
    const nLength = length(nSegments);
    return { pSegments, nSegments, pLength, nLength, skewMm: Math.abs(pLength - nLength) };
  }
}
