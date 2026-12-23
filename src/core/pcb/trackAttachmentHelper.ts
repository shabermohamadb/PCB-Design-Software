/**
 * FLOZ ECA - Track attachment while parts move
 * Track ends and vias that sit on a pad follow that pad when its footprint is moved, rotated or
 * flipped. Copper on other layers or other nets that merely passes by is left where it is.
 */

import { BoundingBox2D, PCBFootprintInstance, PCBLayerId, PCBPad, PCBTrackSegment, PCBVia, Point2D } from '@core/types';
import { flipFootprint, localToWorld, normalizeNet, padWorldPosition, padWorldShape, worldToLocal } from './boardItems';
import { CopperShape, pointToShapeDistance, shapeBounds, SpatialGrid } from '../geometry/shapes';

export interface AttachmentResult {
  footprints: PCBFootprintInstance[];
  tracks: PCBTrackSegment[];
  vias: PCBVia[];
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** Places where a copper point can belong to the pad: on its shape or near its centre */
function boundsAround({ shape, centre }: { shape: CopperShape; centre: Point2D }, tolerance: number): BoundingBox2D {
  const box = shapeBounds(shape, 1e-3);
  return {
    minX: Math.min(box.minX, centre.x - tolerance),
    minY: Math.min(box.minY, centre.y - tolerance),
    maxX: Math.max(box.maxX, centre.x + tolerance),
    maxY: Math.max(box.maxY, centre.y + tolerance),
  };
}

export class PCBTrackAttachmentHelper {
  /** World position of a pad centre */
  public static getPadWorldPosition(
    fp: { x: number; y: number; rotation: number },
    pad: { x: number; y: number }
  ): Point2D {
    const p = padWorldPosition(fp, pad);
    return { x: round(p.x), y: round(p.y) };
  }

  public static moveFootprintWithTracks(
    footprintId: string,
    newPos: Point2D,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance = 0.5
  ): AttachmentResult {
    return this.transform([footprintId], (fp) => ({ ...fp, x: newPos.x, y: newPos.y }), footprints, tracks, vias, tolerance);
  }

  public static rotateFootprintWithTracks(
    footprintId: string,
    newRotation: number,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance = 0.5
  ): AttachmentResult {
    return this.transform([footprintId], (fp) => ({ ...fp, rotation: newRotation }), footprints, tracks, vias, tolerance);
  }

  /** Moves several footprints by the same amount */
  public static moveMultipleFootprintsWithTracks(
    footprintIds: string[],
    delta: Point2D,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance = 0.5
  ): AttachmentResult {
    if (footprintIds.length === 0 || (delta.x === 0 && delta.y === 0)) return { footprints, tracks, vias };
    return this.transform(
      footprintIds,
      (fp) => ({ ...fp, x: round(fp.x + delta.x), y: round(fp.y + delta.y) }),
      footprints,
      tracks,
      vias,
      tolerance
    );
  }

  /**
   * Turns a footprint over to the other side. Tracks cannot follow a surface-mount pad to another
   * layer, so only copper on through-hole pads moves with it.
   */
  public static flipFootprintWithTracks(
    footprintId: string,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[]
  ): AttachmentResult {
    return this.transform([footprintId], flipFootprint, footprints, tracks, vias, 0.5, (pad) => pad.type === 'through_hole');
  }

  /** Changes footprints in any way, taking the copper on their pads along */
  public static transform(
    ids: string[],
    change: (fp: PCBFootprintInstance) => PCBFootprintInstance,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance: number,
    follows: (pad: PCBPad) => boolean = () => true
  ): AttachmentResult {
    const moving = new Set(ids);
    const next = new Map<string, PCBFootprintInstance>();
    const pads: Array<{ before: PCBFootprintInstance; after: PCBFootprintInstance; pad: PCBPad; newPad: PCBPad; shape: ReturnType<typeof padWorldShape>; centre: Point2D }> = [];
    footprints.forEach((fp) => {
      if (!moving.has(fp.id)) return;
      const after = change(fp);
      next.set(fp.id, after);
      fp.pads.forEach((pad, i) => {
        if (pad.type === 'npth' || !follows(pad)) return;
        pads.push({ before: fp, after, pad, newPad: after.pads[i], shape: padWorldShape(fp, pad), centre: padWorldPosition(fp, pad) });
      });
    });
    if (next.size === 0) return { footprints, tracks, vias };
    const near = new SpatialGrid<(typeof pads)[number]>(2);
    pads.forEach((entry) => near.insert(entry, boundsAround(entry, tolerance)));

    /** New place of a copper point that belongs to a moving pad, or null if none owns it */
    const follow = (p: Point2D, netName: string, layer?: PCBLayerId): Point2D | null => {
      const net = normalizeNet(netName);
      let best: (typeof pads)[number] | null = null;
      let bestDist = Infinity;
      for (const entry of near.query({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })) {
        const padNet = normalizeNet(entry.pad.netName);
        if (net && padNet && net !== padNet) continue;
        if (layer && entry.pad.type === 'smd' && !entry.pad.layers.includes(layer)) continue;
        const dist = Math.hypot(p.x - entry.centre.x, p.y - entry.centre.y);
        if (dist > tolerance && pointToShapeDistance(p, entry.shape) > 1e-3) continue;
        if (dist < bestDist) {
          bestDist = dist;
          best = entry;
        }
      }
      if (!best) return null;
      // Keep the exact spot on the pad, not just its centre
      const local = worldToLocal(best.before, p);
      const off = { x: local.x - best.pad.x, y: local.y - best.pad.y };
      const mirrored = best.after.layer !== best.before.layer;
      const moved = localToWorld(best.after, { x: best.newPad.x + (mirrored ? -off.x : off.x), y: best.newPad.y + off.y });
      return { x: round(moved.x), y: round(moved.y) };
    };

    return {
      footprints: footprints.map((fp) => next.get(fp.id) || fp),
      tracks: tracks.map((t) => {
        if (t.locked) return t;
        const a = follow({ x: t.x1, y: t.y1 }, t.netName, t.layer);
        const b = follow({ x: t.x2, y: t.y2 }, t.netName, t.layer);
        if (!a && !b) return t;
        return { ...t, x1: a ? a.x : t.x1, y1: a ? a.y : t.y1, x2: b ? b.x : t.x2, y2: b ? b.y : t.y2 };
      }),
      vias: vias.map((v) => {
        if (v.locked) return v;
        const p = follow({ x: v.x, y: v.y }, v.netName);
        return p ? { ...v, x: p.x, y: p.y } : v;
      }),
    };
  }
}
