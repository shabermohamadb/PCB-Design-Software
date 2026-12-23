/**
 * FLOZ ECA - Editing operations on the board
 * Pure functions from one board to the next, used by the PCB editor and the inspector.
 */

import { BoundingBox2D, DesignRules, FootprintGraphicShape, NetGraph, PCBData, PCBFootprintInstance, PCBLayerId, PCBTrackSegment, PCBVia, Point2D } from '../types';
import { BoardItemKind, SelectedItem } from '../selection';
import { pointInPolygon, pointToSegmentDistance, pointToShapeDistance, segmentsIntersect } from '../geometry/shapes';
import { boardCopperLayers, courtyardWorldPolygon, flipFootprint, flipLayerName, footprintWorldBounds, padCopperLayers, padWorldShape, resolveNetClass, viaCopperLayers } from './boardItems';
import { polygonBounds } from './copperConnectivity';
import { shapeStrokes } from './graphics';
import { canonicalLayer } from './layerPlot';
import { textWidth } from './strokeText';
import { PCBTrackAttachmentHelper } from './trackAttachmentHelper';

export type BoardFilter = Partial<Record<BoardItemKind, boolean>>;

export interface HitOptions {
  isVisible?: (layer: PCBLayerId) => boolean;
  activeLayer?: PCBLayerId;
  filter?: BoardFilter;
}

const SNAP = 1e-3;
const near = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y) <= SNAP;
const clean = (v: number) => Math.round(v * 1e4) / 1e4 || 0;
const head = (t: PCBTrackSegment): Point2D => ({ x: t.x1, y: t.y1 });
const tail = (t: PCBTrackSegment): Point2D => ({ x: t.x2, y: t.y2 });
const turn = (deg: number) => ((deg % 360) + 360) % 360;

const LISTS = {
  footprint: 'footprints',
  track: 'tracks',
  via: 'vias',
  zone: 'zones',
  keepout: 'keepouts',
  boardText: 'texts',
  dimension: 'dimensions',
} as const satisfies Partial<Record<BoardItemKind, keyof PCBData>>;
type ListedKind = keyof typeof LISTS;

function ids(items: SelectedItem[], kind: BoardItemKind): Set<string> {
  return new Set(items.filter((i) => i.kind === kind).map((i) => i.id));
}

export function allBoardItems(pcb: PCBData): SelectedItem[] {
  return [
    ...(Object.keys(LISTS) as ListedKind[]).flatMap((kind) => (pcb[LISTS[kind]] as Array<{ id: string }>).map((i) => ({ kind, id: i.id }))),
    ...pcb.graphics.map((_, i) => ({ kind: 'graphic' as const, id: String(i) })),
  ];
}

/** Items that still exist on the board */
export function existingItems(pcb: PCBData, items: SelectedItem[]): SelectedItem[] {
  return items.filter((i) => (i.kind === 'graphic' ? pcb.graphics[Number(i.id)] : i.kind in LISTS && (pcb[LISTS[i.kind as ListedKind]] as Array<{ id: string }>).some((o) => o.id === i.id)));
}

/** Four corners of a text on the board */
function textOutline(t: { text: string; x: number; y: number; fontSize: number; rotation: number }): Point2D[] {
  const w = Math.max(textWidth(t.text, t.fontSize), t.fontSize) / 2 + 0.2;
  const h = t.fontSize / 2 + 0.2;
  const rad = (t.rotation * Math.PI) / 180;
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: t.x + x * Math.cos(rad) - y * Math.sin(rad), y: t.y + x * Math.sin(rad) + y * Math.cos(rad) }));
}

/** Ends of the line that a dimension is drawn on, set off from the points it measures */
export function dimensionLine(d: { x1: number; y1: number; x2: number; y2: number; offset: number }): [Point2D, Point2D] {
  const length = Math.hypot(d.x2 - d.x1, d.y2 - d.y1) || 1;
  const nx = ((d.y2 - d.y1) / length) * d.offset;
  const ny = (-(d.x2 - d.x1) / length) * d.offset;
  return [{ x: d.x1 + nx, y: d.y1 + ny }, { x: d.x2 + nx, y: d.y2 + ny }];
}

export function boardItemBounds(pcb: PCBData, item: SelectedItem): BoundingBox2D | null {
  const segment = (t: { x1: number; y1: number; x2: number; y2: number }, r: number) => ({
    minX: Math.min(t.x1, t.x2) - r, minY: Math.min(t.y1, t.y2) - r, maxX: Math.max(t.x1, t.x2) + r, maxY: Math.max(t.y1, t.y2) + r,
  });
  switch (item.kind) {
    case 'footprint': {
      const f = pcb.footprints.find((i) => i.id === item.id);
      return f ? footprintWorldBounds(f) : null;
    }
    case 'track': {
      const t = pcb.tracks.find((i) => i.id === item.id);
      return t ? segment(t, t.width / 2) : null;
    }
    case 'via': {
      const v = pcb.vias.find((i) => i.id === item.id);
      return v ? segment({ x1: v.x, y1: v.y, x2: v.x, y2: v.y }, v.diameter / 2) : null;
    }
    case 'zone':
    case 'keepout': {
      const z = (item.kind === 'zone' ? pcb.zones : pcb.keepouts).find((i) => i.id === item.id);
      return z && z.points.length > 0 ? polygonBounds(z.points) : null;
    }
    case 'boardText': {
      const t = pcb.texts.find((i) => i.id === item.id);
      return t ? polygonBounds(textOutline(t)) : null;
    }
    case 'dimension': {
      const d = pcb.dimensions.find((i) => i.id === item.id);
      return d ? polygonBounds([head(d as unknown as PCBTrackSegment), tail(d as unknown as PCBTrackSegment), ...dimensionLine(d)]) : null;
    }
    case 'graphic': {
      const g = pcb.graphics[Number(item.id)];
      const points = g ? shapeStrokes(g).flatMap((s) => s.points) : [];
      return points.length > 0 ? polygonBounds(points) : g ? { minX: (g.x || 0) - 1, minY: (g.y || 0) - 1, maxX: (g.x || 0) + 1, maxY: (g.y || 0) + 1 } : null;
    }
    default:
      return null;
  }
}

/** Box around the board, or around everything on it when it has no outline yet */
export function boardBounds(pcb: PCBData): BoundingBox2D {
  const boxes = pcb.boardOutline.length >= 3 ? [polygonBounds(pcb.boardOutline)] : [];
  pcb.footprints.forEach((f) => boxes.push(footprintWorldBounds(f)));
  if (boxes.length === 0) return { minX: 0, minY: 0, maxX: 100, maxY: 80 };
  return boxes.reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }));
}

const edgeDistance = (p: Point2D, polygon: Point2D[]) =>
  polygon.reduce((d, a, i) => Math.min(d, pointToSegmentDistance(p, a, polygon[(i + 1) % polygon.length])), Infinity);

/** The item under a point: copper before parts, the active layer before others, small before large */
export function hitTestBoard(pcb: PCBData, p: Point2D, tolerance: number, options: HitOptions = {}): SelectedItem | null {
  const visible = options.isVisible ?? (() => true);
  const allowed = (k: BoardItemKind) => options.filter?.[k] !== false;
  const copper = boardCopperLayers(pcb);
  const onActive = (layers: PCBLayerId[]) => !options.activeLayer || layers.includes(options.activeLayer);
  let best: { item: SelectedItem; score: number } | null = null;
  const offer = (kind: BoardItemKind, id: string, score: number) => {
    if (!best || score < best.score) best = { item: { kind, id }, score };
  };

  if (allowed('footprint')) {
    pcb.footprints.forEach((fp) => {
      const b = footprintWorldBounds(fp);
      if (p.x < b.minX - tolerance || p.x > b.maxX + tolerance || p.y < b.minY - tolerance || p.y > b.maxY + tolerance) return;
      const pads = fp.pads.filter((pad) => {
        const layers = padCopperLayers(pad, copper);
        return pad.type === 'npth' || layers.some(visible);
      });
      if (pads.some((pad) => pointToShapeDistance(p, padWorldShape(fp, pad)) <= 0)) {
        offer('footprint', fp.id, onActive([fp.layer]) ? 0 : 5);
        return;
      }
      if (!visible(fp.layer)) return;
      const outline = courtyardWorldPolygon(fp);
      if (pointInPolygon(p, outline)) offer('footprint', fp.id, (onActive([fp.layer]) ? 30 : 40) + Math.min(9, ((b.maxX - b.minX) * (b.maxY - b.minY)) / 1000));
    });
  }
  if (allowed('via')) {
    pcb.vias.forEach((v) => {
      const d = Math.hypot(v.x - p.x, v.y - p.y) - v.diameter / 2;
      if (d <= tolerance / 2 && viaCopperLayers(v, copper).some(visible)) offer('via', v.id, 1 + Math.max(0, d));
    });
  }
  if (allowed('track')) {
    pcb.tracks.forEach((t) => {
      if (!visible(t.layer)) return;
      const d = pointToSegmentDistance(p, head(t), tail(t)) - t.width / 2;
      if (d <= tolerance) offer('track', t.id, (onActive([t.layer]) ? 10 : 20) + Math.max(0, d));
    });
  }
  if (allowed('boardText')) {
    pcb.texts.forEach((t) => visible(canonicalLayer(t.layer)) && pointInPolygon(p, textOutline(t)) && offer('boardText', t.id, 25));
  }
  if (allowed('dimension')) {
    pcb.dimensions.forEach((d) => {
      const [a, b] = dimensionLine(d);
      if (visible(d.layer) && pointToSegmentDistance(p, a, b) <= tolerance) offer('dimension', d.id, 26);
    });
  }
  if (allowed('graphic')) {
    pcb.graphics.forEach((g, i) => {
      if (!visible(canonicalLayer(g.layer))) return;
      const hit = shapeStrokes(g).some((s) =>
        s.points.some((a, k) => {
          const b = s.points[k + 1] ?? (s.closed ? s.points[0] : null);
          return b !== null && pointToSegmentDistance(p, a, b) <= tolerance + s.width / 2;
        })
      );
      if (hit) offer('graphic', String(i), 27);
    });
  }
  // Areas are picked by their edge, so that they do not get in the way of what lies in them
  if (allowed('zone')) {
    pcb.zones.forEach((z) => visible(z.layer) && edgeDistance(p, z.points) <= tolerance && offer('zone', z.id, onActive([z.layer]) ? 28 : 29));
  }
  if (allowed('keepout')) pcb.keepouts.forEach((k) => edgeDistance(p, k.points) <= tolerance && offer('keepout', k.id, 29));
  return (best as { item: SelectedItem } | null)?.item ?? null;
}

/** Items in a selection box: those fully inside, or with `crossing` also those it cuts */
export function boardItemsInBox(pcb: PCBData, box: BoundingBox2D, crossing: boolean, options: HitOptions = {}): SelectedItem[] {
  const visible = options.isVisible ?? (() => true);
  const copper = boardCopperLayers(pcb);
  const corners = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];
  const contains = (p: Point2D) => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
  const cuts = (points: Point2D[], closed: boolean) =>
    points.some((a, i) => {
      const b = points[i + 1] ?? (closed ? points[0] : null);
      return contains(a) || (b !== null && corners.some((c, k) => segmentsIntersect(c, corners[(k + 1) % 4], a, b)));
    });
  const tracks = new Map(pcb.tracks.map((t) => [t.id, t]));
  const vias = new Map(pcb.vias.map((v) => [v.id, v]));
  const footprints = new Map(pcb.footprints.map((f) => [f.id, f]));
  return allBoardItems(pcb).filter((item) => {
    if (options.filter?.[item.kind as BoardItemKind] === false) return false;
    const t = tracks.get(item.id);
    const f = footprints.get(item.id);
    if (item.kind === 'track' && t) {
      return visible(t.layer) && (crossing ? cuts([head(t), tail(t)], false) : contains(head(t)) && contains(tail(t)));
    }
    if (item.kind === 'via' && !viaCopperLayers(vias.get(item.id)!, copper).some(visible)) return false;
    if (item.kind === 'footprint' && f && !visible(f.layer)) return false;
    const b = item.kind === 'via' ? via(vias.get(item.id)!) : boardItemBounds(pcb, item);
    if (!b) return false;
    if (b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY) return true;
    if (!crossing) return false;
    const zone = item.kind === 'zone' ? pcb.zones.find((z) => z.id === item.id) : item.kind === 'keepout' ? pcb.keepouts.find((z) => z.id === item.id) : null;
    if (zone) return cuts(zone.points, true);
    return !(b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY);
  });
}
const via = (v: PCBVia): BoundingBox2D => ({ minX: v.x - v.diameter / 2, minY: v.y - v.diameter / 2, maxX: v.x + v.diameter / 2, maxY: v.y + v.diameter / 2 });

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

function mapGraphic(g: FootprintGraphicShape, f: (p: Point2D) => Point2D): FootprintGraphicShape {
  const out = { ...g };
  if (g.points) out.points = g.points.map(f);
  if (g.x !== undefined && g.y !== undefined) {
    const p = f({ x: g.x, y: g.y });
    out.x = p.x;
    out.y = p.y;
  }
  return out;
}

/** Applies a movement to everything selected that is not a footprint, track or via */
function mapOthers(pcb: PCBData, items: SelectedItem[], f: (p: Point2D) => Point2D, angle = 0): PCBData {
  const [zones, keepouts, texts, dimensions, graphics] = [ids(items, 'zone'), ids(items, 'keepout'), ids(items, 'boardText'), ids(items, 'dimension'), ids(items, 'graphic')];
  const change = <T extends { id: string }>(list: T[], set: Set<string>, fn: (i: T) => T) => (set.size === 0 ? list : list.map((i) => (set.has(i.id) ? fn(i) : i)));
  return {
    ...pcb,
    zones: change(pcb.zones, zones, (z) => ({ ...z, points: z.points.map(f), filledPolygons: z.filledPolygons?.map((poly) => poly.map(f)) })),
    keepouts: change(pcb.keepouts, keepouts, (k) => ({ ...k, points: k.points.map(f) })),
    texts: change(pcb.texts, texts, (t) => ({ ...t, ...f(t), rotation: turn(t.rotation + angle) })),
    dimensions: change(pcb.dimensions, dimensions, (d) => {
      const [a, b] = [f({ x: d.x1, y: d.y1 }), f({ x: d.x2, y: d.y2 })];
      return { ...d, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }),
    graphics:
      graphics.size === 0
        ? pcb.graphics
        : pcb.graphics.map((g, i) => {
            if (!graphics.has(String(i))) return g;
            const moved = mapGraphic(g, f);
            // A rectangle has no angle of its own; a quarter turn swaps its sides
            return angle % 180 !== 0 && g.type === 'rect' ? { ...moved, width: g.height, height: g.width } : moved;
          }),
  };
}

/** Locked parts and copper stay where they are */
export function movable(pcb: PCBData, items: SelectedItem[]): SelectedItem[] {
  const locked = new Set([...pcb.footprints, ...pcb.tracks, ...pcb.vias].filter((i) => i.locked).map((i) => i.id));
  return items.filter((i) => !locked.has(i.id));
}

/**
 * Moves items. Tracks and vias on the pads of a moved part follow it, and so do tracks that end on a
 * moved via or on the end of a moved track. A track end on the pad of a part that stays keeps there.
 */
export function moveBoardItems(pcb: PCBData, selected: SelectedItem[], dx: number, dy: number): PCBData {
  const items = movable(pcb, selected);
  if (items.length === 0 || (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9)) return pcb;
  const f = (p: Point2D) => ({ x: clean(p.x + dx), y: clean(p.y + dy) });
  const copper = boardCopperLayers(pcb);
  const footprints = ids(items, 'footprint');
  const chosenTracks = ids(items, 'track');
  const chosenVias = ids(items, 'via');

  // Which track ends and vias move
  const attached = PCBTrackAttachmentHelper.moveMultipleFootprintsWithTracks([...footprints], { x: dx, y: dy }, pcb.footprints, pcb.tracks, pcb.vias);
  const startMoves = new Set<string>();
  const endMoves = new Set<string>();
  const viaMoves = new Set(chosenVias);
  attached.tracks.forEach((t, i) => {
    const old = pcb.tracks[i];
    if (t.x1 !== old.x1 || t.y1 !== old.y1) startMoves.add(t.id);
    if (t.x2 !== old.x2 || t.y2 !== old.y2) endMoves.add(t.id);
  });
  attached.vias.forEach((v, i) => (v.x !== pcb.vias[i].x || v.y !== pcb.vias[i].y) && viaMoves.add(v.id));

  const heldPads = chosenTracks.size === 0 ? [] : pcb.footprints.filter((fp) => !footprints.has(fp.id)).flatMap((fp) => fp.pads.filter((p) => p.type !== 'npth').map((pad) => ({ shape: padWorldShape(fp, pad), layers: padCopperLayers(pad, copper), bounds: footprintWorldBounds(fp) })));
  const held = (p: Point2D, layer: PCBLayerId) =>
    heldPads.some((h) => h.layers.includes(layer) && p.x >= h.bounds.minX && p.x <= h.bounds.maxX && p.y >= h.bounds.minY && p.y <= h.bounds.maxY && pointToShapeDistance(p, h.shape) <= SNAP);
  const pulled: Array<{ p: Point2D; layer: PCBLayerId }> = [];
  pcb.tracks.forEach((t) => {
    if (!chosenTracks.has(t.id)) return;
    if (!held(head(t), t.layer)) {
      startMoves.add(t.id);
      pulled.push({ p: head(t), layer: t.layer });
    }
    if (!held(tail(t), t.layer)) {
      endMoves.add(t.id);
      pulled.push({ p: tail(t), layer: t.layer });
    }
  });
  pcb.vias.forEach((v) => {
    if (!v.locked && pulled.some((e) => near(e.p, v))) viaMoves.add(v.id);
  });
  const movedVias = pcb.vias.filter((v) => viaMoves.has(v.id));
  pcb.tracks.forEach((t) => {
    if (t.locked) return;
    const follows = (p: Point2D) =>
      movedVias.some((v) => Math.hypot(v.x - p.x, v.y - p.y) <= v.diameter / 2 && v.netName === t.netName && viaCopperLayers(v, copper).includes(t.layer)) ||
      pulled.some((e) => e.layer === t.layer && near(e.p, p));
    if (movedVias.length === 0 && pulled.length === 0) return;
    if (!startMoves.has(t.id) && follows(head(t)) && !held(head(t), t.layer)) startMoves.add(t.id);
    if (!endMoves.has(t.id) && follows(tail(t)) && !held(tail(t), t.layer)) endMoves.add(t.id);
  });

  const next = mapOthers(pcb, items, f);
  return {
    ...next,
    footprints: attached.footprints,
    tracks: pcb.tracks.map((t) => {
      const [s, e] = [startMoves.has(t.id), endMoves.has(t.id)];
      if (!s && !e) return t;
      const [a, b] = [s ? f(head(t)) : head(t), e ? f(tail(t)) : tail(t)];
      return { ...t, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }),
    vias: pcb.vias.map((v) => (viaMoves.has(v.id) ? { ...v, ...f(v) } : v)),
  };
}

function middle(pcb: PCBData, items: SelectedItem[], grid: number): Point2D | null {
  const boxes = items.map((i) => boardItemBounds(pcb, i)).filter((b): b is BoundingBox2D => b !== null);
  if (boxes.length === 0) return null;
  const snap = (v: number) => clean(Math.round(v / grid) * grid);
  return {
    x: snap((Math.min(...boxes.map((b) => b.minX)) + Math.max(...boxes.map((b) => b.maxX))) / 2),
    y: snap((Math.min(...boxes.map((b) => b.minY)) + Math.max(...boxes.map((b) => b.maxY))) / 2),
  };
}

/** Changes the selected parts, and the selected tracks and vias point by point */
function transformBoard(pcb: PCBData, items: SelectedItem[], part: (fp: PCBFootprintInstance) => PCBFootprintInstance, f: (p: Point2D) => Point2D, angle: number, follows?: (pad: { type: string }) => boolean): PCBData {
  const [tracks, vias] = [ids(items, 'track'), ids(items, 'via')];
  const res = PCBTrackAttachmentHelper.transform([...ids(items, 'footprint')], part, pcb.footprints, pcb.tracks, pcb.vias, 0.5, follows);
  return {
    ...mapOthers(pcb, items, f, angle),
    footprints: res.footprints,
    tracks: res.tracks.map((t, i) => {
      if (!tracks.has(t.id)) return t;
      const [a, b] = [f(head(pcb.tracks[i])), f(tail(pcb.tracks[i]))];
      return { ...t, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }),
    vias: res.vias.map((v, i) => (vias.has(v.id) ? { ...v, ...f(pcb.vias[i]) } : v)),
  };
}

/** Turns items clockwise. One part turns about its own origin, several about their middle. */
export function rotateBoardItems(pcb: PCBData, selected: SelectedItem[], degrees = 90, grid = 0.5): PCBData {
  const items = movable(pcb, selected);
  const only = items.length === 1 && items[0].kind === 'footprint' ? pcb.footprints.find((fp) => fp.id === items[0].id) : undefined;
  const c = only ? { x: only.x, y: only.y } : middle(pcb, items, grid);
  if (!c) return pcb;
  const rad = (degrees * Math.PI) / 180;
  const f = (p: Point2D) => ({
    x: clean(c.x + (p.x - c.x) * Math.cos(rad) - (p.y - c.y) * Math.sin(rad)),
    y: clean(c.y + (p.x - c.x) * Math.sin(rad) + (p.y - c.y) * Math.cos(rad)),
  });
  return transformBoard(pcb, items, (fp) => ({ ...fp, ...f(fp), rotation: turn(fp.rotation + degrees) }), f, degrees);
}

/** Moves parts, tracks and texts to the other side of the board, mirrored left to right */
export function flipBoardItems(pcb: PCBData, selected: SelectedItem[], grid = 0.5): PCBData {
  const items = movable(pcb, selected);
  const parts = items.filter((i) => i.kind === 'footprint');
  if (!items.some((i) => ['footprint', 'track', 'boardText'].includes(i.kind))) return pcb;
  const c = parts.length === 1 && items.length === 1 ? pcb.footprints.find((fp) => fp.id === parts[0].id)! : middle(pcb, items, grid);
  if (!c) return pcb;
  const f = (p: Point2D) => ({ x: clean(2 * c.x - p.x), y: p.y });
  // Tracks cannot follow a surface-mount pad through the board; those on plated holes can
  const next = transformBoard(pcb, items, (fp) => ({ ...flipFootprint(fp), ...f(fp) }), f, 0, (pad) => pad.type === 'through_hole');
  const [tracks, texts] = [ids(items, 'track'), ids(items, 'boardText')];
  return {
    ...next,
    tracks: next.tracks.map((t) => (tracks.has(t.id) ? { ...t, layer: flipLayerName(t.layer) } : t)),
    texts: next.texts.map((t) => (texts.has(t.id) ? { ...t, layer: flipLayerName(t.layer), mirror: !t.mirror } : t)),
  };
}

export function deleteBoardItems(pcb: PCBData, items: SelectedItem[]): PCBData {
  const keep = <T extends { id: string }>(kind: ListedKind, list: T[]) => {
    const gone = ids(items, kind);
    return gone.size === 0 ? list : list.filter((i) => !gone.has(i.id));
  };
  const graphics = ids(items, 'graphic');
  return {
    ...pcb,
    footprints: keep('footprint', pcb.footprints),
    tracks: keep('track', pcb.tracks),
    vias: keep('via', pcb.vias),
    zones: keep('zone', pcb.zones),
    keepouts: keep('keepout', pcb.keepouts),
    texts: keep('boardText', pcb.texts),
    dimensions: keep('dimension', pcb.dimensions),
    graphics: graphics.size === 0 ? pcb.graphics : pcb.graphics.filter((_, i) => !graphics.has(String(i))),
  };
}

/** Via size for a net from its net class, never below the limits of the board */
export function viaForNet(netName: string, rules: DesignRules, netGraph?: NetGraph): { diameter: number; drillDiameter: number } {
  const cls = resolveNetClass(netName, rules, netGraph);
  const drillDiameter = Math.max(cls.viaDrill, rules.minDrillDiameter);
  return { drillDiameter, diameter: Math.max(cls.viaDiameter, rules.minViaDiameter, drillDiameter + 2 * rules.minAnnularRing) };
}

export function trackWidthForNet(netName: string, rules: DesignRules, netGraph?: NetGraph): number {
  return Math.max(resolveNetClass(netName, rules, netGraph).trackWidth, rules.minTrackWidth);
}

/** Copper under a point on a layer, to take its net from */
export function netAt(pcb: PCBData, p: Point2D, layer?: PCBLayerId): string | null {
  const copper = boardCopperLayers(pcb);
  const on = (layers: PCBLayerId[]) => !layer || layers.includes(layer);
  for (const fp of pcb.footprints) {
    for (const pad of fp.pads) if (on(padCopperLayers(pad, copper)) && pointToShapeDistance(p, padWorldShape(fp, pad)) <= 0) return pad.netName ?? '';
  }
  const v = pcb.vias.find((i) => on(viaCopperLayers(i, copper)) && Math.hypot(i.x - p.x, i.y - p.y) <= i.diameter / 2);
  if (v) return v.netName;
  const t = pcb.tracks.find((i) => on([i.layer]) && pointToSegmentDistance(p, head(i), tail(i)) <= i.width / 2);
  if (t) return t.netName;
  const z = pcb.zones.find((i) => i.isFilled && on([i.layer]) && (i.filledPolygons ?? []).some((poly) => pointInPolygon(p, poly)));
  return z ? z.netName : null;
}
