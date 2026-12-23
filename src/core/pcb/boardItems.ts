/**
 * FLOZ ECA - Board copper model
 *
 * One place that turns pads, tracks, vias and zones into world-space copper shapes with their
 * layers and nets. DRC, ratsnest, router, zone fill, 2D canvas, 3D view and fabrication output all
 * read pad positions from here so they cannot disagree.
 */

import {
  BoundingBox2D,
  DesignRules,
  FootprintGraphicShape,
  NetClass,
  NetGraph,
  PCBData,
  PCBFootprintInstance,
  PCBLayerId,
  PCBPad,
  PCBTrackSegment,
  PCBVia,
  Point2D,
} from '../types';
import { CopperShape, circleShape, segmentShape, shapeBounds } from '../geometry/shapes';

type Placement = { x: number; y: number; rotation: number };

/** Rotates a footprint-local point into board coordinates (clockwise positive on screen, Y down) */
export function localToWorld(fp: Placement, p: Point2D): Point2D {
  const rad = ((fp.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: fp.x + p.x * cos - p.y * sin, y: fp.y + p.x * sin + p.y * cos };
}

export function worldToLocal(fp: Placement, p: Point2D): Point2D {
  const rad = (-(fp.rotation || 0) * Math.PI) / 180;
  const dx = p.x - fp.x;
  const dy = p.y - fp.y;
  return { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) };
}

export function padWorldPosition(fp: Placement, pad: { x: number; y: number }): Point2D {
  return localToWorld(fp, pad);
}

export function padWorldRotation(fp: Placement, pad: { rotation?: number }): number {
  return (((fp.rotation || 0) + (pad.rotation || 0)) % 360 + 360) % 360;
}

/** Corner radius of a rounded rectangle pad in mm */
export function padCornerRadius(pad: PCBPad): number {
  if (pad.shape !== 'roundrect') return 0;
  const ratio = pad.roundRadiusRatio ?? 0.25;
  return Math.min(Math.min(pad.width, pad.height) * ratio, Math.min(pad.width, pad.height) / 2);
}

/** Exact world-space outline of a pad, optionally grown on all sides (mask expansion, clearance) */
export function padWorldShape(fp: Placement, pad: PCBPad, grow = 0): CopperShape {
  const c = padWorldPosition(fp, pad);
  const w = pad.width;
  const h = pad.height;
  if (pad.shape === 'circle' || (pad.shape === 'oval' && Math.abs(w - h) < 1e-6)) {
    return circleShape(c.x, c.y, (pad.shape === 'circle' ? w : Math.min(w, h)) + 2 * grow);
  }
  const place = { x: c.x, y: c.y, rotation: padWorldRotation(fp, pad) };
  if (pad.shape === 'oval') {
    const r = Math.min(w, h) / 2;
    const half = Math.max(w, h) / 2 - r;
    const a = w >= h ? { x: -half, y: 0 } : { x: 0, y: -half };
    const b = w >= h ? { x: half, y: 0 } : { x: 0, y: half };
    return { core: [localToWorld(place, a), localToWorld(place, b)], radius: r + grow };
  }
  const r = padCornerRadius(pad);
  const hx = w / 2 - r;
  const hy = h / 2 - r;
  if (hx < 1e-6 && hy < 1e-6) return { core: [c], radius: r + grow };
  if (hx < 1e-6 || hy < 1e-6) {
    return {
      core: [localToWorld(place, { x: -Math.max(hx, 0), y: -Math.max(hy, 0) }), localToWorld(place, { x: Math.max(hx, 0), y: Math.max(hy, 0) })],
      radius: r + grow,
    };
  }
  return {
    core: [
      { x: -hx, y: -hy },
      { x: hx, y: -hy },
      { x: hx, y: hy },
      { x: -hx, y: hy },
    ].map((p) => localToWorld(place, p)),
    radius: r + grow,
  };
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

const ALL_COPPER: PCBLayerId[] = ['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'In5.Cu', 'In6.Cu', 'B.Cu'];

/** Copper layers of this board from top to bottom, as defined by its stackup */
export function boardCopperLayers(pcb: Pick<PCBData, 'stackup'>): PCBLayerId[] {
  const found = new Set<PCBLayerId>();
  (pcb.stackup || []).forEach((l) => {
    if (l.type !== 'copper') return;
    const m = /^(F|B|In\d+)\.Cu/.exec(l.name || '');
    if (m) found.add(`${m[1]}.Cu` as PCBLayerId);
  });
  if (found.size === 0) return ['F.Cu', 'B.Cu'];
  return ALL_COPPER.filter((l) => found.has(l));
}

/** Copper layers a pad has metal on. Plated holes connect every layer; NPTH holes connect none. */
export function padCopperLayers(pad: PCBPad, copperLayers: PCBLayerId[]): PCBLayerId[] {
  if (pad.type === 'npth') return [];
  if (pad.type === 'through_hole') return copperLayers;
  const names = (pad.layers || []) as string[];
  if (names.includes('*.Cu')) return copperLayers;
  return copperLayers.filter((l) => names.includes(l));
}

/** Copper layers spanned by a via */
export function viaCopperLayers(via: PCBVia, copperLayers: PCBLayerId[]): PCBLayerId[] {
  if (via.type === 'through') return copperLayers;
  const a = copperLayers.indexOf(via.startLayer);
  const b = copperLayers.indexOf(via.endLayer);
  if (a < 0 || b < 0) return copperLayers.filter((l) => l === via.startLayer || l === via.endLayer);
  return copperLayers.slice(Math.min(a, b), Math.max(a, b) + 1);
}

export function flipLayerName(layer: PCBLayerId): PCBLayerId {
  if (layer.startsWith('F.')) return `B.${layer.slice(2)}` as PCBLayerId;
  if (layer.startsWith('B.')) return `F.${layer.slice(2)}` as PCBLayerId;
  return layer;
}

function flipShape(s: FootprintGraphicShape): FootprintGraphicShape {
  const out: FootprintGraphicShape = { ...s, layer: flipLayerName(s.layer) };
  if (s.x !== undefined) out.x = -s.x;
  if (s.points) out.points = s.points.map((p) => ({ x: -p.x, y: p.y }));
  if (s.type === 'arc' && s.startAngle !== undefined && s.endAngle !== undefined) {
    out.startAngle = 180 - s.endAngle;
    out.endAngle = 180 - s.startAngle;
  }
  return out;
}

/**
 * Moves a footprint to the other side of the board. The part is mirrored left to right about its
 * origin, exactly as if it were turned over: pads, graphics and courtyard are mirrored and every
 * front layer becomes the matching back layer.
 */
export function flipFootprint(fp: PCBFootprintInstance): PCBFootprintInstance {
  return {
    ...fp,
    layer: fp.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu',
    rotation: ((-(fp.rotation || 0)) % 360 + 360) % 360,
    pads: fp.pads.map((pad) => ({
      ...pad,
      x: -pad.x,
      rotation: pad.rotation ? ((-pad.rotation) % 360 + 360) % 360 : pad.rotation,
      layers: pad.layers.map(flipLayerName),
    })),
    shapes: (fp.shapes || []).map(flipShape),
    courtyard: fp.courtyard
      ? { minX: -fp.courtyard.maxX, maxX: -fp.courtyard.minX, minY: fp.courtyard.minY, maxY: fp.courtyard.maxY }
      : fp.courtyard,
  };
}

/**
 * Older project files only changed the `layer` field of a flipped part and left its pads on the
 * front. This returns such a part properly mirrored, and any other part unchanged.
 */
export function repairFlippedFootprint(fp: PCBFootprintInstance): PCBFootprintInstance {
  const smd = (fp.pads || []).filter((p) => p.type === 'smd');
  if (smd.length === 0) return fp;
  const own = fp.layer;
  const other = flipLayerName(own);
  if (smd.some((p) => p.layers.includes(own)) || !smd.every((p) => p.layers.includes(other))) return fp;
  return flipFootprint({ ...fp, layer: other as 'F.Cu' | 'B.Cu', rotation: ((-(fp.rotation || 0)) % 360 + 360) % 360 });
}

/** Corners of the courtyard in board coordinates */
export function courtyardWorldPolygon(fp: PCBFootprintInstance, grow = 0): Point2D[] {
  const c = fp.courtyard;
  return [
    { x: c.minX - grow, y: c.minY - grow },
    { x: c.maxX + grow, y: c.minY - grow },
    { x: c.maxX + grow, y: c.maxY + grow },
    { x: c.minX - grow, y: c.maxY + grow },
  ].map((p) => localToWorld(fp, p));
}

/** Axis-aligned board bounds of a footprint, covering its courtyard and every pad */
export function footprintWorldBounds(fp: PCBFootprintInstance): BoundingBox2D {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (b: BoundingBox2D) => {
    box.minX = Math.min(box.minX, b.minX);
    box.minY = Math.min(box.minY, b.minY);
    box.maxX = Math.max(box.maxX, b.maxX);
    box.maxY = Math.max(box.maxY, b.maxY);
  };
  if (fp.courtyard) add(shapeBounds({ core: courtyardWorldPolygon(fp), radius: 0 }));
  fp.pads.forEach((pad) => add(shapeBounds(padWorldShape(fp, pad))));
  if (!isFinite(box.minX)) return { minX: fp.x - 1, minY: fp.y - 1, maxX: fp.x + 1, maxY: fp.y + 1 };
  return box;
}

// ---------------------------------------------------------------------------
// Holes
// ---------------------------------------------------------------------------

export interface BoardHole {
  id: string;
  x: number;
  y: number;
  diameter: number;
  plated: boolean;
  kind: 'via' | 'pad' | 'mounting';
  /** Outline of the hole; an elongated shape for a slot */
  shape: CopperShape;
  ownerId?: string;
  label: string;
}

/** World-space outline of a pad's hole */
export function padHoleShape(fp: Placement, pad: PCBPad): CopperShape {
  const size = pad.drillSlot || { width: pad.drillDiameter || 0, height: pad.drillDiameter || 0 };
  return padWorldShape(fp, { ...pad, shape: 'oval', width: size.width, height: size.height });
}

/** Every drilled hole on the board. Circles on Edge.Cuts are unplated mounting holes. */
export function boardHoles(pcb: PCBData): BoardHole[] {
  const holes: BoardHole[] = [];
  pcb.vias.forEach((v) =>
    holes.push({ id: v.id, x: v.x, y: v.y, diameter: v.drillDiameter, shape: circleShape(v.x, v.y, v.drillDiameter), plated: true, kind: 'via', ownerId: v.id, label: `via on '${v.netName || 'no net'}'` })
  );
  pcb.footprints.forEach((fp) =>
    fp.pads.forEach((pad) => {
      if (pad.type === 'smd' || !pad.drillDiameter) return;
      const p = padWorldPosition(fp, pad);
      holes.push({
        id: `${fp.id}:${pad.id}`,
        x: p.x,
        y: p.y,
        diameter: pad.drillDiameter,
        shape: padHoleShape(fp, pad),
        plated: pad.type === 'through_hole',
        kind: 'pad',
        ownerId: fp.id,
        label: `pad ${fp.reference}.${pad.number || pad.name}`,
      });
    })
  );
  (pcb.graphics || []).forEach((g, i) => {
    if (g.layer === 'Edge.Cuts' && g.type === 'circle' && g.radius) {
      holes.push({ id: `mounting_${i}`, x: g.x || 0, y: g.y || 0, diameter: g.radius * 2, shape: circleShape(g.x || 0, g.y || 0, g.radius * 2), plated: false, kind: 'mounting', label: 'mounting hole' });
    }
  });
  return holes;
}

// ---------------------------------------------------------------------------
// Copper items
// ---------------------------------------------------------------------------

export interface CopperItem {
  id: string;
  kind: 'pad' | 'track' | 'via';
  /** Id of the footprint, track or via that owns this copper */
  objectId: string;
  netName: string;
  layers: PCBLayerId[];
  shape: CopperShape;
  bounds: BoundingBox2D;
  anchor: Point2D;
  label: string;
  footprint?: PCBFootprintInstance;
  pad?: PCBPad;
  track?: PCBTrackSegment;
  via?: PCBVia;
}

/** A net name, or an empty string when the item is not assigned to a net */
export function normalizeNet(name?: string): string {
  const n = (name || '').trim();
  return n === 'Default' || n === 'None' || n === 'No Net' ? '' : n;
}

export function collectCopperItems(pcb: PCBData): CopperItem[] {
  const copper = boardCopperLayers(pcb);
  const items: CopperItem[] = [];
  const push = (item: Omit<CopperItem, 'bounds'>) => items.push({ ...item, bounds: shapeBounds(item.shape) });

  pcb.footprints.forEach((fp) =>
    fp.pads.forEach((pad, i) => {
      const layers = padCopperLayers(pad, copper);
      if (layers.length === 0) return;
      push({
        id: `pad:${fp.id}:${pad.id}:${i}`,
        kind: 'pad',
        objectId: fp.id,
        netName: normalizeNet(pad.netName),
        layers,
        shape: padWorldShape(fp, pad),
        anchor: padWorldPosition(fp, pad),
        label: `pad ${fp.reference}.${pad.number || pad.name}`,
        footprint: fp,
        pad,
      });
    })
  );
  pcb.tracks.forEach((t) =>
    push({
      id: `track:${t.id}`,
      kind: 'track',
      objectId: t.id,
      netName: normalizeNet(t.netName),
      layers: [t.layer],
      shape: segmentShape(t.x1, t.y1, t.x2, t.y2, t.width),
      anchor: { x: (t.x1 + t.x2) / 2, y: (t.y1 + t.y2) / 2 },
      label: `track on '${normalizeNet(t.netName) || 'no net'}'`,
      track: t,
    })
  );
  pcb.vias.forEach((v) =>
    push({
      id: `via:${v.id}`,
      kind: 'via',
      objectId: v.id,
      netName: normalizeNet(v.netName),
      layers: viaCopperLayers(v, copper),
      shape: circleShape(v.x, v.y, v.diameter),
      anchor: { x: v.x, y: v.y },
      label: `via on '${normalizeNet(v.netName) || 'no net'}'`,
      via: v,
    })
  );
  return items;
}

// ---------------------------------------------------------------------------
// Net classes
// ---------------------------------------------------------------------------

/** Design-rule class of a net: the class assigned in the netlist, else the default class */
export function resolveNetClass(netName: string, rules: DesignRules, netGraph?: NetGraph): NetClass {
  const custom = rules.customNetClasses || {};
  const assigned = netGraph?.nets?.[netName]?.netClass;
  if (assigned && custom[assigned]) return custom[assigned];
  // Project files may also key a class directly by net name
  if (netName && custom[netName]) return custom[netName];
  return rules.defaultNetClass;
}

export function requiredClearance(netA: string, netB: string, rules: DesignRules, netGraph?: NetGraph): number {
  return Math.max(
    rules.minClearance || 0,
    resolveNetClass(netA, rules, netGraph).clearance || 0,
    resolveNetClass(netB, rules, netGraph).clearance || 0
  );
}
