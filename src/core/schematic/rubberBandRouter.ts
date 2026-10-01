/**
 * FloZ EDA - Topological Orthogonal Wire Rubber-Banding Router
 * Implements Manhattan routing with collision-aware elbow shifts during component symbol & wire dragging.
 */

import { Point2D, SchematicSymbolInstance, SchematicWireSegment, SchematicJunction } from '@core/types';
import { SchematicHelper } from './helper';

export interface WireNode {
  id: string;
  x: number;
  y: number;
  isPin: boolean;
  pinSymbolId?: string;
  pinNumber?: string;
  connectedWireIds: string[];
}

export interface WireGraphVertex {
  id: string;
  x: number;
  y: number;
  ends: Array<{
    wireId: string;
    end: 'start' | 'end';
  }>;
  pinConnection?: { symbolId: string; pinNumber: string };
  isJunction?: boolean;
  junctionId?: string;
}

export class RubberBandRouter {
  /**
   * Builds a planar vertex graph by clustering wire segment endpoints.
   */
  public static buildVertexGraph(
    wires: SchematicWireSegment[],
    junctions: SchematicJunction[] = [],
    tolerance = 0.3
  ): WireGraphVertex[] {
    const vertices: WireGraphVertex[] = [];

    const findOrCreateVertex = (x: number, y: number): WireGraphVertex => {
      let v = vertices.find((vert) => Math.hypot(vert.x - x, vert.y - y) <= tolerance);
      if (!v) {
        v = {
          id: `v_${vertices.length}_${Math.round(x * 100)}_${Math.round(y * 100)}`,
          x,
          y,
          ends: [],
        };
        vertices.push(v);
      }
      return v;
    };

    wires.forEach((w) => {
      const v1 = findOrCreateVertex(w.x1, w.y1);
      v1.ends.push({ wireId: w.id, end: 'start' });
      if (w.startConnection && !v1.pinConnection) {
        v1.pinConnection = w.startConnection;
      }

      const v2 = findOrCreateVertex(w.x2, w.y2);
      v2.ends.push({ wireId: w.id, end: 'end' });
      if (w.endConnection && !v2.pinConnection) {
        v2.pinConnection = w.endConnection;
      }
    });

    junctions.forEach((j) => {
      const v = vertices.find((vert) => Math.hypot(vert.x - j.x, vert.y - j.y) <= tolerance);
      if (v) {
        v.isJunction = true;
        v.junctionId = j.id;
      }
    });

    return vertices;
  }

  /**
   * Topological wire stretch solver for one or multiple moved symbols.
   * Preserves Manhattan orthogonal geometry (H and V segments) across multi-segment chains.
   */
  public static stretchWiresOnMultipleSymbolsMove(
    movedSymbols: Array<{ symbol: SchematicSymbolInstance; delta: Point2D }>,
    wires: SchematicWireSegment[],
    junctions: SchematicJunction[] = [],
    tolerance = 0.5,
    options?: {
      splitSingleSegments?: boolean;
      allSymbols?: SchematicSymbolInstance[];
    }
  ): { wires: SchematicWireSegment[]; junctions: SchematicJunction[] } {
    if (movedSymbols.length === 0 || wires.length === 0) {
      return { wires, junctions };
    }

    // Build the vertex graph
    const vertices = this.buildVertexGraph(wires, junctions, tolerance);

    // Map of moved pin vertices to their new world coordinate
    const movedPinPositions = new Map<WireGraphVertex, Point2D>();
    // Map of moved pin vertices to their delta
    const movedPinDeltas = new Map<WireGraphVertex, Point2D>();

    movedSymbols.forEach(({ symbol, delta }) => {
      const newSym: SchematicSymbolInstance = {
        ...symbol,
        x: symbol.x + delta.x,
        y: symbol.y + delta.y,
      };

      symbol.pins.forEach((pin) => {
        const oldPos = SchematicHelper.getSymbolPinWorldPosition(symbol, pin);
        const newPos = SchematicHelper.getSymbolPinWorldPosition(newSym, pin);

        // Find vertices matching this pin
        vertices.forEach((v) => {
          const matchesRef =
            v.pinConnection?.symbolId === symbol.id && v.pinConnection?.pinNumber === pin.number;
          const matchesPos = Math.hypot(v.x - oldPos.x, v.y - oldPos.y) <= tolerance;

          if (matchesRef || matchesPos) {
            v.pinConnection = { symbolId: symbol.id, pinNumber: pin.number };
            movedPinPositions.set(v, newPos);
            movedPinDeltas.set(v, { x: newPos.x - oldPos.x, y: newPos.y - oldPos.y });
          }
        });
      });
    });

    if (movedPinPositions.size === 0) {
      return { wires, junctions };
    }

    // Prepare updated wire clone map
    const updatedWiresMap = new Map<string, SchematicWireSegment>();
    wires.forEach((w) => {
      updatedWiresMap.set(w.id, { ...w });
    });

    // Track which wires have already been updated
    const processedWireIds = new Set<string>();

    // Process each moving pin vertex
    for (const [vPin, targetPos] of movedPinPositions.entries()) {
      const pinDelta = movedPinDeltas.get(vPin) || { x: 0, y: 0 };

      for (const endRef of vPin.ends) {
        if (processedWireIds.has(endRef.wireId)) continue;

        const w1 = wires.find((w) => w.id === endRef.wireId);
        if (!w1) continue;

        // Find other vertex of w1
        const otherPt = endRef.end === 'start' ? { x: w1.x2, y: w1.y2 } : { x: w1.x1, y: w1.y1 };
        const v1 = vertices.find((vert) => Math.hypot(vert.x - otherPt.x, vert.y - otherPt.y) <= tolerance);
        if (!v1) continue;

        // Case 1: Both ends of w1 are moving
        if (movedPinPositions.has(v1)) {
          const targetV1 = movedPinPositions.get(v1)!;
          const curr = updatedWiresMap.get(w1.id)!;
          if (endRef.end === 'start') {
            curr.x1 = targetPos.x;
            curr.y1 = targetPos.y;
            curr.x2 = targetV1.x;
            curr.y2 = targetV1.y;
          } else {
            curr.x2 = targetPos.x;
            curr.y2 = targetPos.y;
            curr.x1 = targetV1.x;
            curr.y1 = targetV1.y;
          }
          processedWireIds.add(w1.id);
          continue;
        }

        // Case 2: v1 is an intermediate corner (degree 2 in wire graph, not a junction and not a pin)
        if (v1.ends.length === 2 && !v1.isJunction && !v1.pinConnection) {
          const otherEndRef = v1.ends.find((e) => e.wireId !== w1.id);
          const w2 = otherEndRef ? wires.find((w) => w.id === otherEndRef.wireId) : undefined;

          if (w2) {
            // Find v2 (the far end of w2)
            const v2Pt = otherEndRef!.end === 'start' ? { x: w2.x2, y: w2.y2 } : { x: w2.x1, y: w2.y1 };
            const v2 = vertices.find((vert) => Math.hypot(vert.x - v2Pt.x, vert.y - v2Pt.y) <= tolerance);

            if (v2) {
              const targetV2 = movedPinPositions.get(v2) || { x: v2.x, y: v2.y };

              // Determine initial orientation of w1
              const w1dx = Math.abs(v1.x - vPin.x);
              const w1dy = Math.abs(v1.y - vPin.y);
              const w1WasHorizontal = w1dy < 0.1 || w1dx >= w1dy;

              let newCornerX: number;
              let newCornerY: number;

              if (w1WasHorizontal) {
                // w1 stays horizontal at targetPos.y; w2 stays vertical at targetV2.x
                newCornerY = targetPos.y;
                newCornerX = targetV2.x;
              } else {
                // w1 stays vertical at targetPos.x; w2 stays horizontal at targetV2.y
                newCornerX = targetPos.x;
                newCornerY = targetV2.y;
              }

              // Update w1
              const curr1 = updatedWiresMap.get(w1.id)!;
              if (endRef.end === 'start') {
                curr1.x1 = targetPos.x;
                curr1.y1 = targetPos.y;
                curr1.x2 = newCornerX;
                curr1.y2 = newCornerY;
              } else {
                curr1.x2 = targetPos.x;
                curr1.y2 = targetPos.y;
                curr1.x1 = newCornerX;
                curr1.y1 = newCornerY;
              }
              processedWireIds.add(w1.id);

              // Update w2
              const curr2 = updatedWiresMap.get(w2.id)!;
              if (otherEndRef!.end === 'start') {
                curr2.x1 = newCornerX;
                curr2.y1 = newCornerY;
                curr2.x2 = targetV2.x;
                curr2.y2 = targetV2.y;
              } else {
                curr2.x2 = newCornerX;
                curr2.y2 = newCornerY;
                curr2.x1 = targetV2.x;
                curr2.y1 = targetV2.y;
              }
              processedWireIds.add(w2.id);
              continue;
            }
          }
        }

        // Case 3: Single-segment wire between vPin and v1
        const curr = updatedWiresMap.get(w1.id)!;
        if (endRef.end === 'start') {
          curr.x1 = targetPos.x;
          curr.y1 = targetPos.y;
        } else {
          curr.x2 = targetPos.x;
          curr.y2 = targetPos.y;
        }
        processedWireIds.add(w1.id);
      }
    }

    // Handle junctions: if all branches of a junction move by the same delta, translate junction
    const updatedJunctions = junctions.map((j) => {
      const v = vertices.find((vert) => Math.hypot(vert.x - j.x, vert.y - j.y) <= tolerance);
      if (!v || v.ends.length === 0) return j;

      const allBranchesMoved = v.ends.every((endRef) => {
        const wire = wires.find((w) => w.id === endRef.wireId);
        if (!wire) return false;
        const otherPt = endRef.end === 'start' ? { x: wire.x2, y: wire.y2 } : { x: wire.x1, y: wire.y1 };
        const otherV = vertices.find((vert) => Math.hypot(vert.x - otherPt.x, vert.y - otherPt.y) <= tolerance);
        return otherV && movedPinPositions.has(otherV);
      });

      if (allBranchesMoved && movedSymbols.length > 0) {
        const commonDelta = movedSymbols[0].delta;
        return {
          ...j,
          x: j.x + commonDelta.x,
          y: j.y + commonDelta.y,
        };
      }
      return j;
    });

    return {
      wires: Array.from(updatedWiresMap.values()),
      junctions: updatedJunctions,
    };
  }

  /**
   * Calculates new wire coordinates when a symbol is translated from oldPos to newPos.
   * Maintains orthogonal (90°/45°) connections by stretching and inserting elbow points.
   */
  public static stretchWiresOnSymbolMove(
    symbol: SchematicSymbolInstance,
    delta: Point2D,
    wires: SchematicWireSegment[],
    tolerance = 0.5,
    options?: {
      splitSingleSegments?: boolean;
      junctions?: SchematicJunction[];
      allSymbols?: SchematicSymbolInstance[];
    }
  ): SchematicWireSegment[] {
    if (delta.x === 0 && delta.y === 0) return wires;

    const res = this.stretchWiresOnMultipleSymbolsMove(
      [{ symbol, delta }],
      wires,
      options?.junctions || [],
      tolerance,
      options
    );

    return res.wires;
  }

  /**
   * Merges collinear adjacent wire segments and removes degenerate segments.
   */
  public static cleanupCollinearWires(
    wires: SchematicWireSegment[],
    tolerance = 0.25
  ): SchematicWireSegment[] {
    let filtered = wires.filter((w) => {
      const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      return len > tolerance || (w.startConnection && w.endConnection);
    });

    let changed = true;
    while (changed) {
      changed = false;
      const vertices = this.buildVertexGraph(filtered, [], tolerance);
      for (const v of vertices) {
        if (v.ends.length === 2 && !v.isJunction && !v.pinConnection) {
          const w1 = filtered.find((w) => w.id === v.ends[0].wireId);
          const w2 = filtered.find((w) => w.id === v.ends[1].wireId);
          if (!w1 || !w2 || w1.id === w2.id) continue;
          if (w1.netName !== w2.netName) continue;

          const w1IsH = Math.abs(w1.y1 - w1.y2) < tolerance;
          const w1IsV = Math.abs(w1.x1 - w1.x2) < tolerance;
          const w2IsH = Math.abs(w2.y1 - w2.y2) < tolerance;
          const w2IsV = Math.abs(w2.x1 - w2.x2) < tolerance;

          if ((w1IsH && w2IsH) || (w1IsV && w2IsV)) {
            const w1Other =
              v.ends[0].end === 'start'
                ? { x: w1.x2, y: w1.y2, conn: w1.endConnection }
                : { x: w1.x1, y: w1.y1, conn: w1.startConnection };
            const w2Other =
              v.ends[1].end === 'start'
                ? { x: w2.x2, y: w2.y2, conn: w2.endConnection }
                : { x: w2.x1, y: w2.y1, conn: w2.startConnection };

            const mergedWire: SchematicWireSegment = {
              id: w1.id,
              x1: w1Other.x,
              y1: w1Other.y,
              x2: w2Other.x,
              y2: w2Other.y,
              startConnection: w1Other.conn,
              endConnection: w2Other.conn,
              netName: w1.netName,
            };

            filtered = filtered.filter((w) => w.id !== w1.id && w.id !== w2.id);
            filtered.push(mergedWire);
            changed = true;
            break;
          }
        }
      }
    }

    return filtered;
  }

  /**
   * Drags one or more connected wire segments within an electrical network while preserving
   * strict Manhattan orthogonality, anchoring component pins, and updating neighboring segments.
   */
  public static dragConnectedWireRoutes(
    draggedWireIds: string[],
    delta: Point2D,
    wires: SchematicWireSegment[],
    junctions: SchematicJunction[] = [],
    symbols: SchematicSymbolInstance[] = [],
    tolerance = 0.5
  ): { wires: SchematicWireSegment[]; junctions: SchematicJunction[] } {
    if (draggedWireIds.length === 0 || (delta.x === 0 && delta.y === 0)) {
      return { wires, junctions };
    }

    // 1. Build vertex graph of wires
    const vertices = this.buildVertexGraph(wires, junctions, tolerance);

    // 2. Identify all component pin tip positions
    const pinTipList: Array<{ pos: Point2D; symbolId: string; pinNumber: string }> = [];
    symbols.forEach((sym) => {
      sym.pins.forEach((pin) => {
        pinTipList.push({
          pos: SchematicHelper.getSymbolPinWorldPosition(sym, pin),
          symbolId: sym.id,
          pinNumber: pin.number,
        });
      });
    });

    const isPinAnchor = (pt: Point2D): { symbolId: string; pinNumber: string } | null => {
      const match = pinTipList.find((p) => Math.hypot(p.pos.x - pt.x, p.pos.y - pt.y) <= tolerance);
      return match ? { symbolId: match.symbolId, pinNumber: match.pinNumber } : null;
    };

    // Clone wires and junctions
    const updatedWiresMap = new Map<string, SchematicWireSegment>();
    wires.forEach((w) => {
      updatedWiresMap.set(w.id, { ...w });
    });

    let updatedJunctions = junctions.map((j) => ({ ...j }));
    const newStubs: SchematicWireSegment[] = [];

    // Process each dragged wire segment
    draggedWireIds.forEach((targetId) => {
      const target = updatedWiresMap.get(targetId);
      if (!target) return;

      const isHorizontal = Math.abs(target.y1 - target.y2) < tolerance;
      const isVertical = Math.abs(target.x1 - target.x2) < tolerance;

      // Determine shift vector (perpendicular movement for orthogonal segments)
      let shift: Point2D = { x: 0, y: 0 };
      if (isHorizontal) {
        shift = { x: 0, y: delta.y };
      } else if (isVertical) {
        shift = { x: delta.x, y: 0 };
      } else {
        shift = { x: delta.x, y: delta.y };
      }

      if (shift.x === 0 && shift.y === 0) return;

      // Original endpoints before this drag step
      const p1 = { x: target.x1, y: target.y1 };
      const p2 = { x: target.x2, y: target.y2 };

      // Helper to process an endpoint of the dragged target wire
      const processEndpoint = (
        endpointPt: Point2D,
        isStart: boolean
      ) => {
        // Find vertex for endpointPt
        const v = vertices.find((vert) => Math.hypot(vert.x - endpointPt.x, vert.y - endpointPt.y) <= tolerance);

        // Check if attached directly to a pin
        const directConn = isStart ? target.startConnection : target.endConnection;
        let pinConn = directConn;
        if (!pinConn) {
          const match = isPinAnchor(endpointPt);
          if (match) pinConn = match;
        }

        // Find neighboring wires connected at this endpoint (excluding dragged wires)
        const neighborWireRefs = v
          ? v.ends.filter((e) => !draggedWireIds.includes(e.wireId))
          : [];

        // Check if attached to a junction
        const junc = v && v.isJunction ? updatedJunctions.find((j) => j.id === v.junctionId) : null;

        if (neighborWireRefs.length > 0) {
          // Adjust neighboring connected wires
          neighborWireRefs.forEach((ref) => {
            const nw = updatedWiresMap.get(ref.wireId);
            if (!nw) return;

            const nwIsH = Math.abs(nw.y1 - nw.y2) < tolerance;
            const nwIsV = Math.abs(nw.x1 - nw.x2) < tolerance;

            if (isHorizontal && nwIsV) {
              // Target is horizontal, shifted by dy. Neighbor is vertical.
              // Neighbor adjusts its Y coordinate to meet target's new Y
              if (ref.end === 'start') {
                nw.y1 += shift.y;
              } else {
                nw.y2 += shift.y;
              }
            } else if (isVertical && nwIsH) {
              // Target is vertical, shifted by dx. Neighbor is horizontal.
              // Neighbor adjusts its X coordinate to meet target's new X
              if (ref.end === 'start') {
                nw.x1 += shift.x;
              } else {
                nw.x2 += shift.x;
              }
            } else {
              // Same orientation or diagonal: shift endpoint
              if (ref.end === 'start') {
                nw.x1 += shift.x;
                nw.y1 += shift.y;
              } else {
                nw.x2 += shift.x;
                nw.y2 += shift.y;
              }
            }
          });

          // If there was also a junction at this vertex, shift junction along compatible axis
          if (junc) {
            if (isHorizontal) {
              junc.y += shift.y;
            } else if (isVertical) {
              junc.x += shift.x;
            }
          }
        } else if (pinConn) {
          // Connected directly to a component pin and has no existing neighbor segment to stretch!
          // Pin position is fixed at endpointPt. Insert a connecting orthogonal stub from pin to shifted target!
          const stubEnd = {
            x: endpointPt.x + shift.x,
            y: endpointPt.y + shift.y,
          };

          if (Math.hypot(stubEnd.x - endpointPt.x, stubEnd.y - endpointPt.y) > 0.1) {
            newStubs.push({
              id: `wire_stub_${target.id}_${isStart ? 'start' : 'end'}_${Math.random().toString(36).substr(2, 4)}`,
              x1: endpointPt.x,
              y1: endpointPt.y,
              x2: stubEnd.x,
              y2: stubEnd.y,
              startConnection: pinConn,
              netName: target.netName,
            });

            // Transfer pin connection to stub
            if (isStart) {
              target.startConnection = undefined;
            } else {
              target.endConnection = undefined;
            }
          }
        }
      };

      // Process both ends
      processEndpoint(p1, true);
      processEndpoint(p2, false);

      // Now shift the target wire itself
      target.x1 += shift.x;
      target.y1 += shift.y;
      target.x2 += shift.x;
      target.y2 += shift.y;
    });

    const allResultWires = [...Array.from(updatedWiresMap.values()), ...newStubs];
    return {
      wires: allResultWires,
      junctions: updatedJunctions,
    };
  }

  /**
   * Stretches intermediate horizontal or vertical wire segment while keeping terminal endpoints intact
   */
  public static dragWireSegment(
    draggedWireId: string,
    delta: Point2D,
    wires: SchematicWireSegment[],
    junctions: SchematicJunction[] = [],
    symbols: SchematicSymbolInstance[] = [],
    tolerance = 0.5
  ): { wires: SchematicWireSegment[]; junctions: SchematicJunction[] } {
    return this.dragConnectedWireRoutes([draggedWireId], delta, wires, junctions, symbols, tolerance);
  }

  /**
   * Generates a 2-segment Manhattan orthogonal path (horizontal-vertical or vertical-horizontal)
   */
  public static computeOrthogonalPath(
    start: Point2D,
    end: Point2D,
    orientation: 'HV' | 'VH' = 'HV'
  ): Point2D[] {
    if (start.x === end.x || start.y === end.y) {
      return [start, end];
    }

    if (orientation === 'HV') {
      const elbow = { x: end.x, y: start.y };
      return [start, elbow, end];
    } else {
      const elbow = { x: start.x, y: end.y };
      return [start, elbow, end];
    }
  }
}
