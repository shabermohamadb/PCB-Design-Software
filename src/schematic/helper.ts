/**
 * FloZ ECA - Schematic Geometry & Math Helpers
 * Exact world-space pin calculations, bounding boxes, magnetic snapping, and auto-referencing.
 */

import {
  Point2D,
  SchematicSymbolInstance,
  SchematicPin,
  SchematicWireSegment,
  BoundingBox2D,
  SymbolGraphicShape,
} from '../core/types';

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
    let py = pin.y;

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
      x: Math.round((sym.x + rx + tipOffsetX) * 1000) / 1000,
      y: Math.round((sym.y + ry + tipOffsetY) * 1000) / 1000,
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

    const updatedWires = wires.map((wire) => {
      let { x1, y1, x2, y2, startConnection, endConnection } = wire;

      // 1. Direct connection reference check
      if (startConnection?.symbolId === sym.id) {
        const found = pinMap.find((p) => p.pin.number === startConnection!.pinNumber);
        if (found) {
          x1 = found.newPos.x;
          y1 = found.newPos.y;
        }
      }
      if (endConnection?.symbolId === sym.id) {
        const found = pinMap.find((p) => p.pin.number === endConnection!.pinNumber);
        if (found) {
          x2 = found.newPos.x;
          y2 = found.newPos.y;
        }
      }

      // 2. Fallback to coordinate proximity if no explicit connection reference exists yet
      if (!startConnection || startConnection.symbolId !== sym.id) {
        for (const { pin, oldPos, newPos } of pinMap) {
          if (Math.hypot(x1 - oldPos.x, y1 - oldPos.y) <= tolerance) {
            x1 = newPos.x;
            y1 = newPos.y;
            startConnection = { symbolId: sym.id, pinNumber: pin.number };
            break;
          }
        }
      }
      if (!endConnection || endConnection.symbolId !== sym.id) {
        for (const { pin, oldPos, newPos } of pinMap) {
          if (Math.hypot(x2 - oldPos.x, y2 - oldPos.y) <= tolerance) {
            x2 = newPos.x;
            y2 = newPos.y;
            endConnection = { symbolId: sym.id, pinNumber: pin.number };
            break;
          }
        }
      }

      return { ...wire, x1, y1, x2, y2, startConnection, endConnection };
    });

    return { updatedSymbol: newSym, updatedWires };
  }

  /**
   * Calculates world-space bounding box for a schematic symbol instance.
   */
  public static getSymbolBoundingBox(sym: SchematicSymbolInstance, customShapes?: SymbolGraphicShape[]): BoundingBox2D {
    let minX = sym.x - 5;
    let maxX = sym.x + 5;
    let minY = sym.y - 5;
    let maxY = sym.y + 5;

    // 1. Include all pin world endpoints and leads
    if (sym.pins && sym.pins.length > 0) {
      sym.pins.forEach((pin) => {
        const pinPos = this.getSymbolPinWorldPosition(sym, pin);
        minX = Math.min(minX, pinPos.x - 1.5);
        maxX = Math.max(maxX, pinPos.x + 1.5);
        minY = Math.min(minY, pinPos.y - 1.5);
        maxY = Math.max(maxY, pinPos.y + 1.5);
      });
    }

    // 2. Include shapes if available
    if (customShapes && customShapes.length > 0) {
      const symRad = (sym.rotation * Math.PI) / 180;
      const cos = Math.cos(symRad);
      const sin = Math.sin(symRad);

      const transformPt = (x: number, y: number): Point2D => {
        let px = sym.mirrorX ? -x : x;
        let py = y;
        return {
          x: sym.x + px * cos - py * sin,
          y: sym.y + px * sin + py * cos,
        };
      };

      customShapes.forEach((s) => {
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

    return {
      minX: Math.round(minX * 10) / 10,
      maxX: Math.round(maxX * 10) / 10,
      minY: Math.round(minY * 10) / 10,
      maxY: Math.round(maxY * 10) / 10,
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
    existingSymbols: SchematicSymbolInstance[]
  ): string {
    const cleanPrefix = (prefix || 'U').replace(/[^a-zA-Z]/g, '') || 'U';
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
   * Calculates optimal zoom and pan coordinates to stably center the schematic
   * sheet and all active components inside the available canvas viewport.
   */
  public static calculateSchematicFitView(
    viewportWidth: number,
    viewportHeight: number,
    symbols: SchematicSymbolInstance[] = [],
    sheetBorder = { x1: 10, y1: 10, x2: 287, y2: 200 }
  ): { zoom: number; pan: Point2D } {
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return { zoom: 3.0, pan: { x: 50, y: 50 } };
    }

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

    return { zoom: finalZoom, pan: { x: panX, y: panY } };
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
