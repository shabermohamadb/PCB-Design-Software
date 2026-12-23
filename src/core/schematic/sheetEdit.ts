/**
 * FLOZ ECA - Editing operations on a schematic sheet
 *
 * Pure functions from one sheet to the next, used by the editor for every change to a drawing.
 * Moving, rotating and mirroring keep electrical connections: wires follow the pins they touch,
 * corners slide or bend, and pins that would come apart get a wire between them.
 */

import {
  BoundingBox2D,
  Point2D,
  SchematicNetLabel,
  SchematicSheet,
  SchematicSymbolInstance,
  SchematicWireSegment,
  SymbolDefinition,
} from '../types';
import { newId } from '../util/uuid';
import { SchematicItemKind, SelectedItem } from '../selection';
import { pointToSegmentDistance, segmentsIntersect } from '../geometry/shapes';
import { sheetPinPosition } from './connectivity';
import { SchematicHelper } from './helper';

/** Points closer than this are the same place; the connectivity solver uses the same distance */
const TOUCH = 0.15;
const BUS_ENTRY_LENGTH = 2.54;
const LABEL_SIZE = 2.8;

export type SelectionFilter = Partial<Record<SchematicItemKind, boolean>>;
type Quarter = 0 | 90 | 180 | 270;

const near = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y) <= TOUCH;
const clean = (v: number) => Math.round(v * 1000) / 1000 || 0;
const start = (w: { x1: number; y1: number }): Point2D => ({ x: w.x1, y: w.y1 });
const end = (w: { x2: number; y2: number }): Point2D => ({ x: w.x2, y: w.y2 });
const quarter = (deg: number) => ((((Math.round(deg / 90) * 90) % 360) + 360) % 360) as Quarter;

export function wire(a: Point2D, b: Point2D): SchematicWireSegment {
  return { id: newId('wire'), x1: clean(a.x), y1: clean(a.y), x2: clean(b.x), y2: clean(b.y) };
}

const onWire = (p: Point2D, w: SchematicWireSegment) => pointToSegmentDistance(p, start(w), end(w)) <= TOUCH;
const insideWire = (p: Point2D, w: SchematicWireSegment) => onWire(p, w) && !near(p, start(w)) && !near(p, end(w));

// ---------------------------------------------------------------------------
// Lookup
// ---------------------------------------------------------------------------

/** Field of a sheet that holds each kind of item */
const LISTS = {
  symbol: 'symbols',
  wire: 'wires',
  junction: 'junctions',
  label: 'labels',
  power: 'powerSymbols',
  noConnect: 'noConnects',
  bus: 'buses',
  busEntry: 'busEntries',
  text: 'texts',
  sheet: 'hierarchicalSheets',
} as const satisfies Record<SchematicItemKind, keyof SchematicSheet>;
const KINDS = Object.keys(LISTS) as SchematicItemKind[];

type Item = { id: string };
const listOf = (sheet: SchematicSheet, kind: SchematicItemKind) => (sheet[LISTS[kind]] ?? []) as Item[];

/** Ids of the selected items of each kind that exist on the sheet */
function selectedIds(sheet: SchematicSheet, items: SelectedItem[]): Record<SchematicItemKind, Set<string>> {
  const out = Object.fromEntries(KINDS.map((k) => [k, new Set<string>()])) as Record<SchematicItemKind, Set<string>>;
  items.forEach((i) => out[i.kind as SchematicItemKind]?.add(i.id));
  KINDS.forEach((k) => {
    const present = new Set(listOf(sheet, k).map((i) => i.id));
    out[k] = new Set([...out[k]].filter((id) => present.has(id)));
  });
  return out;
}

export function allItems(sheet: SchematicSheet): SelectedItem[] {
  return KINDS.flatMap((kind) => listOf(sheet, kind).map((i) => ({ kind, id: i.id })));
}

export function busEntryEnd(e: { x: number; y: number; angle: number }): Point2D {
  const rad = (e.angle * Math.PI) / 180;
  return { x: clean(e.x + Math.sign(Math.round(Math.cos(rad) * 10)) * BUS_ENTRY_LENGTH), y: clean(e.y + Math.sign(Math.round(Math.sin(rad) * 10)) * BUS_ENTRY_LENGTH) };
}

/** Box around a text that starts at a point and runs in one of four directions */
function textBounds(p: Point2D, length: number, size: number, orientation: Quarter): BoundingBox2D {
  const run = length * size * 0.62 + size;
  const box = { minX: p.x - 0.8, minY: p.y - size * 0.8, maxX: p.x + run, maxY: p.y + size * 0.8 };
  if (orientation === 180) return { ...box, minX: p.x - run, maxX: p.x + 0.8 };
  if (orientation === 90) return { minX: p.x - size * 0.8, maxX: p.x + size * 0.8, minY: p.y - 0.8, maxY: p.y + run };
  if (orientation === 270) return { minX: p.x - size * 0.8, maxX: p.x + size * 0.8, minY: p.y - run, maxY: p.y + 0.8 };
  return box;
}

const segmentBounds = (w: { x1: number; y1: number; x2: number; y2: number }): BoundingBox2D => ({
  minX: Math.min(w.x1, w.x2),
  minY: Math.min(w.y1, w.y2),
  maxX: Math.max(w.x1, w.x2),
  maxY: Math.max(w.y1, w.y2),
});

/** Box around one item, or null when it is not on the sheet */
export function itemBounds(sheet: SchematicSheet, item: SelectedItem): BoundingBox2D | null {
  const around = (p: Point2D, r: number) => ({ minX: p.x - r, minY: p.y - r, maxX: p.x + r, maxY: p.y + r });
  const find = <T extends Item>(list: T[] | undefined) => list?.find((i) => i.id === item.id);
  switch (item.kind) {
    case 'symbol': {
      const s = find(sheet.symbols);
      return s ? SchematicHelper.getSymbolBoundingBox(s) : null;
    }
    case 'wire':
    case 'bus': {
      const w = item.kind === 'wire' ? find(sheet.wires) : find(sheet.buses);
      return w ? segmentBounds(w) : null;
    }
    case 'junction': {
      const j = find(sheet.junctions);
      return j ? around(j, 0.8) : null;
    }
    case 'noConnect': {
      const n = find(sheet.noConnects);
      return n ? around(n, 1.2) : null;
    }
    case 'label': {
      const l = find(sheet.labels);
      return l ? textBounds(l, l.text.length + (l.type === 'local' ? 0 : 2), LABEL_SIZE, l.orientation) : null;
    }
    case 'power': {
      const p = find(sheet.powerSymbols);
      if (!p) return null;
      const up = p.orientation === 0 || p.orientation === 180;
      const half = up ? Math.max(1.6, p.netName.length * 0.9) : 5;
      return { minX: p.x - half, maxX: p.x + half, minY: p.y - 5, maxY: p.y + 5 };
    }
    case 'busEntry': {
      const e = find(sheet.busEntries);
      if (!e) return null;
      const tip = busEntryEnd(e);
      return segmentBounds({ x1: e.x, y1: e.y, x2: tip.x, y2: tip.y });
    }
    case 'text': {
      const t = find(sheet.texts);
      return t ? textBounds(t, t.text.length, t.fontSize, 0) : null;
    }
    case 'sheet': {
      const b = find(sheet.hierarchicalSheets);
      return b ? { minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height } : null;
    }
    default:
      return null;
  }
}

/** Box around items, or around the whole drawing. Null when there is nothing. */
export function sheetBounds(sheet: SchematicSheet, items: SelectedItem[] = allItems(sheet)): BoundingBox2D | null {
  let out: BoundingBox2D | null = null;
  items.forEach((item) => {
    const b = itemBounds(sheet, item);
    if (!b) return;
    out = out ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) } : b;
  });
  return out;
}

const contains = (b: BoundingBox2D, p: Point2D, margin = 0) => p.x >= b.minX - margin && p.x <= b.maxX + margin && p.y >= b.minY - margin && p.y <= b.maxY + margin;

/** The item under a point. Small things win over the large things they lie on. */
export function hitTest(sheet: SchematicSheet, p: Point2D, tolerance: number, filter: SelectionFilter = {}): SelectedItem | null {
  const enabled = (k: SchematicItemKind) => filter[k] !== false;
  const inBox = (kind: SchematicItemKind): SelectedItem | null => {
    if (!enabled(kind)) return null;
    let best: { id: string; area: number } | null = null;
    for (const i of listOf(sheet, kind)) {
      const b = itemBounds(sheet, { kind, id: i.id });
      if (!b || !contains(b, p)) continue;
      const area = (b.maxX - b.minX) * (b.maxY - b.minY);
      if (!best || area < best.area) best = { id: i.id, area };
    }
    return best && { kind, id: best.id };
  };
  const onLine = (kind: 'wire' | 'bus', reach: number): SelectedItem | null => {
    if (!enabled(kind)) return null;
    let best: { id: string; d: number } | null = null;
    for (const w of (kind === 'wire' ? sheet.wires : sheet.buses) ?? []) {
      const d = pointToSegmentDistance(p, start(w), end(w));
      if (d <= reach && (!best || d < best.d)) best = { id: w.id, d };
    }
    return best && { kind, id: best.id };
  };
  return (
    inBox('noConnect') ??
    inBox('junction') ??
    inBox('label') ??
    inBox('power') ??
    onLine('wire', Math.min(tolerance, 1)) ??
    inBox('busEntry') ??
    inBox('symbol') ??
    onLine('wire', tolerance) ??
    onLine('bus', tolerance * 1.3) ??
    inBox('text') ??
    inBox('sheet')
  );
}

/** Items in a selection box: those fully inside, or with `crossing` also those it cuts */
export function itemsInBox(sheet: SchematicSheet, box: BoundingBox2D, crossing: boolean, filter: SelectionFilter = {}): SelectedItem[] {
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
  return allItems(sheet).filter((item) => {
    if (filter[item.kind as SchematicItemKind] === false) return false;
    const b = itemBounds(sheet, item);
    if (!b) return false;
    if (b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY) return true;
    if (!crossing || b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY) return false;
    const line = item.kind === 'wire' ? sheet.wires.find((w) => w.id === item.id) : item.kind === 'bus' ? sheet.buses?.find((w) => w.id === item.id) : null;
    if (!line) return true;
    return contains(box, start(line)) || contains(box, end(line)) || corners.some((c, i) => segmentsIntersect(c, corners[(i + 1) % 4], start(line), end(line)));
  });
}

/** Places where something other than a wire connects */
function connectionPoints(sheet: SchematicSheet, except?: Set<string>): Point2D[] {
  return [
    ...sheet.symbols.filter((s) => !except?.has(s.id)).flatMap((s) => s.pins.map((pin) => SchematicHelper.getSymbolPinWorldPosition(s, pin))),
    ...sheet.hierarchicalSheets.filter((b) => !except?.has(b.id)).flatMap((b) => b.pins.map((pin) => sheetPinPosition(b, pin))),
  ];
}

const markers = (sheet: SchematicSheet): Point2D[] => [...sheet.labels, ...sheet.powerSymbols, ...sheet.junctions, ...(sheet.busEntries ?? []).flatMap((e) => [{ x: e.x, y: e.y }, busEntryEnd(e)])];

/** Nearest place a wire can connect to: a pin, a sheet pin, a label or a wire end */
export function nearestConnection(sheet: SchematicSheet, p: Point2D, reach: number): Point2D | null {
  let best: Point2D | null = null;
  let distance = reach;
  const consider = (q: Point2D) => {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < distance) {
      distance = d;
      best = { x: q.x, y: q.y };
    }
  };
  connectionPoints(sheet).forEach(consider);
  markers(sheet).forEach(consider);
  sheet.wires.forEach((w) => {
    consider(start(w));
    consider(end(w));
  });
  return best;
}

/** True when a wire that ends here is connected to something */
export function isConnectionPoint(sheet: SchematicSheet, p: Point2D): boolean {
  return connectionPoints(sheet).some((q) => near(p, q)) || markers(sheet).some((q) => near(p, q)) || sheet.wires.some((w) => onWire(p, w));
}

// ---------------------------------------------------------------------------
// Wires
// ---------------------------------------------------------------------------

/** Number of wire arms that leave a point */
const armsAt = (wires: SchematicWireSegment[], p: Point2D) =>
  wires.reduce((n, w) => n + (!onWire(p, w) ? 0 : near(p, start(w)) || near(p, end(w)) ? 1 : 2), 0);

/**
 * Tidies the wires after a change: drops empty and repeated ones, joins pieces that continue each
 * other in a straight line, and puts a dot on every new branch.
 */
export function tidyWires(sheet: SchematicSheet, before?: SchematicSheet): SchematicSheet {
  const fixed = [...connectionPoints(sheet), ...markers(sheet)];
  let wires = sheet.wires.filter((w) => !near(start(w), end(w)));

  // One wire that runs along another adds nothing
  wires = wires.filter((w, i) => !wires.some((o, j) => i !== j && onWire(start(w), o) && onWire(end(w), o) && !(j > i && onWire(start(o), w) && onWire(end(o), w))));

  for (let merged = true; merged; ) {
    merged = false;
    const ends = new Map<string, Array<{ w: SchematicWireSegment; far: Point2D; p: Point2D }>>();
    wires.forEach((w) => {
      [
        { w, p: start(w), far: end(w) },
        { w, p: end(w), far: start(w) },
      ].forEach((e) => {
        const key = `${Math.round(e.p.x * 5)},${Math.round(e.p.y * 5)}`;
        ends.set(key, [...(ends.get(key) ?? []), e]);
      });
    });
    const gone = new Set<string>();
    const added: SchematicWireSegment[] = [];
    ends.forEach((at) => {
      if (at.length !== 2 || at[0].w === at[1].w || gone.has(at[0].w.id) || gone.has(at[1].w.id)) return;
      const [a, b] = at;
      const cross = (a.far.x - a.p.x) * (b.far.y - b.p.y) - (a.far.y - a.p.y) * (b.far.x - b.p.x);
      const dot = (a.far.x - a.p.x) * (b.far.x - b.p.x) + (a.far.y - a.p.y) * (b.far.y - b.p.y);
      if (Math.abs(cross) > 1e-3 || dot >= 0 || fixed.some((f) => near(f, a.p)) || wires.some((w) => insideWire(a.p, w))) return;
      gone.add(a.w.id).add(b.w.id);
      added.push({ ...wire(a.far, b.far), id: a.w.id, netName: a.w.netName });
    });
    if (added.length > 0) {
      const replaced = new Map(added.map((w) => [w.id, w]));
      wires = wires.flatMap((w) => (replaced.has(w.id) ? [replaced.get(w.id)!] : gone.has(w.id) ? [] : [w]));
      merged = true;
    }
  }

  // Dots: one on each branch, none left behind where the wires went away
  const junctions = sheet.junctions.filter((j) => !before || armsAt(before.wires, j) === 0 || armsAt(wires, j) >= 2);
  const known = new Set(before?.wires);
  wires.forEach((w) => {
    if (known.has(w)) return;
    const candidates = [start(w), end(w), ...wires.flatMap((o) => (o === w ? [] : [start(o), end(o)].filter((p) => insideWire(p, w))))];
    candidates.forEach((p) => {
      if (armsAt(wires, p) >= 3 && !junctions.some((j) => near(j, p))) junctions.push({ id: newId('junc'), x: clean(p.x), y: clean(p.y) });
    });
  });
  return { ...sheet, wires, junctions };
}

/** Adds a wire through a list of points */
export function addWirePath(sheet: SchematicSheet, points: Point2D[]): SchematicSheet {
  const added = points.slice(1).map((p, i) => wire(points[i], p)).filter((w) => !near(start(w), end(w)));
  return added.length === 0 ? sheet : tidyWires({ ...sheet, wires: [...sheet.wires, ...added] }, sheet);
}

/** Right-angled path between two points */
export function elbowPath(a: Point2D, b: Point2D, horizontalFirst: boolean): Point2D[] {
  if (Math.abs(a.x - b.x) <= TOUCH || Math.abs(a.y - b.y) <= TOUCH) return [a, b];
  return [a, horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b];
}

/**
 * Right-angled path that touches none of the given points on its way, since touching a foreign pin
 * would connect it. Tries the plain elbows first, then paths with a jog.
 */
function clearPath(a: Point2D, b: Point2D, horizontalFirst: boolean, avoid: Point2D[]): Point2D[] {
  const obstacles = avoid.filter((p) => !near(p, a) && !near(p, b));
  const contacts = (path: Point2D[]) => obstacles.filter((p) => path.slice(1).some((q, i) => pointToSegmentDistance(p, path[i], q) <= TOUCH)).length;
  const candidates: Point2D[][] = [elbowPath(a, b, horizontalFirst), elbowPath(a, b, !horizontalFirst)];
  for (const step of [0, 2.54, -2.54, 5.08, -5.08, 7.62, -7.62]) {
    const x = clean(step === 0 ? (a.x + b.x) / 2 : step > 0 ? Math.max(a.x, b.x) + step : Math.min(a.x, b.x) + step);
    const y = clean(step === 0 ? (a.y + b.y) / 2 : step > 0 ? Math.max(a.y, b.y) + step : Math.min(a.y, b.y) + step);
    const sideways = [a, { x, y: a.y }, { x, y: b.y }, b];
    const upright = [a, { x: a.x, y }, { x: b.x, y }, b];
    candidates.push(...(horizontalFirst ? [sideways, upright] : [upright, sideways]));
  }
  let best = candidates[0];
  let fewest = Infinity;
  for (const path of candidates) {
    const n = contacts(path);
    if (n < fewest) {
      best = path;
      fewest = n;
    }
    if (n === 0) break;
  }
  return best.filter((p, i) => i === 0 || !near(p, best[i - 1]));
}

// ---------------------------------------------------------------------------
// Moving, rotating and mirroring
// ---------------------------------------------------------------------------

interface Transform {
  point(p: Point2D): Point2D;
  symbol(s: SchematicSymbolInstance): Pick<SchematicSymbolInstance, 'rotation' | 'mirrorX'>;
  angle(deg: number): number;
}

/** Cuts wires wherever something attaches between their ends, so that each piece can move on its own */
function splitAtAttachments(wires: SchematicWireSegment[], keepWhole: Set<string>, points: Point2D[]): SchematicWireSegment[] {
  const attach = [...points, ...wires.flatMap((w) => [start(w), end(w)])];
  return wires.flatMap((w) => {
    if (keepWhole.has(w.id)) return [w];
    const cuts = attach.filter((p) => insideWire(p, w)).sort((a, b) => Math.hypot(a.x - w.x1, a.y - w.y1) - Math.hypot(b.x - w.x1, b.y - w.y1));
    const path = [start(w), ...cuts.filter((p, i) => i === 0 || !near(p, cuts[i - 1])), end(w)];
    if (path.length === 2) return [w];
    return path.slice(1).map((p, i) => ({ ...wire(path[i], p), id: i === 0 ? w.id : newId('wire'), netName: w.netName }));
  });
}

function relocate(sheet: SchematicSheet, items: SelectedItem[], t: Transform): SchematicSheet {
  const chosen = selectedIds(sheet, items);
  const movedWires = sheet.wires.filter((w) => chosen.wire.has(w.id));
  const movedParts = new Set([...chosen.symbol, ...chosen.sheet]);
  const stayingPins = connectionPoints(sheet, movedParts);
  const movedPins = [
    ...sheet.symbols.filter((s) => chosen.symbol.has(s.id)).flatMap((s) => s.pins.map((pin) => SchematicHelper.getSymbolPinWorldPosition(s, pin))),
    ...sheet.hierarchicalSheets.filter((b) => chosen.sheet.has(b.id)).flatMap((b) => b.pins.map((pin) => sheetPinPosition(b, pin))),
  ];

  // Labels, dots and flags travel with the pin or wire they sit on
  const carried = (p: Point2D) => movedPins.some((q) => near(p, q)) || movedWires.some((w) => onWire(p, w));
  const moves = (kind: SchematicItemKind, i: { id: string; x: number; y: number }) => chosen[kind].has(i.id) || carried(i);
  const shift = <T extends { id: string; x: number; y: number }>(kind: SchematicItemKind, list: T[] | undefined, extra?: (i: T) => Partial<T>) =>
    (list ?? []).map((i) => {
      if (!moves(kind, i)) return i;
      const p = t.point(i);
      return { ...i, x: clean(p.x), y: clean(p.y), ...(chosen[kind].has(i.id) ? extra?.(i) : undefined) };
    });

  const movedMarkers = [
    ...sheet.labels.filter((i) => chosen.label.has(i.id)),
    ...sheet.powerSymbols.filter((i) => chosen.power.has(i.id)),
    ...sheet.junctions.filter((i) => chosen.junction.has(i.id)),
  ];
  // A selected label or dot alone does not pull wires along; a power symbol does, like any part
  const pulling = [...movedPins, ...movedWires.flatMap((w) => [start(w), end(w)]), ...sheet.powerSymbols.filter((i) => chosen.power.has(i.id))];
  const isMoved = (p: Point2D) => pulling.some((q) => near(p, q)) || movedWires.some((w) => onWire(p, w));

  // ----- Wires -----
  const pieces = splitAtAttachments(sheet.wires, chosen.wire, [...stayingPins, ...movedPins, ...markers(sheet)]);
  const result = new Map<string, SchematicWireSegment>();
  const extra: SchematicWireSegment[] = [];
  const place = (w: SchematicWireSegment, a: Point2D, b: Point2D) =>
    result.set(w.id, { ...w, x1: clean(a.x), y1: clean(a.y), x2: clean(b.x), y2: clean(b.y), startConnection: undefined, endConnection: undefined });
  const stayingMarkers = markers(sheet).filter((p) => !movedMarkers.some((m) => near(m, p)));

  // Everything a changed wire must not run into
  const avoid = [
    ...stayingPins,
    ...movedPins.map(t.point),
    ...stayingMarkers,
    ...pieces.filter((w) => !chosen.wire.has(w.id)).flatMap((w) => [start(w), end(w)]).filter((p) => !isMoved(p)),
  ];
  const lay = (w: SchematicWireSegment, a: Point2D, b: Point2D, horizontal: boolean, oldCorner?: Point2D) => {
    const path = clearPath(a, b, horizontal, oldCorner ? avoid.filter((p) => !near(p, oldCorner)) : avoid);
    place(w, path[0], path[1] ?? b);
    path.slice(2).forEach((q, i) => extra.push(wire(path[i + 1], q)));
  };

  pieces.forEach((w) => {
    if (chosen.wire.has(w.id)) place(w, t.point(start(w)), t.point(end(w)));
  });
  pieces.forEach((w) => {
    if (result.has(w.id)) return;
    const [aMoves, bMoves] = [isMoved(start(w)), isMoved(end(w))];
    if (!aMoves && !bMoves) return;
    const from = aMoves ? start(w) : end(w);
    const far = aMoves ? end(w) : start(w);
    const to = t.point(from);
    if (aMoves && bMoves) {
      lay(w, to, t.point(far), Math.abs(w.y1 - w.y2) <= TOUCH);
      return;
    }
    const horizontal = Math.abs(w.y1 - w.y2) <= TOUCH;
    const vertical = Math.abs(w.x1 - w.x2) <= TOUCH;
    if (!horizontal && !vertical) {
      place(w, to, far);
      return;
    }
    // A plain corner at the far end slides, which keeps the shape of the connection
    const corner = pieces.filter((o) => o !== w && (near(start(o), far) || near(end(o), far)));
    const next = corner[0];
    const nextIsAcross = next && (horizontal ? Math.abs(next.x1 - next.x2) <= TOUCH : Math.abs(next.y1 - next.y2) <= TOUCH);
    if (corner.length === 1 && nextIsAcross && !result.has(next.id) && ![...stayingPins, ...stayingMarkers].some((p) => near(p, far))) {
      const nextFar = near(start(next), far) ? end(next) : start(next);
      const nextTo = isMoved(nextFar) ? t.point(nextFar) : nextFar;
      result.set(next.id, { ...next, x2: next.x1, y2: next.y1 }); // replaced by the path below
      lay(w, to, nextTo, horizontal, far);
      return;
    }
    lay(w, to, far, horizontal);
  });

  // A pin that stays where something moved away keeps its connection through a new wire
  stayingPins.forEach((p) => {
    const touched = movedPins.some((q) => near(p, q)) || movedWires.some((w) => onWire(p, w));
    if (!touched) return;
    const path = clearPath(p, t.point(p), true, avoid);
    path.slice(1).forEach((q, i) => extra.push(wire(path[i], q)));
  });

  const next: SchematicSheet = {
    ...sheet,
    symbols: sheet.symbols.map((s) => {
      if (!chosen.symbol.has(s.id)) return s;
      const p = t.point(s);
      return { ...s, x: clean(p.x), y: clean(p.y), ...t.symbol(s) };
    }),
    wires: [...pieces.map((w) => result.get(w.id) ?? w), ...extra],
    junctions: shift('junction', sheet.junctions),
    labels: shift('label', sheet.labels, (l) => ({ orientation: quarter(t.angle(l.orientation)) })),
    powerSymbols: shift('power', sheet.powerSymbols, (p) => ({ orientation: quarter(t.angle(p.orientation)) })),
    noConnects: shift('noConnect', sheet.noConnects),
    busEntries: shift('busEntry', sheet.busEntries, (e) => ({ angle: ((((t.angle(e.angle) % 360) + 360) % 360) as 45 | 135 | 225 | 315) })),
    texts: shift('text', sheet.texts),
    hierarchicalSheets: sheet.hierarchicalSheets.map((b) => {
      if (!chosen.sheet.has(b.id)) return b;
      const c = t.point({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
      return { ...b, x: clean(c.x - b.width / 2), y: clean(c.y - b.height / 2) };
    }),
    buses: (sheet.buses ?? []).map((b) => {
      if (!chosen.bus.has(b.id)) return b;
      const [a, c] = [t.point(start(b)), t.point(end(b))];
      return { ...b, x1: clean(a.x), y1: clean(a.y), x2: clean(c.x), y2: clean(c.y) };
    }),
  };
  return tidyWires(next, sheet);
}

/** Moves items. Wires that hang on them follow. */
export function moveItems(sheet: SchematicSheet, items: SelectedItem[], dx: number, dy: number): SchematicSheet {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return sheet;
  // A single wire that is attached at its ends slides sideways instead of tearing its neighbours off
  if (items.length === 1 && items[0].kind === 'wire') {
    const w = sheet.wires.find((x) => x.id === items[0].id);
    const attached = w && [start(w), end(w)].some((p) => connectionPoints(sheet).some((q) => near(p, q)) || armsAt(sheet.wires, p) > 1);
    if (w && attached) {
      if (Math.abs(w.y1 - w.y2) <= TOUCH) dx = 0;
      else if (Math.abs(w.x1 - w.x2) <= TOUCH) dy = 0;
      if (dx === 0 && dy === 0) return sheet;
    }
  }
  return relocate(sheet, items, {
    point: (p) => ({ x: p.x + dx, y: p.y + dy }),
    symbol: (s) => ({ rotation: s.rotation, mirrorX: s.mirrorX }),
    angle: (a) => a,
  });
}

/** Point about which a selection turns: the origin of a single part, else the middle, on the grid */
function pivot(sheet: SchematicSheet, items: SelectedItem[], grid: number): Point2D | null {
  if (items.length === 1) {
    const only = listOf(sheet, items[0].kind as SchematicItemKind).find((i) => i.id === items[0].id) as (Item & Partial<Point2D>) | undefined;
    if (only && only.x !== undefined && only.y !== undefined && items[0].kind !== 'sheet') return { x: only.x, y: only.y };
  }
  const b = sheetBounds(sheet, items);
  if (!b) return null;
  const snap = (v: number) => clean(Math.round(v / grid) * grid);
  return { x: snap((b.minX + b.maxX) / 2), y: snap((b.minY + b.maxY) / 2) };
}

/** Turns items a quarter clockwise */
export function rotateItems(sheet: SchematicSheet, items: SelectedItem[], grid = 1.27): SchematicSheet {
  const c = pivot(sheet, items, grid);
  if (!c) return sheet;
  return relocate(sheet, items, {
    point: (p) => ({ x: c.x - (p.y - c.y), y: c.y + (p.x - c.x) }),
    symbol: (s) => ({ rotation: quarter(s.rotation + 90), mirrorX: s.mirrorX }),
    angle: (a) => a + 90,
  });
}

/** Mirrors items left to right */
export function mirrorItems(sheet: SchematicSheet, items: SelectedItem[], grid = 1.27): SchematicSheet {
  const c = pivot(sheet, items, grid);
  if (!c) return sheet;
  return relocate(sheet, items, {
    point: (p) => ({ x: 2 * c.x - p.x, y: p.y }),
    symbol: (s) => ({ rotation: quarter(360 - s.rotation), mirrorX: !s.mirrorX }),
    angle: (a) => 180 - a,
  });
}

// ---------------------------------------------------------------------------
// Deleting, copying and placing
// ---------------------------------------------------------------------------

/** Deletes items, together with wires that led only to a deleted part */
export function deleteItems(sheet: SchematicSheet, items: SelectedItem[]): SchematicSheet {
  const chosen = selectedIds(sheet, items);
  if (KINDS.every((k) => chosen[k].size === 0)) return sheet;
  const gone = [
    ...sheet.symbols.filter((s) => chosen.symbol.has(s.id)).flatMap((s) => s.pins.map((pin) => SchematicHelper.getSymbolPinWorldPosition(s, pin))),
    ...sheet.powerSymbols.filter((p) => chosen.power.has(p.id)),
  ];
  const keep = <T extends Item>(kind: SchematicItemKind, list: T[] | undefined) => (list ?? []).filter((i) => !chosen[kind].has(i.id));
  const next: SchematicSheet = {
    ...sheet,
    symbols: keep('symbol', sheet.symbols),
    wires: keep('wire', sheet.wires),
    junctions: keep('junction', sheet.junctions),
    labels: keep('label', sheet.labels),
    powerSymbols: keep('power', sheet.powerSymbols),
    noConnects: keep('noConnect', sheet.noConnects).filter((n) => !gone.some((p) => near(p, n))),
    buses: keep('bus', sheet.buses),
    busEntries: keep('busEntry', sheet.busEntries),
    texts: keep('text', sheet.texts),
    hierarchicalSheets: keep('sheet', sheet.hierarchicalSheets),
  };
  const attached = [...connectionPoints(next), ...next.labels, ...next.powerSymbols, ...(next.busEntries ?? [])];
  gone.forEach((at) => {
    let p: Point2D = at;
    for (;;) {
      const here = next.wires.filter((w) => onWire(p, w));
      if (here.length !== 1 || insideWire(p, here[0]) || attached.some((q) => near(p, q))) return;
      const [w] = here;
      next.wires = next.wires.filter((o) => o !== w);
      p = near(p, start(w)) ? end(w) : start(w);
    }
  });
  return tidyWires(next, sheet);
}

/** Part of a sheet, kept for pasting */
export type SheetClip = Pick<SchematicSheet, 'symbols' | 'wires' | 'junctions' | 'labels' | 'powerSymbols' | 'noConnects' | 'buses' | 'busEntries' | 'texts'>;

export function copyItems(sheet: SchematicSheet, items: SelectedItem[]): SheetClip | null {
  const chosen = selectedIds(sheet, items);
  const pick = <T extends Item>(kind: SchematicItemKind, list: T[] | undefined) => (list ?? []).filter((i) => chosen[kind].has(i.id));
  const clip: SheetClip = {
    symbols: pick('symbol', sheet.symbols),
    wires: pick('wire', sheet.wires),
    junctions: pick('junction', sheet.junctions),
    labels: pick('label', sheet.labels),
    powerSymbols: pick('power', sheet.powerSymbols),
    noConnects: pick('noConnect', sheet.noConnects),
    buses: pick('bus', sheet.buses),
    busEntries: pick('busEntry', sheet.busEntries),
    texts: pick('text', sheet.texts),
  };
  return Object.values(clip).some((list) => list && list.length > 0) ? clip : null;
}

/**
 * Pastes a copy, moved by an offset. Parts get new references that are free in the whole project.
 * Units of one part stay together.
 */
export function pasteItems(
  sheet: SchematicSheet,
  clip: SheetClip,
  offset: Point2D,
  projectSymbols: Array<Pick<SchematicSymbolInstance, 'reference'>>
): { sheet: SchematicSheet; items: SelectedItem[] } {
  const items: SelectedItem[] = [];
  const used = [...projectSymbols];
  const renamed = new Map<string, string>();
  const track = <T extends Item>(kind: SchematicItemKind, prefix: string, i: T): T => {
    const id = newId(prefix);
    items.push({ kind, id });
    return { ...i, id };
  };
  const at = <T extends Item & Point2D>(kind: SchematicItemKind, prefix: string, list: T[] | undefined) =>
    (list ?? []).map((i) => ({ ...track(kind, prefix, i), x: clean(i.x + offset.x), y: clean(i.y + offset.y) }));
  const line = <T extends Item & { x1: number; y1: number; x2: number; y2: number }>(kind: SchematicItemKind, list: T[] | undefined) =>
    (list ?? []).map((i) => ({ ...track(kind, kind, i), x1: clean(i.x1 + offset.x), y1: clean(i.y1 + offset.y), x2: clean(i.x2 + offset.x), y2: clean(i.y2 + offset.y) }));

  const symbols = at('symbol', 'sym', clip.symbols).map((s) => {
    let reference = renamed.get(s.reference);
    if (!reference) {
      reference = SchematicHelper.getNextReference(s.reference, used);
      renamed.set(s.reference, reference);
      used.push({ reference });
    }
    return { ...s, reference };
  });
  const next: SchematicSheet = {
    ...sheet,
    symbols: [...sheet.symbols, ...symbols],
    wires: [...sheet.wires, ...line('wire', clip.wires).map((w) => ({ ...w, startConnection: undefined, endConnection: undefined }))],
    junctions: [...sheet.junctions, ...at('junction', 'junc', clip.junctions)],
    labels: [...sheet.labels, ...at('label', 'lbl', clip.labels)],
    powerSymbols: [...sheet.powerSymbols, ...at('power', 'pwr', clip.powerSymbols)],
    noConnects: [...(sheet.noConnects ?? []), ...at('noConnect', 'nc', clip.noConnects)],
    buses: [...(sheet.buses ?? []), ...line('bus', clip.buses)],
    busEntries: [...(sheet.busEntries ?? []), ...at('busEntry', 'be', clip.busEntries)],
    texts: [...sheet.texts, ...at('text', 'txt', clip.texts)],
  };
  return { sheet: next, items };
}

/**
 * Creates a part from a library symbol. For a part with several units, the unit is the wanted one,
 * or the next free one of a part of the same kind that has units left.
 */
export function createSymbol(
  def: SymbolDefinition,
  at: Point2D,
  projectSymbols: SchematicSymbolInstance[],
  options: { rotation?: Quarter; mirrorX?: boolean; unit?: number } = {}
): SchematicSymbolInstance {
  const units = (def.units ?? []).filter((u) => u.unit > 0);
  let unit = units.find((u) => u.unit === (options.unit ?? 1)) ?? units[0];
  let reference: string | undefined;
  if (units.length > 1) {
    const placed = new Map<string, Set<number>>();
    projectSymbols.filter((s) => s.symbolDefId === def.id).forEach((s) => placed.set(s.reference, (placed.get(s.reference) ?? new Set()).add(s.unit)));
    for (const [ref, taken] of placed) {
      const free = units.find((u) => !taken.has(u.unit) && (options.unit === undefined || u.unit === options.unit));
      if (!free) continue;
      reference = ref;
      unit = free;
      break;
    }
  }
  const shared = def.units?.find((u) => u.unit === 0)?.pins ?? [];
  const pins = unit ? [...unit.pins, ...shared.filter((p) => !unit.pins.some((q) => q.id === p.id))] : def.pins;
  return {
    id: newId('sym'),
    symbolDefId: def.id,
    reference: reference ?? SchematicHelper.getNextReference(def.defaultPrefix || 'U', projectSymbols),
    value: def.isPower && def.powerNetName ? def.powerNetName : def.name,
    footprint: def.defaultFootprint || '',
    x: clean(at.x),
    y: clean(at.y),
    rotation: options.rotation ?? 0,
    mirrorX: options.mirrorX ?? false,
    unit: unit?.unit ?? 1,
    unitSuffix: units.length > 1 ? unit?.name : undefined,
    fields: def.description ? { Description: def.description } : {},
    pins: pins.map((p) => ({ ...p })),
  };
}

export function createLabel(text: string, at: Point2D, type: SchematicNetLabel['type']): SchematicNetLabel {
  return { id: newId('lbl'), text, type, x: clean(at.x), y: clean(at.y), orientation: 0 };
}
