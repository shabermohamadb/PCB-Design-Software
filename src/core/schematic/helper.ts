/**
 * FLOZ ECA - Schematic Geometry & Math Helpers
 * Exact world-space pin calculations, bounding boxes, magnetic snapping, and auto-referencing.
 */

import {
  Point2D,
  SchematicSymbolInstance,
  SchematicPin,
  SchematicWireSegment,
  BoundingBox2D,
  SymbolGraphicShape,
} from '@core/types';
import { libraryRegistry } from '@services/libraries/libraryRegistry';

export class SchematicHelper {
  /**
   * Calculates the exact world-space position of a symbol's pin connection tip.
   * Takes into account symbol position, rotation (0, 90, 180, 270), mirrorX,
   * pin base offset, pin length, and pin orientation.
   */
  public static getSymbolPinWorldPosition(
    sym: SchematicSymbolInstance,
    pin: SchematicPin
  ): Point2D {
    let px = pin.x;
    const py = pin.y;

    if (sym.mirrorX) {
      px = -px;
    }

    // Rotate pin base offset
    const symRad = (sym.rotation * Math.PI) / 180;
    const rx = px * Math.cos(symRad) - py * Math.sin(symRad);
    const ry = px * Math.sin(symRad) + py * Math.cos(symRad);

    // Calculate pin connection lead tip offset
    let pinOrient = pin.orientation || 0;
    if (sym.mirrorX) {
      if (pinOrient === 0) pinOrient = 180;
      else if (pinOrient === 180) pinOrient = 0;
    }
    const totalPinOrient = (pinOrient + sym.rotation) % 360;
    const pinRad = (totalPinOrient * Math.PI) / 180;
    const pinLen = pin.length !== undefined ? pin.length : 2.54;

    const tipOffsetX = Math.cos(pinRad) * pinLen;
    const tipOffsetY = Math.sin(pinRad) * pinLen;

    return {
      x: Math.round((sym.x + rx + tipOffsetX) * 1000) / 1000 || 0,
      y: Math.round((sym.y + ry + tipOffsetY) * 1000) / 1000 || 0,
    };
  }

  /**
   * Rotates a schematic symbol 90 degrees clockwise around its origin (x, y)
   * and updates any connected wires so their endpoints follow the new rotated pin positions.
   */
  public static rotateSymbolWithWires(
    sym: SchematicSymbolInstance,
    wires: SchematicWireSegment[],
    tolerance = 0.3
  ): { updatedSymbol: SchematicSymbolInstance; updatedWires: SchematicWireSegment[] } {
    const newRotation = ((sym.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    const newSym: SchematicSymbolInstance = { ...sym, rotation: newRotation };

    // Map old pin world positions to new pin world positions
    const pinMap = sym.pins.map((pin) => ({
      pin,
      oldPos: this.getSymbolPinWorldPosition(sym, pin),
      newPos: this.getSymbolPinWorldPosition(newSym, pin),
    }));

    const updatedWires = wires.map((wire) => ({ ...wire }));

    pinMap.forEach(({ pin, oldPos, newPos }) => {
      // Find wire attached to this pin
      const attachedWireIdx = updatedWires.findIndex((w) => {
        const matchesRef =
          (w.startConnection?.symbolId === sym.id && w.startConnection?.pinNumber === pin.number) ||
          (w.endConnection?.symbolId === sym.id && w.endConnection?.pinNumber === pin.number);
        const matchesPos =
          Math.hypot(w.x1 - oldPos.x, w.y1 - oldPos.y) <= tolerance ||
          Math.hypot(w.x2 - oldPos.x, w.y2 - oldPos.y) <= tolerance;
        return matchesRef || matchesPos;
      });

      if (attachedWireIdx === -1) return;

      const w1 = updatedWires[attachedWireIdx];
      const isStart =
        (w1.startConnection?.symbolId === sym.id && w1.startConnection?.pinNumber === pin.number) ||
        Math.hypot(w1.x1 - oldPos.x, w1.y1 - oldPos.y) <= tolerance;

      const cornerPt = isStart ? { x: w1.x2, y: w1.y2 } : { x: w1.x1, y: w1.y1 };

      // Update the pin endpoint
      if (isStart) {
        w1.x1 = newPos.x;
        w1.y1 = newPos.y;
        w1.startConnection = { symbolId: sym.id, pinNumber: pin.number };
      } else {
        w1.x2 = newPos.x;
        w1.y2 = newPos.y;
        w1.endConnection = { symbolId: sym.id, pinNumber: pin.number };
      }

      // Check if cornerPt is an intermediate corner connecting to another wire (w2)
      const w2Idx = updatedWires.findIndex((w, idx) => {
        if (idx === attachedWireIdx) return false;
        return (
          Math.hypot(w.x1 - cornerPt.x, w.y1 - cornerPt.y) <= tolerance ||
          Math.hypot(w.x2 - cornerPt.x, w.y2 - cornerPt.y) <= tolerance
        );
      });

      if (w2Idx !== -1) {
        const w2 = updatedWires[w2Idx];
        const w2IsStart = Math.hypot(w2.x1 - cornerPt.x, w2.y1 - cornerPt.y) <= tolerance;
        const w2FarPt = w2IsStart ? { x: w2.x2, y: w2.y2 } : { x: w2.x1, y: w2.y1 };

        // Determine if w1 was horizontal
        const w1dx = Math.abs(cornerPt.x - oldPos.x);
        const w1dy = Math.abs(cornerPt.y - oldPos.y);
        const w1WasH = w1dy < 0.1 || w1dx >= w1dy;

        let newCornerX: number;
        let newCornerY: number;

        if (w1WasH) {
          newCornerY = newPos.y;
          newCornerX = w2FarPt.x;
        } else {
          newCornerX = newPos.x;
          newCornerY = w2FarPt.y;
        }

        // Update w1 corner
        if (isStart) {
          w1.x2 = newCornerX;
          w1.y2 = newCornerY;
        } else {
          w1.x1 = newCornerX;
          w1.y1 = newCornerY;
        }

        // Update w2 corner
        if (w2IsStart) {
          w2.x1 = newCornerX;
          w2.y1 = newCornerY;
        } else {
          w2.x2 = newCornerX;
          w2.y2 = newCornerY;
        }
      }
    });

    return { updatedSymbol: newSym, updatedWires };
  }

  /**
   * Calculates exact world-space bounding box for a schematic symbol instance.
   * Tight bounds around symbol body shapes and pin leads with clean 0.5mm clearance.
   */
  public static getSymbolBoundingBox(sym: SchematicSymbolInstance, customShapes?: SymbolGraphicShape[]): BoundingBox2D {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    const symRad = (sym.rotation * Math.PI) / 180;
    const cos = Math.cos(symRad);
    const sin = Math.sin(symRad);

    const transformPt = (x: number, y: number): Point2D => {
      const px = sym.mirrorX ? -x : x;
      const py = y;
      return {
        x: sym.x + px * cos - py * sin,
        y: sym.y + px * sin + py * cos,
      };
    };

    // 1. Resolve shapes (either customShapes or from library definition including multi-unit symbols)
    let shapes = customShapes;
    if (!shapes || shapes.length === 0) {
      const symDef = libraryRegistry.getSymbolById(sym.symbolDefId);
      if (symDef) {
        if (symDef.units && symDef.units.length > 0) {
          const unitDef = symDef.units.find((u) => u.unit === sym.unit);
          shapes = unitDef && unitDef.shapes && unitDef.shapes.length > 0 ? unitDef.shapes : symDef.shapes;
        } else {
          shapes = symDef.shapes;
        }
      }
    }

    if (shapes && shapes.length > 0) {
      shapes.forEach((s) => {
        if (s.type === 'rectangle' && s.width && s.height) {
          const sx = s.x || 0;
          const sy = s.y || 0;
          const w2 = s.width / 2;
          const h2 = s.height / 2;
          const corners = [
            transformPt(sx - w2, sy - h2),
            transformPt(sx + w2, sy - h2),
            transformPt(sx + w2, sy + h2),
            transformPt(sx - w2, sy + h2),
          ];
          corners.forEach((c) => {
            minX = Math.min(minX, c.x);
            maxX = Math.max(maxX, c.x);
            minY = Math.min(minY, c.y);
            maxY = Math.max(maxY, c.y);
          });
        } else if ((s.type === 'line' || s.type === 'polygon' || s.type === 'bezier') && s.points) {
          s.points.forEach((p: Point2D) => {
            const tp = transformPt(p.x, p.y);
            minX = Math.min(minX, tp.x);
            maxX = Math.max(maxX, tp.x);
            minY = Math.min(minY, tp.y);
            maxY = Math.max(maxY, tp.y);
          });
        } else if (s.type === 'circle' && s.radius) {
          const tp = transformPt(s.x || 0, s.y || 0);
          minX = Math.min(minX, tp.x - s.radius);
          maxX = Math.max(maxX, tp.x + s.radius);
          minY = Math.min(minY, tp.y - s.radius);
          maxY = Math.max(maxY, tp.y + s.radius);
        } else if (s.type === 'arc' && s.radius) {
          const tp = transformPt(s.x || 0, s.y || 0);
          minX = Math.min(minX, tp.x - s.radius);
          maxX = Math.max(maxX, tp.x + s.radius);
          minY = Math.min(minY, tp.y - s.radius);
          maxY = Math.max(maxY, tp.y + s.radius);
        }
      });
    }

    // 2. Include all pin world endpoints and leads
    if (sym.pins && sym.pins.length > 0) {
      sym.pins.forEach((pin) => {
        const basePt = transformPt(pin.x, pin.y);
        const tipPt = this.getSymbolPinWorldPosition(sym, pin);

        minX = Math.min(minX, basePt.x, tipPt.x);
        maxX = Math.max(maxX, basePt.x, tipPt.x);
        minY = Math.min(minY, basePt.y, tipPt.y);
        maxY = Math.max(maxY, basePt.y, tipPt.y);
      });
    }

    // Fallback if no shapes or pins could be resolved
    if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) {
      minX = sym.x - 2.54;
      maxX = sym.x + 2.54;
      minY = sym.y - 2.54;
      maxY = sym.y + 2.54;
    }

    // Tight uniform EDA clearance margin (0.5mm)
    const margin = 0.5;
    return {
      minX: Math.round((minX - margin) * 10) / 10,
      maxX: Math.round((maxX + margin) * 10) / 10,
      minY: Math.round((minY - margin) * 10) / 10,
      maxY: Math.round((maxY + margin) * 10) / 10,
    };
  }

  /**
   * Finds the closest symbol pin to a given world coordinate within a max snap distance.
   */
  public static findClosestPin(
    point: Point2D,
    symbols: SchematicSymbolInstance[],
    maxDistance = 2.5
  ): {
    pin: SchematicPin;
    symbol: SchematicSymbolInstance;
    worldPos: Point2D;
    distance: number;
  } | null {
    let closest: {
      pin: SchematicPin;
      symbol: SchematicSymbolInstance;
      worldPos: Point2D;
      distance: number;
    } | null = null;
    let minDist = maxDistance;

    for (const sym of symbols) {
      for (const pin of sym.pins) {
        const pinPos = this.getSymbolPinWorldPosition(sym, pin);
        const dist = Math.hypot(point.x - pinPos.x, point.y - pinPos.y);
        if (dist <= minDist) {
          minDist = dist;
          closest = {
            pin,
            symbol: sym,
            worldPos: pinPos,
            distance: dist,
          };
        }
      }
    }

    return closest;
  }

  /**
   * Finds the closest wire endpoint to a given world coordinate.
   */
  public static findClosestWireEndpoint(
    point: Point2D,
    wires: SchematicWireSegment[],
    maxDistance = 2.0
  ): {
    wire: SchematicWireSegment;
    point: Point2D;
    isStart: boolean;
    distance: number;
  } | null {
    let closest: {
      wire: SchematicWireSegment;
      point: Point2D;
      isStart: boolean;
      distance: number;
    } | null = null;
    let minDist = maxDistance;

    for (const wire of wires) {
      const d1 = Math.hypot(point.x - wire.x1, point.y - wire.y1);
      if (d1 < minDist) {
        minDist = d1;
        closest = {
          wire,
          point: { x: wire.x1, y: wire.y1 },
          isStart: true,
          distance: d1,
        };
      }

      const d2 = Math.hypot(point.x - wire.x2, point.y - wire.y2);
      if (d2 < minDist) {
        minDist = d2;
        closest = {
          wire,
          point: { x: wire.x2, y: wire.y2 },
          isStart: false,
          distance: d2,
        };
      }
    }

    return closest;
  }

  /**
   * Generates the next unused reference designator for a component prefix (e.g. R1, R2, C1, U1).
   */
  public static getNextReference(
    prefix: string,
    existingSymbols: Pick<SchematicSymbolInstance, 'reference'>[]
  ): string {
    const cleanPrefix = /^#?[a-zA-Z]+/.exec(prefix || '')?.[0] || 'U';
    const usedNumbers = new Set<number>();

    const regex = new RegExp(`^${cleanPrefix}(\\d+)$`);
    existingSymbols.forEach((s) => {
      const match = s.reference.match(regex);
      if (match) {
        usedNumbers.add(parseInt(match[1], 10));
      }
    });

    let nextNum = 1;
    while (usedNumbers.has(nextNum)) {
      nextNum++;
    }

    return `${cleanPrefix}${nextNum}`;
  }

  /**
   * Calculates optimal zoom and pan coordinates to stably center an active circuit
   * (all symbols, pins, and wire segments) inside the available canvas viewport.
   * Keeps safe margins from borders and panels, with no distortion or component clumping.
   */
  public static calculateCircuitFitView(
    viewportWidth: number,
    viewportHeight: number,
    symbols: SchematicSymbolInstance[] = [],
    wires: SchematicWireSegment[] = [],
    options: { margin?: number; minZoom?: number; maxZoom?: number } = {}
  ): { zoom: number; pan: Point2D; bounds: BoundingBox2D } {
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return {
        zoom: 3.0,
        pan: { x: 50, y: 50 },
        bounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
      };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    if (symbols.length > 0) {
      symbols.forEach((sym) => {
        const bb = this.getSymbolBoundingBox(sym);
        minX = Math.min(minX, bb.minX);
        maxX = Math.max(maxX, bb.maxX);
        minY = Math.min(minY, bb.minY);
        maxY = Math.max(maxY, bb.maxY);
      });
    }

    if (wires && wires.length > 0) {
      wires.forEach((w) => {
        minX = Math.min(minX, w.x1, w.x2);
        maxX = Math.max(maxX, w.x1, w.x2);
        minY = Math.min(minY, w.y1, w.y2);
        maxY = Math.max(maxY, w.y1, w.y2);
      });
    }

    // Fallback if no components or wires exist: default to center of standard A4 sheet
    if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) {
      minX = 10;
      maxX = 287;
      minY = 10;
      maxY = 200;
    }

    const boxWidth = Math.max(10, maxX - minX);
    const boxHeight = Math.max(10, maxY - minY);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const margin = options.margin !== undefined ? options.margin : 54; // Safe margin in px
    const availWidth = Math.max(80, viewportWidth - margin * 2);
    const availHeight = Math.max(80, viewportHeight - margin * 2);

    const fitZoom = Math.min(availWidth / boxWidth, availHeight / boxHeight);
    const minZoom = options.minZoom !== undefined ? options.minZoom : 1.5;
    const maxZoom = options.maxZoom !== undefined ? options.maxZoom : 3.6;
    const finalZoom = Math.max(minZoom, Math.min(maxZoom, Math.round(fitZoom * 100) / 100));

    const panX = Math.round(viewportWidth / 2 - centerX * finalZoom);
    const panY = Math.round(viewportHeight / 2 - centerY * finalZoom);

    return {
      zoom: finalZoom,
      pan: { x: panX, y: panY },
      bounds: { minX, maxX, minY, maxY },
    };
  }

  /**
   * Calculates optimal zoom and pan coordinates to stably center the schematic
   * sheet and all active components inside the available canvas viewport.
   */
  public static calculateSchematicFitView(
    viewportWidth: number,
    viewportHeight: number,
    symbols: SchematicSymbolInstance[] = [],
    sheetBorder: { x1: number; y1: number; x2: number; y2: number } | null = { x1: 10, y1: 10, x2: 287, y2: 200 },
    wires: SchematicWireSegment[] = []
  ): { zoom: number; pan: Point2D; bounds?: BoundingBox2D } {
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return { zoom: 3.0, pan: { x: 50, y: 50 } };
    }

    if (sheetBorder) {
      // Default target area is the standard drawing sheet frame (A4: 277 x 190 mm)
      let minX = sheetBorder.x1;
      let maxX = sheetBorder.x2;
      let minY = sheetBorder.y1;
      let maxY = sheetBorder.y2;

      // Expand bounding box if any symbols lie near or outside standard sheet boundary
      if (symbols.length > 0) {
        symbols.forEach((sym) => {
          const bb = this.getSymbolBoundingBox(sym);
          minX = Math.min(minX, bb.minX - 5);
          maxX = Math.max(maxX, bb.maxX + 5);
          minY = Math.min(minY, bb.minY - 5);
          maxY = Math.max(maxY, bb.maxY + 5);
        });
      }

      if (wires && wires.length > 0) {
        wires.forEach((w) => {
          minX = Math.min(minX, w.x1 - 5, w.x2 - 5);
          maxX = Math.max(maxX, w.x1 + 5, w.x2 + 5);
          minY = Math.min(minY, w.y1 - 5, w.y2 - 5);
          maxY = Math.max(maxY, w.y1 + 5, w.y2 + 5);
        });
      }

      const boxWidth = maxX - minX;
      const boxHeight = maxY - minY;
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;

      // 36px viewport margin
      const margin = 36;
      const availWidth = Math.max(100, viewportWidth - margin * 2);
      const availHeight = Math.max(100, viewportHeight - margin * 2);

      const fitZoom = Math.min(availWidth / boxWidth, availHeight / boxHeight);
      // Clamp to standard EDA viewing scale (1.5 to 4.2 px/mm)
      const finalZoom = Math.max(1.5, Math.min(4.2, Math.round(fitZoom * 100) / 100));

      const panX = Math.round(viewportWidth / 2 - centerX * finalZoom);
      const panY = Math.round(viewportHeight / 2 - centerY * finalZoom);

      return { zoom: finalZoom, pan: { x: panX, y: panY }, bounds: { minX, maxX, minY, maxY } };
    }

    return this.calculateCircuitFitView(viewportWidth, viewportHeight, symbols, wires);
  }

  /**
   * Auto-links unreferenced wire endpoints to symbol pins if they coincide at pin tips.
   */
  public static autoLinkWireConnections(
    symbols: SchematicSymbolInstance[],
    wires: SchematicWireSegment[],
    tolerance = 0.25
  ): SchematicWireSegment[] {
    // Pre-calculate all pin world positions
    const pinList: Array<{ symbolId: string; pinNumber: string; pos: Point2D }> = [];
    symbols.forEach((sym) => {
      sym.pins.forEach((pin) => {
        pinList.push({
          symbolId: sym.id,
          pinNumber: pin.number,
          pos: this.getSymbolPinWorldPosition(sym, pin),
        });
      });
    });

    return wires.map((wire) => {
      let startConn = wire.startConnection;
      let endConn = wire.endConnection;

      if (!startConn) {
        const match = pinList.find((p) => Math.hypot(p.pos.x - wire.x1, p.pos.y - wire.y1) <= tolerance);
        if (match) {
          startConn = { symbolId: match.symbolId, pinNumber: match.pinNumber };
        }
      }

      if (!endConn) {
        const match = pinList.find((p) => Math.hypot(p.pos.x - wire.x2, p.pos.y - wire.y2) <= tolerance);
        if (match) {
          endConn = { symbolId: match.symbolId, pinNumber: match.pinNumber };
        }
      }

      if (startConn !== wire.startConnection || endConn !== wire.endConnection) {
        return { ...wire, startConnection: startConn, endConnection: endConn };
      }
      return wire;
    });
  }
}
