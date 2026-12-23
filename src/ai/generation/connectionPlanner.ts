/**
 * FLOZ ECA - Connection Planner
 * Generates orthogonal wire routing, net labels, and junctions between authoritative pin tip coordinates.
 */

import { Point2D, SchematicSymbolInstance, SchematicWireSegment, SchematicNetLabel, SchematicJunction } from '../../core/types';
import { SchematicHelper } from '../../schematic/helper';
import { pointToSegmentDistance } from '../../core/geometry/shapes';
import { PinResolver } from './pinResolver';
import { PlannedConnection } from './types';

export class ConnectionPlanner {
  /**
   * Routes orthogonal (Manhattan) wire segments between two endpoints
   */
  public static routeOrthogonalWire(p1: Point2D, p2: Point2D): SchematicWireSegment[] {
    const wires: SchematicWireSegment[] = [];

    // Direct horizontal or vertical wire
    if (Math.abs(p1.x - p2.x) < 0.1 || Math.abs(p1.y - p2.y) < 0.1) {
      wires.push({
        id: `w_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
      });
      return wires;
    }

    // Two-segment Manhattan routing (X first, then Y)
    const midX = p1.x + (p2.x - p1.x) / 2;

    wires.push({
      id: `w_${Date.now()}_h1_${Math.random().toString(36).substr(2, 4)}`,
      x1: p1.x,
      y1: p1.y,
      x2: midX,
      y2: p1.y,
    });

    wires.push({
      id: `w_${Date.now()}_v_${Math.random().toString(36).substr(2, 4)}`,
      x1: midX,
      y1: p1.y,
      x2: midX,
      y2: p2.y,
    });

    wires.push({
      id: `w_${Date.now()}_h2_${Math.random().toString(36).substr(2, 4)}`,
      x1: midX,
      y1: p2.y,
      x2: p2.x,
      y2: p2.y,
    });

    return wires;
  }

  /**
   * Plans all wires, net labels, and junctions for the circuit connections. A wire is only drawn
   * where it touches nothing of another net; otherwise both pins get a net label instead.
   */
  public static planConnections(
    connections: PlannedConnection[],
    symbolMap: Map<string, SchematicSymbolInstance>
  ): { wires: SchematicWireSegment[]; labels: SchematicNetLabel[]; junctions: SchematicJunction[] } {
    const wires: SchematicWireSegment[] = [];
    const labels: SchematicNetLabel[] = [];
    const junctions: SchematicJunction[] = [];

    // Pins that belong together, whether joined directly or through other pins or a shared name
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      const p = parent.get(k) ?? k;
      if (p === k) return k;
      const root = find(p);
      parent.set(k, root);
      return root;
    };
    const join = (a: string, b: string) => parent.set(find(a), find(b));
    const key = (p: Point2D) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;

    const planned = connections.flatMap((conn) => {
      const fromSym = symbolMap.get(conn.from.componentId);
      const toSym = symbolMap.get(conn.to.componentId);
      const fromPin = fromSym && PinResolver.resolvePin(fromSym as any, conn.from.pinNumberOrName);
      const toPin = toSym && PinResolver.resolvePin(toSym as any, conn.to.pinNumberOrName);
      if (!fromPin || !toPin) return [];
      const p1 = SchematicHelper.getSymbolPinWorldPosition(fromSym, fromPin);
      const p2 = SchematicHelper.getSymbolPinWorldPosition(toSym, toPin);
      join(key(p1), key(p2));
      if (conn.netName?.trim()) join(key(p1), `net:${conn.netName.trim()}`);
      return [{ conn, p1, p2 }];
    });

    const pins: Point2D[] = [...symbolMap.values()].flatMap((sym) => sym.pins.map((pin) => SchematicHelper.getSymbolPinWorldPosition(sym, pin)));
    const laid: Array<{ wire: SchematicWireSegment; net: string }> = [];
    const usedNames = new Set(planned.map((p) => p.conn.netName?.trim()).filter(Boolean));
    const nameOf = new Map<string, string>();
    planned.forEach(({ conn, p1 }) => {
      if (conn.netName?.trim() && !nameOf.has(find(key(p1)))) nameOf.set(find(key(p1)), conn.netName.trim());
    });
    const netName = (net: string): string => {
      let name = nameOf.get(net);
      for (let n = 1; !name; n++) if (!usedNames.has(`N${n}`)) name = `N${n}`;
      usedNames.add(name);
      nameOf.set(net, name);
      return name;
    };
    const labelAt = (p: Point2D, text: string, isPower?: boolean) => {
      if (labels.some((l) => l.text === text && Math.hypot(l.x - p.x, l.y - p.y) < 0.1)) return;
      labels.push({ id: `lbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text, x: p.x, y: p.y, type: isPower ? 'global' : 'local', orientation: 0 });
    };

    planned.forEach(({ conn, p1, p2 }) => {
      const net = find(key(p1));
      const isFree = (route: SchematicWireSegment[]) =>
        route.every((w) => {
          const a = { x: w.x1, y: w.y1 };
          const b = { x: w.x2, y: w.y2 };
          return (
            pins.every((p) => find(key(p)) === net || pointToSegmentDistance(p, a, b) > 0.5) &&
            laid.every(({ wire: o, net: other }) => {
              if (other === net) return true;
              const c = { x: o.x1, y: o.y1 };
              const d = { x: o.x2, y: o.y2 };
              // Wires may cross, but an end on another wire or a shared stretch joins the nets
              return [c, d].every((p) => pointToSegmentDistance(p, a, b) > 0.5) && [a, b].every((p) => pointToSegmentDistance(p, c, d) > 0.5);
            })
          );
        });
      const route = this.candidateRoutes(p1, p2).find(isFree);
      if (route) {
        route.forEach((wire) => laid.push({ wire, net }));
        wires.push(...route);
        if (conn.netName?.trim()) labelAt(p1, conn.netName.trim(), conn.isPower);
      } else {
        labelAt(p1, netName(net), conn.isPower);
        labelAt(p2, netName(net), conn.isPower);
      }
    });

    return { wires, labels, junctions };
  }

  /** Orthogonal routes between two points, simplest first */
  private static candidateRoutes(p1: Point2D, p2: Point2D): SchematicWireSegment[][] {
    const routes = [this.routeOrthogonalWire(p1, p2)];
    if (routes[0].length === 1) return routes;
    const line = (points: Point2D[]) =>
      points.slice(1).flatMap((b, i) => (Math.hypot(b.x - points[i].x, b.y - points[i].y) < 0.1 ? [] : this.routeOrthogonalWire(points[i], b)));
    routes.push(line([p1, { x: p2.x, y: p1.y }, p2]), line([p1, { x: p1.x, y: p2.y }, p2]));
    for (const part of [0.25, 0.75, 0.1, 0.9]) {
      const x = Math.round(p1.x + (p2.x - p1.x) * part);
      routes.push(line([p1, { x, y: p1.y }, { x, y: p2.y }, p2]));
    }
    return routes;
  }
}
