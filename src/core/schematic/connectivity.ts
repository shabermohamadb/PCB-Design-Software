/**
 * FLOZ ECA - Schematic net connectivity solver
 *
 * Works out which pins are electrically joined, from geometry alone:
 *  - wires join where their ends meet, where an end lands on another wire, and at junctions
 *    (the rules and the tolerance are in wiring.ts);
 *  - wires that merely cross are not joined;
 *  - pins, labels, power symbols and sheet pins join whatever they touch;
 *  - equal label names join within a sheet, global labels and power symbols across all sheets, and
 *    hierarchical labels join the matching pin on the parent sheet's block.
 */

import { HierarchicalSheet, NetGraph, NetPinRef, PinElectricalType, Point2D, SchematicData, SchematicSheet } from '@core/types';
import { SchematicHelper } from './helper';
import { SpatialGrid, pointToSegmentDistance, segmentShape, shapeBounds } from '../geometry/shapes';
import { TOUCH } from './wiring';
import { DisjointSet } from '../pcb/copperConnectivity';
import { libraryRegistry } from '@services/libraries/libraryRegistry';

export interface ConnectivityAnalysisResult {
  netGraph: NetGraph;
  danglingWires: Array<{ wireId: string; point: Point2D }>;
  /** Groups of joined wires that reach no pin at all, by one wire of each */
  floatingWires: Array<{ wireId: string; wireIds: string[]; point: Point2D }>;
  /** Pins with nothing on them, not even a loose wire or a no-connect flag */
  openPins: Point2D[];
  unconnectedPins: Array<{ symbolId: string; symbolRef: string; pinNumber: string; pinName: string; point: Point2D }>;
  orphanJunctions: Array<{ junctionId: string; point: Point2D }>;
  /** No-connect flags placed on pins that are in fact wired to something */
  connectedNoConnects: Array<{ symbolId: string; symbolRef: string; pinNumber: string; point: Point2D }>;
  /** Net of every wire, for highlighting */
  wireNets: Record<string, string>;
}

export interface ResolvedPin extends NetPinRef {
  sheetId: string;
  electricalType: PinElectricalType;
  point: Point2D;
  netName: string;
}

export interface ProjectConnectivity {
  netGraph: NetGraph;
  /** Results per sheet. Their net graphs list only the pins on that sheet. */
  sheets: Map<string, ConnectivityAnalysisResult>;
  pins: ResolvedPin[];
  /** Nets that carry two or more different power names, which joins separate supplies */
  powerConflicts: Array<{ netName: string; names: string[]; sheetId: string; point: Point2D; objectId: string }>;
}

const POWER_NAME =
  /^(?:[ADP]?GND[A-Z0-9_]*|GND[A-Z0-9_]*|EARTH|0V|VSS[A-Z0-9_]*|VCC[A-Z0-9_]*|VDD[A-Z0-9_]*|VEE[A-Z0-9_]*|VBUS|VBAT|[+-]?\d+(?:\.\d+)?V\d*(?:_[A-Z0-9]+)?|[+-]?\d+V\d+[A-Z]*)$/i;

/** True for conventional supply rail names such as GND, +3.3V, 3V3, VDDA or VBUS */
export function isPowerNetName(name: string): boolean {
  return POWER_NAME.test(name.trim());
}

export function netIdFor(name: string): string {
  return `net_${name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
}

/** Name a power symbol gives to its net, or null for ordinary parts and power flags */
export function powerPortName(sym: { reference: string; value: string; symbolDefId: string }): string | null {
  if (!sym.reference.startsWith('#') || /PWR_?FLAG/i.test(sym.value) || sym.reference.startsWith('#FLG')) return null;
  const def = libraryRegistry.getSymbolById(sym.symbolDefId);
  return (sym.value || def?.powerNetName || '').trim() || null;
}

/** Position of a sheet pin on the edge of its block */
export function sheetPinPosition(block: HierarchicalSheet, pin: HierarchicalSheet['pins'][number]): Point2D {
  switch (pin.side) {
    case 'left':
      return { x: block.x, y: block.y + pin.offset };
    case 'right':
      return { x: block.x + block.width, y: block.y + pin.offset };
    case 'top':
      return { x: block.x + pin.offset, y: block.y };
    default:
      return { x: block.x + pin.offset, y: block.y + block.height };
  }
}

export function childSheetOf(block: HierarchicalSheet, sheets: SchematicSheet[]): SchematicSheet | undefined {
  return (
    sheets.find((s) => s.id === block.filename || s.id === block.id) ||
    sheets.find((s) => s.title === block.name || s.title === block.filename)
  );
}

const naturalCompare = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

type NameKind = 'power' | 'global' | 'hierarchical' | 'local';
const NAME_RANK: Record<NameKind, number> = { power: 0, global: 1, hierarchical: 2, local: 3 };

interface NetName {
  text: string;
  kind: NameKind;
  sheet: number;
  point: Point2D;
  objectId: string;
}

export class NetConnectivitySolver {
  /** Rounded position key, for quick visual checks of coincident points */
  public static ptKey(x: number, y: number, tolerance = 0.15): string {
    const rx = Math.round(x / tolerance) * tolerance;
    const ry = Math.round(y / tolerance) * tolerance;
    return `${rx.toFixed(2)},${ry.toFixed(2)}`;
  }

  /** Solves one sheet on its own */
  public static solveSheet(sheet: SchematicSheet): ConnectivityAnalysisResult {
    return this.solveProject({ sheets: [sheet], activeSheetId: sheet.id }).sheets.get(sheet.id)!;
  }

  /** Solves the whole schematic, joining nets across sheets */
  public static solveProject(schematic: SchematicData): ProjectConnectivity {
    // ----- 1. Every connectable thing becomes a node -----
    const pins: Array<ResolvedPin & { node: number; sheetIndex: number }> = [];
    const names: Array<NetName & { node: number }> = [];
    const wireNode: Array<Map<string, number>> = [];
    const links: Array<[number, number]> = [];
    let nodes = 0;

    const perSheet = schematic.sheets.map((sheet, sheetIndex) => {
      const wires = (sheet.wires || []).map((w) => ({ wire: w, node: nodes++, ends: [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }] }));
      wireNode.push(new Map(wires.map((w) => [w.wire.id, w.node])));
      const wireGrid = new SpatialGrid<(typeof wires)[number]>(20);
      wires.forEach((w) => wireGrid.insert(w, shapeBounds(segmentShape(w.wire.x1, w.wire.y1, w.wire.x2, w.wire.y2, 0))));
      const wiresAt = (p: Point2D) =>
        wireGrid
          .query({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, TOUCH)
          .filter((w) => pointToSegmentDistance(p, w.ends[0], w.ends[1]) <= TOUCH);

      // Things with a single connection point
      const points: Array<{ p: Point2D; node: number }> = [];
      const pointGrid = new SpatialGrid<{ p: Point2D; node: number }>(5);
      const addPoint = (p: Point2D): number => {
        const node = nodes++;
        wiresAt(p).forEach((w) => links.push([node, w.node]));
        const box = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
        pointGrid.query(box, TOUCH).forEach((o) => {
          if (Math.hypot(o.p.x - p.x, o.p.y - p.y) <= TOUCH) links.push([node, o.node]);
        });
        const entry = { p, node };
        pointGrid.insert(entry, box);
        points.push(entry);
        return node;
      };

      // Wire ends that touch another wire anywhere along it
      wires.forEach((w) => w.ends.forEach((p) => wiresAt(p).forEach((o) => o !== w && links.push([w.node, o.node]))));

      (sheet.junctions || []).forEach((j) => addPoint({ x: j.x, y: j.y }));

      (sheet.symbols || []).forEach((sym) => {
        const portName = powerPortName(sym);
        sym.pins.forEach((pin) => {
          const point = SchematicHelper.getSymbolPinWorldPosition(sym, pin);
          const node = addPoint(point);
          pins.push({
            symbolId: sym.id,
            symbolRef: sym.reference,
            pinNumber: pin.number,
            pinName: pin.name,
            sheetId: sheet.id,
            sheetIndex,
            electricalType: pin.electricalType,
            point,
            node,
            netName: '',
          });
          if (portName) {
            names.push({ text: portName, kind: 'power', sheet: sheetIndex, point, objectId: sym.id, node });
          }
        });
      });

      (sheet.labels || []).forEach((l) => {
        const text = (l.text || '').trim();
        if (!text) return;
        names.push({ text, kind: l.type || 'local', sheet: sheetIndex, point: { x: l.x, y: l.y }, objectId: l.id, node: addPoint({ x: l.x, y: l.y }) });
      });
      (sheet.powerSymbols || []).forEach((p) => {
        const text = (p.netName || '').trim();
        if (!text) return;
        names.push({ text, kind: 'power', sheet: sheetIndex, point: { x: p.x, y: p.y }, objectId: p.id, node: addPoint({ x: p.x, y: p.y }) });
      });

      return { sheet, wires, wiresAt, points, addPoint };
    });

    // Sheet pins join the hierarchical label of the same name inside the child sheet
    perSheet.forEach(({ sheet, addPoint }) => {
      (sheet.hierarchicalSheets || []).forEach((block) => {
        const child = childSheetOf(block, schematic.sheets);
        const childIndex = child ? schematic.sheets.indexOf(child) : -1;
        (block.pins || []).forEach((pin) => {
          const node = addPoint(sheetPinPosition(block, pin));
          names.forEach((n) => {
            if (n.sheet === childIndex && n.kind === 'hierarchical' && n.text === pin.name) links.push([node, n.node]);
          });
        });
      });
    });

    // ----- 2. Join -----
    const set = new DisjointSet(nodes);
    links.forEach(([a, b]) => set.union(a, b));
    const byText = new Map<string, number>();
    const joinByName = (key: string, node: number) => {
      const other = byText.get(key);
      if (other === undefined) byText.set(key, node);
      else set.union(node, other);
    };
    const multiSheet = schematic.sheets.length > 1;
    names.forEach((n) => {
      joinByName(`${n.sheet}\u0000${n.text}`, n.node);
      if (multiSheet && (n.kind === 'power' || n.kind === 'global')) joinByName(`*\u0000${n.text}`, n.node);
    });

    // ----- 3. Name the groups -----
    interface Group {
      pins: typeof pins;
      names: typeof names;
    }
    const groups = new Map<number, Group>();
    const groupOf = (node: number): Group => {
      const root = set.find(node);
      let g = groups.get(root);
      if (!g) {
        g = { pins: [], names: [] };
        groups.set(root, g);
      }
      return g;
    };
    pins.forEach((p) => groupOf(p.node).pins.push(p));
    names.forEach((n) => groupOf(n.node).names.push(n));

    const netGraph: NetGraph = { nets: {} };
    const nameByRoot = new Map<number, string>();
    const powerConflicts: ProjectConnectivity['powerConflicts'] = [];
    const taken = new Set<string>();

    const pickName = (g: Group): NetName | null => {
      let best: NetName | null = null;
      const rank = (n: NetName) => (n.kind === 'power' || isPowerNetName(n.text) ? 0 : NAME_RANK[n.kind]);
      g.names.forEach((n) => {
        if (!best || rank(n) < rank(best)) best = n;
      });
      return best;
    };

    // Project-wide names claim theirs first, so a local net on another sheet cannot take them
    const ordered = [...groups.entries()]
      .map(([root, g]) => ({ root, g, chosen: pickName(g) }))
      .sort((a, b) => Number(isLocal(a.chosen)) - Number(isLocal(b.chosen)));

    ordered.forEach(({ root, g, chosen }) => {
      const realPins = g.pins;
      let name: string;
      if (chosen) {
        name = chosen.text;
        if (taken.has(name)) name = `/${schematic.sheets[chosen.sheet].title}/${chosen.text}`;
      } else {
        const first = [...realPins].sort((a, b) => naturalCompare(a.symbolRef, b.symbolRef) || naturalCompare(a.pinNumber, b.pinNumber))[0];
        name = `Net-(${first.symbolRef}-Pad${first.pinNumber})`;
      }
      const base = name;
      for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
      taken.add(name);
      nameByRoot.set(root, name);

      const isPower = g.names.some((n) => n.kind === 'power') || isPowerNetName(name);
      const seen = new Set<string>();
      const refs: NetPinRef[] = [];
      realPins.forEach((p) => {
        p.netName = name;
        const key = `${p.symbolRef}:${p.pinNumber}`;
        if (seen.has(key)) return;
        seen.add(key);
        refs.push({ symbolId: p.symbolId, symbolRef: p.symbolRef, pinNumber: p.pinNumber, pinName: p.pinName });
      });
      netGraph.nets[name] = { id: netIdFor(name), name, isPower, pins: refs, pads: [], netClass: isPower ? 'Power' : 'Default' };

      const supplies = new Map<string, NetName>();
      g.names.forEach((n) => {
        if ((n.kind === 'power' || isPowerNetName(n.text)) && !supplies.has(n.text)) supplies.set(n.text, n);
      });
      if (supplies.size > 1) {
        const at = [...supplies.values()][1];
        powerConflicts.push({ netName: name, names: [...supplies.keys()], sheetId: schematic.sheets[at.sheet].id, point: at.point, objectId: at.objectId });
      }
    });

    // ----- 4. Per-sheet findings -----
    const sheets = new Map<string, ConnectivityAnalysisResult>();
    perSheet.forEach(({ sheet, wires, wiresAt, points }, sheetIndex) => {
      const ownPins = pins.filter((p) => p.sheetIndex === sheetIndex);
      const near = new SpatialGrid<{ p: Point2D; node: number }>(5);
      points.forEach((e) => near.insert(e, { minX: e.p.x, minY: e.p.y, maxX: e.p.x, maxY: e.p.y }));
      const pointsAt = (p: Point2D) =>
        near.query({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, TOUCH).filter((e) => Math.hypot(e.p.x - p.x, e.p.y - p.y) <= TOUCH);

      const flagged = (p: Point2D) => (sheet.noConnects || []).some((n) => Math.hypot(n.x - p.x, n.y - p.y) <= TOUCH * 2);
      const unconnectedPins: ConnectivityAnalysisResult['unconnectedPins'] = [];
      const connectedNoConnects: ConnectivityAnalysisResult['connectedNoConnects'] = [];
      ownPins.forEach((pin) => {
        const g = groupOf(pin.node);
        const others = g.pins.some((p) => p.node !== pin.node);
        const named = g.names.some((n) => n.node !== pin.node);
        const connected = others || named;
        const noConnect = pin.electricalType === 'not_connected' || flagged(pin.point);
        const info = { symbolId: pin.symbolId, symbolRef: pin.symbolRef, pinNumber: pin.pinNumber, point: pin.point };
        if (connected && flagged(pin.point)) connectedNoConnects.push(info);
        if (!connected && !noConnect) unconnectedPins.push({ ...info, pinName: pin.pinName });
      });

      const onBus = (p: Point2D) =>
        (sheet.busEntries || []).some((e) => Math.hypot(e.x - p.x, e.y - p.y) <= 3) ||
        (sheet.buses || []).some((b) => pointToSegmentDistance(p, { x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }) <= TOUCH);
      const danglingWires: ConnectivityAnalysisResult['danglingWires'] = [];
      wires.forEach((w) =>
        w.ends.forEach((p) => {
          const attached = wiresAt(p).some((o) => o !== w) || pointsAt(p).length > 0 || onBus(p);
          if (!attached) danglingWires.push({ wireId: w.wire.id, point: p });
        })
      );

      const openPins = ownPins
        .filter((p) => p.electricalType !== 'not_connected' && !flagged(p.point) && pointsAt(p.point).length <= 1 && wiresAt(p.point).length === 0)
        .map((p) => p.point);

      const loose = new Map<number, ConnectivityAnalysisResult['floatingWires'][number]>();
      wires.forEach((w) => {
        if (groupOf(w.node).pins.length > 0 || w.ends.some(onBus)) return;
        const root = set.find(w.node);
        const group = loose.get(root);
        if (group) group.wireIds.push(w.wire.id);
        else loose.set(root, { wireId: w.wire.id, wireIds: [w.wire.id], point: { x: (w.ends[0].x + w.ends[1].x) / 2, y: (w.ends[0].y + w.ends[1].y) / 2 } });
      });

      const orphanJunctions: ConnectivityAnalysisResult['orphanJunctions'] = [];
      (sheet.junctions || []).forEach((j) => {
        const p = { x: j.x, y: j.y };
        let arms = pointsAt(p).length - 1;
        wiresAt(p).forEach((w) => (arms += w.ends.some((e) => Math.hypot(e.x - p.x, e.y - p.y) <= TOUCH) ? 1 : 2));
        if (arms < 2) orphanJunctions.push({ junctionId: j.id, point: p });
      });

      const wireNets: Record<string, string> = {};
      wireNode[sheetIndex].forEach((node, id) => {
        wireNets[id] = nameByRoot.get(set.find(node)) || '';
      });

      // The sheet's own part of the netlist
      const local: NetGraph = { nets: {} };
      const ids = new Set((sheet.symbols || []).map((s) => s.id));
      const present = new Set([...ownPins.map((p) => p.netName), ...names.filter((n) => n.sheet === sheetIndex).map((n) => nameByRoot.get(set.find(n.node))!)]);
      present.forEach((name) => {
        const net = netGraph.nets[name];
        if (net) local.nets[name] = multiSheet ? { ...net, pins: net.pins.filter((p) => ids.has(p.symbolId)) } : net;
      });

      sheets.set(sheet.id, { netGraph: local, danglingWires, floatingWires: [...loose.values()], openPins, unconnectedPins, orphanJunctions, connectedNoConnects, wireNets });
    });

    return {
      netGraph,
      sheets,
      pins: pins.map(({ node: _node, sheetIndex: _sheet, ...pin }) => pin),
      powerConflicts,
    };
  }
}

function isLocal(name: NetName | null): boolean {
  return !name || name.kind === 'local' || name.kind === 'hierarchical';
}
