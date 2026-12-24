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
import { PointIndex, TOUCH, WirePathFinder, clean, closeFormerGaps, elbowPath, end, insideWire, near, onWire, settleWires, start, wire } from './wiring';
import { SchematicItemKind, SelectedItem } from '../selection';
import { pointToSegmentDistance, segmentsIntersect } from '../geometry/shapes';
import { sheetPinPosition } from './connectivity';
import { SchematicHelper } from './helper';

const BUS_ENTRY_LENGTH = 2.54;
const LABEL_SIZE = 2.8;

export type SelectionFilter = Partial<Record<SchematicItemKind, boolean>>;
type Quarter = 0 | 90 | 180 | 270;

const quarter = (deg: number) => ((((Math.round(deg / 90) * 90) % 360) + 360) % 360) as Quarter;

export { elbowPath, wire };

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

/** Places where a wire counts as arriving at a pin: parts, sheets, supplies and bus entries */
const terminals = (sheet: SchematicSheet): Point2D[] => [...connectionPoints(sheet), ...sheet.powerSymbols.map(({ x, y }) => ({ x, y })), ...(sheet.busEntries ?? []).flatMap((e) => [{ x: e.x, y: e.y }, busEntryEnd(e)])];

/** Brings wires and dots into order after a change. What is connected stays the same. */
export const tidyWires = (sheet: SchematicSheet): SchematicSheet => settleWires(sheet, terminals(sheet));

/** Prepares a sheet from a project of an older format, in which things only had to be close */
export const upgradeWires = (sheet: SchematicSheet): SchematicSheet => tidyWires(closeFormerGaps(sheet, terminals(sheet)));

/** Adds a wire through a list of points */
export function addWirePath(sheet: SchematicSheet, points: Point2D[]): SchematicSheet {
  const added = points.slice(1).map((p, i) => wire(points[i], p)).filter((w) => !near(start(w), end(w)));
  return added.length === 0 ? sheet : tidyWires({ ...sheet, wires: [...sheet.wires, ...added] });
}

/** Joins the wires that cross at a point. Returns the same sheet when no wires cross there. */
export function addJunction(sheet: SchematicSheet, p: Point2D): SchematicSheet {
  if (sheet.junctions.some((j) => near(j, p))) return sheet;
  const next = tidyWires({ ...sheet, junctions: [...sheet.junctions, { id: newId('junc'), x: clean(p.x), y: clean(p.y) }] });
  return next.junctions.some((j) => near(j, p)) ? next : sheet;
}

/** Nearest place where two wires cross without being joined */
export function nearestCrossing(sheet: SchematicSheet, p: Point2D, reach: number): Point2D | null {
  const close = sheet.wires.filter((w) => onWire(p, w, reach));
  let best: Point2D | null = null;
  close.forEach((v, i) =>
    close.slice(i + 1).forEach((w) => {
      const [ax, ay, bx, by] = [v.x2 - v.x1, v.y2 - v.y1, w.x2 - w.x1, w.y2 - w.y1];
      const det = ax * by - ay * bx;
      if (Math.abs(det) < 1e-9) return;
      const t = ((w.x1 - v.x1) * by - (w.y1 - v.y1) * bx) / det;
      const q = { x: clean(v.x1 + ax * t), y: clean(v.y1 + ay * t) };
      if (!onWire(q, v) || !onWire(q, w) || !near(p, q, reach)) return;
      if (!best || Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = q;
    })
  );
  return best;
}

/**
 * Where a wire point goes for a cursor position. A connection attracts it only when it is as close as
 * the grid point, so that a wire can still be drawn one grid step beside a pin, and a point never ends
 * up just beside a pin without touching it.
 */
export function snapToConnection(sheet: SchematicSheet, cursor: Point2D, gridPoint: Point2D, grid: number, reach: number): { point: Point2D; connected: boolean } {
  const anchor = nearestConnection(sheet, cursor, Math.min(reach, grid));
  const distance = (p: Point2D) => Math.hypot(p.x - cursor.x, p.y - cursor.y);
  if (anchor && (distance(anchor) <= distance(gridPoint) + 1e-6 || near(anchor, gridPoint, grid * 0.6))) return { point: anchor, connected: true };
  // Beside the ends of a wire: onto the wire, at the grid position along it
  const beside = sheet.wires
    .map((w) => ({ w, d: pointToSegmentDistance(cursor, start(w), end(w)) }))
    .filter(({ d }) => d <= Math.min(reach, grid / 2))
    .sort((a, b) => a.d - b.d);
  for (const { w } of beside) {
    const level = Math.abs(w.y1 - w.y2) <= TOUCH;
    if (!level && Math.abs(w.x1 - w.x2) > TOUCH) continue;
    const point = level ? { x: gridPoint.x, y: w.y1 } : { x: w.x1, y: gridPoint.y };
    if (onWire(point, w)) return { point, connected: true };
  }
  return { point: gridPoint, connected: isConnectionPoint(sheet, gridPoint) };
}

/** Takes one end of a wire to another place, with a corner if needed. What else met there stays. */
export function moveWireEnd(sheet: SchematicSheet, id: string, which: 'start' | 'end', to: Point2D): SchematicSheet {
  const w = sheet.wires.find((x) => x.id === id);
  if (!w || near(which === 'start' ? start(w) : end(w), to)) return sheet;
  const fixed = which === 'start' ? end(w) : start(w);
  const path = elbowPath(fixed, to, Math.abs(w.y1 - w.y2) <= TOUCH);
  const wires = path.slice(1).map((p, i) => ({ ...wire(path[i], p), ...(i === 0 && { id }) }));
  return tidyWires({ ...sheet, wires: sheet.wires.flatMap((x) => (x === w ? wires : [x])) });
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
function cutAtAttachments(wires: SchematicWireSegment[], points: Point2D[]): Array<{ w: SchematicWireSegment; of: string }> {
  const index = new PointIndex<true>();
  [...points, ...wires.flatMap((w) => [start(w), end(w)])].forEach((p) => index.at(p).length === 0 && index.add(p, true));
  return wires.filter((w) => !near(start(w), end(w))).flatMap((w) => {
    const from = (p: Point2D) => Math.hypot(p.x - w.x1, p.y - w.y1);
    const cuts = index.along(start(w), end(w)).map((e) => e.p).filter((p) => insideWire(p, w)).sort((a, b) => from(a) - from(b));
    const path = [start(w), ...cuts, end(w)];
    return path.slice(1).map((p, i) => ({ w: path.length === 2 ? w : { ...wire(path[i], p), ...(i === 0 && { id: w.id }) }, of: w.id }));
  });
}

/** A place on the sheet where wires end or something connects, before a move */
interface Node {
  p: Point2D;
  id: number;
  /** Goes along with what is moved */
  moves: boolean;
  /** Something stays here: a pin that is not moved, or wires that go on past the moved one */
  held: boolean;
  /** Pins, labels and other things here, which a corner may not slide away from */
  marked: boolean;
  wires: SchematicWireSegment[];
}

/**
 * Moves items and keeps every connection. Wires between moved things move with them, wires to things
 * that stay are drawn anew: with the same shape where possible, and never across a foreign pin, wire
 * end or corner, since that would connect it.
 */
function relocate(sheet: SchematicSheet, items: SelectedItem[], t: Transform, grid: number): SchematicSheet {
  const chosen = selectedIds(sheet, items);
  const movedParts = new Set([...chosen.symbol, ...chosen.sheet]);
  const stayingPins = connectionPoints(sheet, movedParts);
  const movedPins = [
    ...sheet.symbols.filter((s) => chosen.symbol.has(s.id)).flatMap((s) => s.pins.map((pin) => SchematicHelper.getSymbolPinWorldPosition(s, pin))),
    ...sheet.hierarchicalSheets.filter((b) => chosen.sheet.has(b.id)).flatMap((b) => b.pins.map((pin) => sheetPinPosition(b, pin))),
  ];
  // A selected label moves alone. A supply or a dot takes its wires along.
  const loose = new Set(sheet.labels.filter((l) => chosen.label.has(l.id)));
  const marks = [...sheet.labels.filter((l) => !loose.has(l)), ...sheet.powerSymbols, ...sheet.junctions, ...(sheet.busEntries ?? []).flatMap((e) => [{ x: e.x, y: e.y }, busEntryEnd(e)])];

  // ----- 1. The drawing as places joined by straight pieces -----
  const nodes: Node[] = [];
  const nodeIndex = new PointIndex<Node>();
  const nodeAt = (p: Point2D): Node => {
    let node = nodeIndex.at(p)[0];
    if (!node) {
      node = { p: { x: p.x, y: p.y }, id: nodes.length, moves: false, held: false, marked: false, wires: [] };
      nodes.push(node);
      nodeIndex.add(p, node);
    }
    return node;
  };
  stayingPins.forEach((p) => Object.assign(nodeAt(p), { held: true, marked: true }));
  movedPins.forEach((p) => Object.assign(nodeAt(p), { moves: true, marked: true }));
  marks.forEach((p) => (nodeAt(p).marked = true));
  sheet.powerSymbols.forEach((p) => chosen.power.has(p.id) && (nodeAt(p).moves = true));

  const dragged: Array<{ n: Node; w: SchematicWireSegment }> = [];
  const pieces = cutAtAttachments(sheet.wires, [...stayingPins, ...movedPins, ...marks]);
  const parent = new Map<Node, Node>();
  const netOf = (n: Node): Node => {
    let root = n;
    while (parent.has(root)) root = parent.get(root)!;
    return root;
  };
  pieces.forEach(({ w, of }) => {
    const ends = [nodeAt(start(w)), nodeAt(end(w))];
    ends.forEach((n) => {
      n.wires.push(w);
      if (chosen.wire.has(of)) dragged.push({ n, w });
    });
    const [a, b] = ends.map(netOf);
    if (a !== b) parent.set(a, b);
  });
  sheet.junctions.forEach((j) => {
    const n = nodeAt(j);
    if (chosen.junction.has(j.id) && !n.held) n.moves = true;
  });
  const level = (w: SchematicWireSegment) => Math.abs(w.y1 - w.y2) <= TOUCH;
  const upright = (w: SchematicWireSegment) => Math.abs(w.x1 - w.x2) <= TOUCH;
  // One wire across the end of a moved wire stretches with it. Where a line goes on, it stays, and the
  // moved wire gets a piece that leads back to it.
  const inHand = new Set(dragged.map((d) => d.w));
  const goesOn = dragged.filter(({ n, w }) => {
    const others = n.wires.filter((o) => !inHand.has(o));
    return !n.moves && (others.length > 1 || (others.length === 1 && ((level(w) && level(others[0])) || (upright(w) && upright(others[0])))));
  });
  goesOn.forEach(({ n }) => (n.held = true));
  dragged.forEach(({ n }) => (n.moves = true));
  // Where something stays behind, wires that were not chosen stay with it
  const follows = (n: Node) => n.moves && !n.held;
  const target = (n: Node) => t.point(n.p);

  // ----- 2. What moves as it is, what stays, and what has to be drawn anew -----
  const finder = new WirePathFinder(grid);
  const wires: SchematicWireSegment[] = [];
  const lay = (id: string | undefined, path: Point2D[], net: number) =>
    path.slice(1).forEach((q, i) => {
      if (near(path[i], q)) return;
      wires.push({ ...wire(path[i], q), ...(i === 0 && id && { id }) });
      finder.addWire(path[i], q, net);
    });
  interface Link {
    id?: string;
    a: Point2D;
    b: Point2D;
    net: number;
    horizontal: boolean;
  }
  const links: Link[] = [];
  const done = new Set<SchematicWireSegment>();

  pieces.forEach(({ w, of }) => {
    if (!chosen.wire.has(of)) return;
    const [a, b] = [nodeAt(start(w)), nodeAt(end(w))];
    lay(w.id, [target(a), target(b)], netOf(a).id);
    done.add(w);
  });
  pieces.forEach(({ w }) => {
    const [first, second] = [nodeAt(start(w)), nodeAt(end(w))];
    if (done.has(w) || (!follows(first) && !follows(second))) return;
    done.add(w);
    const net = netOf(first).id;
    const [from, far] = follows(first) ? [first, second] : [second, first];
    const a = target(from);
    if (follows(far)) {
      const b = target(far);
      links.push({ id: w.id, a, b, net, horizontal: Math.abs(a.x - b.x) >= Math.abs(a.y - b.y) });
      return;
    }
    if (!level(w) && !upright(w)) {
      lay(w.id, [a, far.p], net);
      return;
    }
    // A plain corner at the far end slides, which keeps the shape of the connection
    const next = far.wires.length === 2 && !far.marked ? far.wires.find((o) => o !== w) : undefined;
    if (next && !done.has(next) && (level(w) ? upright(next) : level(next))) {
      done.add(next);
      const last = near(start(next), far.p) ? nodeAt(end(next)) : nodeAt(start(next));
      links.push({ id: w.id, a, b: follows(last) ? target(last) : last.p, net, horizontal: level(w) });
      return;
    }
    links.push({ id: w.id, a, b: far.p, net, horizontal: level(w) });
  });
  pieces.forEach(({ w }) => {
    if (done.has(w)) return;
    wires.push(w);
    finder.addWire(start(w), end(w), netOf(nodeAt(start(w))).id);
  });
  // A pin that stays where something moved away keeps its connection through a new wire
  nodes.forEach((n) => n.moves && n.held && links.push({ a: n.p, b: target(n), net: netOf(n).id, horizontal: true }));

  // ----- 3. Draw anew, past everything of other nets -----
  nodes.forEach((n) => {
    if (!n.marked) return;
    if (n.held || !n.moves) finder.addPoint(n.p, netOf(n).id);
    if (n.moves) finder.addPoint(target(n), netOf(n).id);
  });
  links.forEach((l) => [l.a, l.b].forEach((p) => finder.addPoint(p, l.net)));
  links.forEach((l) => lay(l.id, finder.find(l.a, l.b, l.net, l.horizontal), l.net));

  // ----- 4. Everything else -----
  const carried = (p: Point2D) => nodeIndex.at(p).some((n) => n.moves);
  const shift = <T extends { id: string; x: number; y: number }>(kind: SchematicItemKind, list: T[] | undefined, extra?: (i: T) => Partial<T>) =>
    (list ?? []).map((i) => {
      if (!chosen[kind].has(i.id) && !carried(i)) return i;
      const p = t.point(i);
      return { ...i, x: clean(p.x), y: clean(p.y), ...(chosen[kind].has(i.id) ? extra?.(i) : undefined) };
    });
  const next: SchematicSheet = {
    ...sheet,
    symbols: sheet.symbols.map((s) => {
      if (!chosen.symbol.has(s.id)) return s;
      const p = t.point(s);
      return { ...s, x: clean(p.x), y: clean(p.y), ...t.symbol(s) };
    }),
    wires,
    junctions: sheet.junctions.filter((j) => !carried(j) || follows(nodeAt(j))).map((j) => (carried(j) ? { ...j, x: clean(t.point(j).x), y: clean(t.point(j).y) } : j)),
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
  return tidyWires(next);
}

/** Moves items. Wires that hang on them follow. */
export function moveItems(sheet: SchematicSheet, items: SelectedItem[], dx: number, dy: number, grid = 1.27): SchematicSheet {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return sheet;
  // A single wire that is attached at its ends slides sideways instead of tearing its neighbours off
  if (items.length === 1 && items[0].kind === 'wire') {
    const w = sheet.wires.find((x) => x.id === items[0].id);
    const attached = w && [start(w), end(w)].some((p) => connectionPoints(sheet).some((q) => near(p, q)) || sheet.wires.some((o) => o !== w && onWire(p, o)));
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
  }, grid);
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
  }, grid);
}

/** Mirrors items top to bottom */
export function flipItems(sheet: SchematicSheet, items: SelectedItem[], grid = 1.27): SchematicSheet {
  const c = pivot(sheet, items, grid);
  if (!c) return sheet;
  return relocate(sheet, items, {
    point: (p) => ({ x: p.x, y: 2 * c.y - p.y }),
    symbol: (s) => ({ rotation: quarter(180 - s.rotation), mirrorX: !s.mirrorX }),
    angle: (a) => -a,
  }, grid);
}

/** Mirrors items left to right */
export function mirrorItems(sheet: SchematicSheet, items: SelectedItem[], grid = 1.27): SchematicSheet {
  const c = pivot(sheet, items, grid);
  if (!c) return sheet;
  return relocate(sheet, items, {
    point: (p) => ({ x: 2 * c.x - p.x, y: p.y }),
    symbol: (s) => ({ rotation: quarter(360 - s.rotation), mirrorX: !s.mirrorX }),
    angle: (a) => 180 - a,
  }, grid);
}

// ---------------------------------------------------------------------------
// Deleting, copying and placing
// ---------------------------------------------------------------------------

/**
 * Without its dot, a crossing is no connection: the pieces that continue each other become one wire
 * again. A branch that ends at the dot stays connected, and gets its dot back.
 */
function separateCrossings(wires: SchematicWireSegment[], dots: Point2D[]): SchematicWireSegment[] {
  let out = wires;
  dots.forEach((p) => {
    const ending = out.filter((w) => near(p, start(w)) || near(p, end(w)));
    const away = (w: SchematicWireSegment) => (near(p, start(w)) ? end(w) : start(w));
    const used = new Set<SchematicWireSegment>();
    ending.forEach((v) => {
      if (used.has(v)) return;
      const a = away(v);
      const w = ending.find((o) => o !== v && !used.has(o) && pointToSegmentDistance(p, a, away(o)) <= TOUCH / 2);
      if (!w) return;
      used.add(v).add(w);
      out = [...out.filter((o) => o !== v && o !== w), { ...wire(a, away(w)), id: v.id }];
    });
  });
  return out;
}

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
    wires: separateCrossings(keep('wire', sheet.wires), sheet.junctions.filter((j) => chosen.junction.has(j.id))),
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
  return tidyWires(next);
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
  return { sheet: tidyWires(next), items };
}

/** True when a pasted copy at this offset would connect to what is on the sheet already */
export function pasteTouches(sheet: SchematicSheet, clip: SheetClip, offset: Point2D): boolean {
  const { sheet: alone } = pasteItems({ ...sheet, symbols: [], wires: [], junctions: [], labels: [], powerSymbols: [], noConnects: [], buses: [], busEntries: [], texts: [], hierarchicalSheets: [] }, clip, offset, []);
  const places = (s: SchematicSheet) => [...connectionPoints(s), ...markers(s), ...s.wires.flatMap((w) => [start(w), end(w)])];
  return places(alone).some((p) => isConnectionPoint(sheet, p)) || places(sheet).some((p) => isConnectionPoint(alone, p));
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
