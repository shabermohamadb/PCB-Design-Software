/**
 * FLOZ ECA - Copper zone fill engine
 *
 * Fills a zone the way a board house would etch it: the outline is trimmed to the board edge
 * clearance, every foreign pad, track, via, hole and keepout is cut out with its clearance, slivers
 * thinner than the minimum width are removed, same-net pads get thermal spokes, and copper that is
 * not joined to the net is dropped unless the zone keeps islands.
 */

import { DesignRules, NetGraph, PCBData, PCBZone, Point2D } from '@core/types';
import {
  boardCopperLayers,
  boardHoles,
  collectCopperItems,
  normalizeNet,
  padWorldRotation,
  requiredClearance,
  CopperItem,
} from './boardItems';
import { boundsOverlap, pointInPolygon, shapeBounds, shapeToPolygon, shapeTouchesPolygon } from '../geometry/shapes';
import { PolygonSet, fracturePolygon } from '../geometry/polygonOps';
import { TOUCH_TOLERANCE, polygonBounds } from './copperConnectivity';

export interface ThermalSpoke {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
}

export interface ZoneFillResult {
  zoneId: string;
  isFilled: boolean;
  /** Copper islands. Holes are joined to the outline by zero-width cuts. */
  filledPolygons: Point2D[][];
  thermalSpokes: ThermalSpoke[];
  /** Pads of other nets inside the zone that were given clearance */
  isolatedPadsCount: number;
  /** Filled copper area in mm² */
  areaMm2: number;
}

/** Extra gap so rounding to the 10 nm grid can never reduce a clearance below the rule */
const SAFETY_MM = 0.002;

function zoneOrder(a: PCBZone, b: PCBZone): number {
  return (b.priority || 0) - (a.priority || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export class ZoneEngine {
  /**
   * Computes the copper of one zone. `filledZones` holds the already filled zones that take
   * precedence over this one.
   */
  public static fillZone(
    zone: PCBZone,
    pcb: PCBData,
    rules: DesignRules,
    netGraph?: NetGraph,
    items: CopperItem[] = collectCopperItems(pcb)
  ): ZoneFillResult {
    const empty: ZoneFillResult = {
      zoneId: zone.id,
      isFilled: false,
      filledPolygons: [],
      thermalSpokes: [],
      isolatedPadsCount: 0,
      areaMm2: 0,
    };
    if (zone.points.length < 3 || !boardCopperLayers(pcb).includes(zone.layer)) return empty;

    const net = normalizeNet(zone.netName);
    const zoneBounds = polygonBounds(zone.points);
    const clearanceTo = (other: string) => Math.max(zone.clearance || 0, requiredClearance(net, other, rules, netGraph)) + SAFETY_MM;

    // 1. Outline, kept away from the board edge
    let allowed = PolygonSet.of([zone.points]);
    if ((pcb.boardOutline || []).length >= 3) {
      allowed = allowed.intersect(PolygonSet.of([pcb.boardOutline]).offset(-((rules.boardEdgeClearance || 0) + SAFETY_MM)));
    }

    // 2. Everything this copper must stay away from
    const cutouts: Point2D[][] = [];
    const thermalPads: CopperItem[] = [];
    const sameNet: CopperItem[] = [];
    let isolatedPadsCount = 0;

    items.forEach((item) => {
      if (!item.layers.includes(zone.layer) || !boundsOverlap(item.bounds, zoneBounds, 2)) return;
      if (net && item.netName === net) {
        sameNet.push(item);
        if (item.kind === 'pad' && item.pad!.thermalRelief !== false && zone.thermalReliefGap > 0) thermalPads.push(item);
        return;
      }
      cutouts.push(shapeToPolygon(item.shape, clearanceTo(item.netName)));
      if (item.kind === 'pad' && pointInPolygon(item.anchor, zone.points)) isolatedPadsCount++;
    });

    boardHoles(pcb).forEach((hole) => {
      if (hole.plated) return;
      const gap = hole.kind === 'mounting' ? Math.max(rules.boardEdgeClearance || 0, zone.clearance || 0) : clearanceTo('');
      if (boundsOverlap(shapeBounds(hole.shape, gap), zoneBounds, 1)) cutouts.push(shapeToPolygon(hole.shape, gap + SAFETY_MM));
    });

    (pcb.keepouts || []).forEach((k) => {
      if (k.noCopperPour && (k.layer === 'All' || k.layer === zone.layer) && k.points.length >= 3) cutouts.push(k.points);
    });

    let blocked = PolygonSet.of(cutouts);
    pcb.zones.forEach((other) => {
      if (other.id === zone.id || other.layer !== zone.layer || zoneOrder(other, zone) > 0) return;
      if (net && normalizeNet(other.netName) === net) return;
      const gap = Math.max(clearanceTo(normalizeNet(other.netName)), other.clearance || 0);
      if (!boundsOverlap(polygonBounds(other.points), zoneBounds, gap + 1)) return;
      const copper = other.isFilled && other.filledPolygons ? other.filledPolygons : [other.points];
      if (copper.length === 0) return;
      blocked = blocked.union(PolygonSet.of(copper).offset(gap));
    });

    allowed = allowed.subtract(blocked);

    // 3. Fill without the thermal gaps, then drop anything thinner than the minimum width
    const minWidth = Math.max(zone.minWidth || 0, 0.05);
    const gaps = PolygonSet.of(thermalPads.map((i) => shapeToPolygon(i.shape, zone.thermalReliefGap)));
    let fill = allowed.subtract(gaps).offset(-minWidth / 2).offset(minWidth / 2).intersect(allowed.subtract(gaps));

    // 4. Thermal spokes, only where they land on the fill and keep every clearance
    const spokes: ThermalSpoke[] = [];
    const candidates: Array<{ quad: Point2D[]; spoke: ThermalSpoke; area: number }> = [];
    const solid = fill.polygons();
    const inFill = (p: Point2D) => solid.some((s) => pointInPolygon(p, s.outer) && !s.holes.some((h) => pointInPolygon(p, h)));
    thermalPads.forEach((item) => {
      const pad = item.pad!;
      const rot = (padWorldRotation(item.footprint!, pad) * Math.PI) / 180;
      const width = Math.min(zone.thermalReliefWidth || 0.3, Math.min(pad.width, pad.height));
      for (let k = 0; k < 4; k++) {
        const angle = rot + (k * Math.PI) / 2;
        const half = (k % 2 === 0 ? pad.width : pad.height) / 2;
        // Reach past the gap so the spoke overlaps solid copper by its own width
        const length = half + zone.thermalReliefGap + Math.max(width / 2, 0.05);
        const ux = Math.cos(angle);
        const uy = Math.sin(angle);
        const end = { x: item.anchor.x + ux * length, y: item.anchor.y + uy * length };
        if (!inFill(end)) continue;
        const nx = (-uy * width) / 2;
        const ny = (ux * width) / 2;
        const quad = [
          { x: item.anchor.x + nx, y: item.anchor.y + ny },
          { x: end.x + nx, y: end.y + ny },
          { x: end.x - nx, y: end.y - ny },
          { x: item.anchor.x - nx, y: item.anchor.y - ny },
        ];
        candidates.push({ quad, spoke: { x1: item.anchor.x, y1: item.anchor.y, x2: end.x, y2: end.y, width }, area: length * width });
      }
    });
    const spokePolys: Point2D[][] = [];
    const forbidden = PolygonSet.of(candidates.map((c) => c.quad)).subtract(allowed);
    candidates.forEach(({ quad, spoke, area }) => {
      if (!forbidden.isEmpty && PolygonSet.of([quad]).intersect(forbidden).area() > area * 0.001) return;
      spokePolys.push(quad);
      spokes.push(spoke);
    });
    if (spokePolys.length > 0) fill = fill.union(PolygonSet.of(spokePolys));

    // 5. Remove copper that is not joined to the net
    let islands = fill.clean().polygons().map((p) => ({ poly: p, outline: fracturePolygon(p) }));
    if (!zone.keepIslands && net && sameNet.length > 0) {
      islands = islands.filter(({ outline }) => {
        const bounds = polygonBounds(outline);
        return sameNet.some(
          (item) => boundsOverlap(item.bounds, bounds, TOUCH_TOLERANCE) && shapeTouchesPolygon(item.shape, outline, TOUCH_TOLERANCE)
        );
      });
    }

    const area = islands.reduce((sum, { poly }) => {
      const a = PolygonSet.of([poly.outer]).area() - poly.holes.reduce((s, h) => s + PolygonSet.of([h]).area(), 0);
      return sum + a;
    }, 0);

    return {
      zoneId: zone.id,
      isFilled: true,
      filledPolygons: islands.map((i) => i.outline),
      thermalSpokes: spokes,
      isolatedPadsCount,
      areaMm2: area,
    };
  }

  /** Refills every zone, highest priority first, so lower priority zones give way */
  public static refillAllZones(pcb: PCBData, rules: DesignRules, netGraph?: NetGraph): PCBData {
    if (!pcb.zones || pcb.zones.length === 0) return pcb;
    const items = collectCopperItems(pcb);
    const done = new Map<string, PCBZone>();
    const pending = pcb.zones.map((z) => ({ ...z, isFilled: false, filledPolygons: undefined }) as PCBZone);
    [...pending].sort(zoneOrder).forEach((zone) => {
      const current = { ...pcb, zones: pending.map((z) => done.get(z.id) || z) };
      const res = this.fillZone(zone, current, rules, netGraph, items);
      done.set(zone.id, { ...zone, isFilled: res.isFilled, filledPolygons: res.filledPolygons });
    });
    return { ...pcb, zones: pcb.zones.map((z) => done.get(z.id)!) };
  }

  /** Even-odd point in polygon test */
  public static isPointInsidePolygon(point: Point2D, polygon: Point2D[]): boolean {
    return pointInPolygon(point, polygon);
  }
}
