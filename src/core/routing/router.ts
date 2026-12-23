/**
 * FLOZ ECA - Interactive 45-Degree Octilinear PCB Router
 * Computes 45° multi-segment track paths, pad hit testing, same-net validation and exact
 * clearance checks for tracks and vias while routing.
 */

import {
  PCBData,
  PCBTrackSegment,
  PCBPad,
  PCBFootprintInstance,
  Point2D,
  PCBLayerId,
  DesignRules,
  NetGraph,
  PCBVia,
} from '@core/types';
import {
  CopperItem,
  boardCopperLayers,
  boardHoles,
  collectCopperItems,
  normalizeNet,
  padCopperLayers,
  padWorldPosition,
  padWorldShape,
  requiredClearance,
  viaCopperLayers,
} from '../pcb/boardItems';
import {
  boundsOverlap,
  circleShape,
  pointInPolygon,
  pointToShapeDistance,
  segmentShape,
  shapeBounds,
  shapeDistance,
  shapeToOutlineDistance,
  shapeToPolygonDistance,
  CopperShape,
} from '../geometry/shapes';

export interface RouteSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface CollisionViolation {
  x: number;
  y: number;
  obstacleType: 'pad' | 'track' | 'via' | 'hole' | 'edge' | 'keepout';
  obstacleNet: string;
  /** Edge-to-edge distance in mm. Zero or less means the copper touches. */
  distance: number;
  /** Edge-to-edge distance the design rules ask for */
  requiredClearance: number;
}

export interface PadHitInfo {
  footprint: PCBFootprintInstance;
  pad: PCBPad;
  worldPos: Point2D;
  netName: string;
}

export type RoutingMode = '45' | '90' | 'free';

export class InteractiveRouter {
  /**
   * Computes 45-degree octilinear route segments from start point to current mouse position.
   * Posture 0: Orthogonal first, then 45-degree diagonal.
   * Posture 1: 45-degree diagonal first, then orthogonal.
   */
  public static compute45DegreePath(
    start: Point2D,
    end: Point2D,
    posture: 0 | 1 = 0
  ): RouteSegment[] {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    // If perfectly aligned horizontally, vertically, or 45-degree
    if (absDx === 0 || absDy === 0 || Math.abs(absDx - absDy) < 1e-4) {
      return [{ x1: start.x, y1: start.y, x2: end.x, y2: end.y }];
    }

    const segments: RouteSegment[] = [];

    if (posture === 0) {
      // Horizontal/Vertical dominant first
      if (absDx > absDy) {
        // First segment horizontal, second segment 45 deg
        const intermediateX = end.x - Math.sign(dx) * absDy;
        segments.push({ x1: start.x, y1: start.y, x2: intermediateX, y2: start.y });
        segments.push({ x1: intermediateX, y1: start.y, x2: end.x, y2: end.y });
      } else {
        // First segment vertical, second segment 45 deg
        const intermediateY = end.y - Math.sign(dy) * absDx;
        segments.push({ x1: start.x, y1: start.y, x2: start.x, y2: intermediateY });
        segments.push({ x1: start.x, y1: intermediateY, x2: end.x, y2: end.y });
      }
    } else {
      // 45-degree diagonal first
      const diagonalDist = Math.min(absDx, absDy);
      const intermediateX = start.x + Math.sign(dx) * diagonalDist;
      const intermediateY = start.y + Math.sign(dy) * diagonalDist;
      segments.push({ x1: start.x, y1: start.y, x2: intermediateX, y2: intermediateY });
      segments.push({ x1: intermediateX, y1: intermediateY, x2: end.x, y2: end.y });
    }

    return segments;
  }

  /**
   * Computes 90-degree orthogonal route segments from start point to mouse position.
   */
  public static compute90DegreePath(
    start: Point2D,
    end: Point2D,
    posture: 0 | 1 = 0
  ): RouteSegment[] {
    if (start.x === end.x || start.y === end.y) {
      return [{ x1: start.x, y1: start.y, x2: end.x, y2: end.y }];
    }

    if (posture === 0) {
      // Horizontal then Vertical
      return [
        { x1: start.x, y1: start.y, x2: end.x, y2: start.y },
        { x1: end.x, y1: start.y, x2: end.x, y2: end.y },
      ];
    } else {
      // Vertical then Horizontal
      return [
        { x1: start.x, y1: start.y, x2: start.x, y2: end.y },
        { x1: start.x, y1: end.y, x2: end.x, y2: end.y },
      ];
    }
  }

  /**
   * Computes direct free-angle route segment.
   */
  public static computeDirectPath(start: Point2D, end: Point2D): RouteSegment[] {
    return [{ x1: start.x, y1: start.y, x2: end.x, y2: end.y }];
  }

  /**
   * Computes route path according to active routing mode and posture.
   */
  public static computePath(
    start: Point2D,
    end: Point2D,
    mode: RoutingMode = '45',
    posture: 0 | 1 = 0
  ): RouteSegment[] {
    switch (mode) {
      case '90':
        return this.compute90DegreePath(start, end, posture);
      case 'free':
        return this.computeDirectPath(start, end);
      case '45':
      default:
        return this.compute45DegreePath(start, end, posture);
    }
  }

  /**
   * Finds the pad under a point. A pad that contains the point always wins; otherwise the nearest
   * pad edge within half of `hitRadius` is used, so dense packages pick the pad that was meant.
   */
  public static findPadAtPosition(
    pcb: PCBData,
    point: Point2D,
    layer?: PCBLayerId,
    hitRadius = 1.5
  ): PadHitInfo | null {
    const copper = boardCopperLayers(pcb);
    let best: PadHitInfo | null = null;
    let bestScore = Infinity;
    for (const fp of pcb.footprints) {
      for (const pad of fp.pads) {
        if (layer && pad.type !== 'npth' && !padCopperLayers(pad, copper).includes(layer)) continue;
        const dist = pointToShapeDistance(point, padWorldShape(fp, pad));
        if (dist > hitRadius / 2) continue;
        const worldPos = padWorldPosition(fp, pad);
        const score = Math.max(dist, 0) * 1000 + Math.hypot(point.x - worldPos.x, point.y - worldPos.y);
        if (score < bestScore) {
          bestScore = score;
          best = { footprint: fp, pad, worldPos, netName: pad.netName || 'Default' };
        }
      }
    }
    return best;
  }

  /**
   * Validates whether two pads / net endpoints can be electrically connected.
   */
  public static validateConnection(
    sourceNet: string,
    targetNet: string
  ): { valid: boolean; reason?: string } {
    const cleanSource = (sourceNet || 'Default').trim();
    const cleanTarget = (targetNet || 'Default').trim();

    // 'Default' marks copper that has not been given a net yet
    if (cleanSource === cleanTarget || cleanSource === 'Default' || cleanTarget === 'Default') {
      return { valid: true };
    }

    return {
      valid: false,
      reason: `Cannot connect net "${cleanSource}" to net "${cleanTarget}" (Short Circuit Prevention).`,
    };
  }

  /**
   * Checks a proposed route against everything it must keep clear of: pads, tracks, vias, unplated
   * holes, the board edge and keepout areas.
   */
  public static checkCollisions(
    segments: RouteSegment[],
    netName: string,
    layer: PCBLayerId,
    trackWidth: number,
    pcb: PCBData,
    rules: DesignRules,
    netGraph?: NetGraph,
    items: CopperItem[] = collectCopperItems(pcb)
  ): CollisionViolation[] {
    const shapes = segments.map((s) => segmentShape(s.x1, s.y1, s.x2, s.y2, trackWidth));
    return this.checkCopper(shapes, normalizeNet(netName), [layer], pcb, rules, netGraph, items, 'track');
  }

  /** Checks a proposed via the same way, plus the drill spacing to every other hole */
  public static checkViaCollisions(
    via: Pick<PCBVia, 'x' | 'y' | 'diameter' | 'drillDiameter' | 'startLayer' | 'endLayer' | 'type'>,
    netName: string,
    pcb: PCBData,
    rules: DesignRules,
    netGraph?: NetGraph,
    items: CopperItem[] = collectCopperItems(pcb)
  ): CollisionViolation[] {
    const layers = viaCopperLayers(via as PCBVia, boardCopperLayers(pcb));
    const out = this.checkCopper([circleShape(via.x, via.y, via.diameter)], normalizeNet(netName), layers, pcb, rules, netGraph, items, 'via');
    const minHole = rules.minClearance || 0.25;
    boardHoles(pcb).forEach((h) => {
      const gap = Math.hypot(h.x - via.x, h.y - via.y) - (h.diameter + via.drillDiameter) / 2;
      if (gap < minHole - 1e-6) {
        out.push({ x: h.x, y: h.y, obstacleType: 'hole', obstacleNet: h.label, distance: gap, requiredClearance: minHole });
      }
    });
    return out;
  }

  private static checkCopper(
    shapes: CopperShape[],
    net: string,
    layers: PCBLayerId[],
    pcb: PCBData,
    rules: DesignRules,
    netGraph: NetGraph | undefined,
    items: CopperItem[],
    kind: 'track' | 'via'
  ): CollisionViolation[] {
    const violations: CollisionViolation[] = [];
    const bounds = shapes.map((s) => shapeBounds(s));
    const nearest = (test: (s: CopperShape, i: number) => number) => shapes.reduce((d, s, i) => Math.min(d, test(s, i)), Infinity);

    items.forEach((item) => {
      if (item.netName === net || !item.layers.some((l) => layers.includes(l))) return;
      const required = requiredClearance(net, item.netName, rules, netGraph);
      const dist = nearest((s, i) => (boundsOverlap(bounds[i], item.bounds, required) ? shapeDistance(s, item.shape) : Infinity));
      if (dist < required - 1e-6) {
        violations.push({
          x: item.anchor.x,
          y: item.anchor.y,
          obstacleType: item.kind,
          obstacleNet: item.netName || 'None',
          distance: dist,
          requiredClearance: required,
        });
      }
    });

    const edge = rules.boardEdgeClearance || 0;
    boardHoles(pcb).forEach((h) => {
      if (h.plated) return;
      const required = h.kind === 'mounting' ? edge : requiredClearance(net, '', rules, netGraph);
      const dist = nearest((s) => shapeDistance(s, circleShape(h.x, h.y, h.diameter)));
      if (dist < required - 1e-6) {
        violations.push({ x: h.x, y: h.y, obstacleType: 'hole', obstacleNet: h.label, distance: dist, requiredClearance: required });
      }
    });

    if ((pcb.boardOutline || []).length >= 3) {
      shapes.forEach((s) => {
        const inside = s.core.every((p) => pointInPolygon(p, pcb.boardOutline));
        const gap = shapeToOutlineDistance(s, pcb.boardOutline);
        if (!inside || gap < edge - 1e-6) {
          violations.push({ x: s.core[0].x, y: s.core[0].y, obstacleType: 'edge', obstacleNet: 'Board edge', distance: inside ? gap : -1, requiredClearance: edge });
        }
      });
    }

    (pcb.keepouts || []).forEach((k) => {
      if (!(kind === 'track' ? k.noTracks : k.noVias) || k.points.length < 3) return;
      if (k.layer !== 'All' && !layers.includes(k.layer)) return;
      const dist = nearest((s) => shapeToPolygonDistance(s, k.points));
      if (dist < -1e-6) {
        violations.push({ x: k.points[0].x, y: k.points[0].y, obstacleType: 'keepout', obstacleNet: 'Keepout', distance: dist, requiredClearance: 0 });
      }
    });

    return violations;
  }
}
