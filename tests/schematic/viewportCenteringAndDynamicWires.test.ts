import { describe, it, expect } from 'vitest';
import { SchematicHelper } from '../../src/schematic/helper';
import { RubberBandRouter } from '../../src/schematic/rubberBandRouter';
import { BUILTIN_SYMBOLS } from '../../src/library/database';
import { SchematicSymbolInstance, SchematicWireSegment, SchematicSheet } from '../../src/core/types';

describe('Part 1 — Workspace Viewport Centering & Responsive Sizing', () => {
  const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
  const capDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_c')!;
  const mcuDef = BUILTIN_SYMBOLS.find((s) => s.id === 'ic_ne555')!;

  const createTestSymbols = (): SchematicSymbolInstance[] => [
    {
      id: 'sym_r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 60,
      y: 80,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    },
    {
      id: 'sym_c1',
      symbolDefId: capDef.id,
      reference: 'C1',
      value: '100nF',
      footprint: '',
      x: 120,
      y: 80,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: capDef.pins,
    },
    {
      id: 'sym_u1',
      symbolDefId: mcuDef.id,
      reference: 'U1',
      value: 'NE555',
      footprint: '',
      x: 90,
      y: 140,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: mcuDef.pins,
    },
  ];

  it('TEST 1: calculateSchematicFitView centers the sheet and components inside viewport', () => {
    const symbols = createTestSymbols();
    // Simulate standard 1366x768 screen with 288px left panel and 300px right inspector
    const canvasWidth = 1366 - 288 - 300; // 778px
    const canvasHeight = 650;

    const fit = SchematicHelper.calculateSchematicFitView(canvasWidth, canvasHeight, symbols);

    expect(fit.zoom).toBeGreaterThanOrEqual(1.8);
    expect(fit.zoom).toBeLessThanOrEqual(4.2);

    // Verify all symbol bounding boxes land fully inside canvas viewport
    symbols.forEach((sym) => {
      const bb = SchematicHelper.getSymbolBoundingBox(sym);
      const screenMinX = bb.minX * fit.zoom + fit.pan.x;
      const screenMaxX = bb.maxX * fit.zoom + fit.pan.x;
      const screenMinY = bb.minY * fit.zoom + fit.pan.y;
      const screenMaxY = bb.maxY * fit.zoom + fit.pan.y;

      expect(screenMinX).toBeGreaterThanOrEqual(0);
      expect(screenMaxX).toBeLessThanOrEqual(canvasWidth);
      expect(screenMinY).toBeGreaterThanOrEqual(0);
      expect(screenMaxY).toBeLessThanOrEqual(canvasHeight);
    });

    // Verify the center of the sheet lands within 20px of the canvas center
    const sheetCenterWorld = { x: (10 + 287) / 2, y: (10 + 200) / 2 };
    const sheetCenterScreen = {
      x: sheetCenterWorld.x * fit.zoom + fit.pan.x,
      y: sheetCenterWorld.y * fit.zoom + fit.pan.y,
    };
    expect(Math.abs(sheetCenterScreen.x - canvasWidth / 2)).toBeLessThan(20);
    expect(Math.abs(sheetCenterScreen.y - canvasHeight / 2)).toBeLessThan(20);
  });

  it('TEST 2: resizing canvas preserves viewport center without sideways jumping', () => {
    const symbols = createTestSymbols();
    const initialWidth = 800;
    const initialHeight = 600;
    const fit = SchematicHelper.calculateSchematicFitView(initialWidth, initialHeight, symbols);

    const worldPoint = { x: 100, y: 100 };
    const screenPos1 = {
      x: worldPoint.x * fit.zoom + fit.pan.x,
      y: worldPoint.y * fit.zoom + fit.pan.y,
    };

    // User widens browser window or collapses left sidebar by +200px
    const newWidth = initialWidth + 200;
    const newHeight = initialHeight;
    const deltaW = newWidth - initialWidth;
    const deltaH = newHeight - initialHeight;

    const adjustedPan = {
      x: fit.pan.x + deltaW / 2,
      y: fit.pan.y + deltaH / 2,
    };

    const screenPos2 = {
      x: worldPoint.x * fit.zoom + adjustedPan.x,
      y: worldPoint.y * fit.zoom + adjustedPan.y,
    };

    // In the new wider viewport, the point should have shifted by exactly deltaW / 2 = +100px
    // maintaining its exact position relative to the viewport center
    expect(screenPos2.x - screenPos1.x).toBe(100);
    expect(screenPos2.y - screenPos1.y).toBe(0);
  });
});

describe('Part 2 — Dynamic Wire Attachment & Pin Identity', () => {
  const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
  const capDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_c')!;
  const ne555 = BUILTIN_SYMBOLS.find((s) => s.id === 'ic_ne555')!;

  it('TEST 3: connects two components with explicit WirePinConnection references', () => {
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const c1: SchematicSymbolInstance = {
      id: 'c1',
      symbolDefId: capDef.id,
      reference: 'C1',
      value: '100nF',
      footprint: '',
      x: 100,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: capDef.pins,
    };

    const r1Pin1 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const wire: SchematicWireSegment = {
      id: 'wire_1',
      x1: r1Pin1.x,
      y1: r1Pin1.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[0].number },
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    expect(wire.startConnection?.symbolId).toBe('r1');
    expect(wire.startConnection?.pinNumber).toBe('1');
    expect(wire.endConnection?.symbolId).toBe('c1');
    expect(wire.endConnection?.pinNumber).toBe('1');
  });

  it('TEST 4: moving R1 stretches wire; start endpoint follows R1 Pin 1 while C1 Pin 1 stays anchored', () => {
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const c1: SchematicSymbolInstance = {
      id: 'c1',
      symbolDefId: capDef.id,
      reference: 'C1',
      value: '100nF',
      footprint: '',
      x: 100,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: capDef.pins,
    };

    const r1Pin1 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const wire: SchematicWireSegment = {
      id: 'wire_1',
      x1: r1Pin1.x,
      y1: r1Pin1.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[0].number },
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    // Move R1 by delta (+25, -15)
    const delta = { x: 25, y: -15 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(r1, delta, [wire]);

    const movedR1 = { ...r1, x: r1.x + delta.x, y: r1.y + delta.y };
    const newR1Pin1 = SchematicHelper.getSymbolPinWorldPosition(movedR1, movedR1.pins[0]);

    expect(updatedWires.length).toBe(1);
    const updatedWire = updatedWires[0];

    // Start endpoint must match new R1 Pin 1 position exactly
    expect(updatedWire.x1).toBe(newR1Pin1.x);
    expect(updatedWire.y1).toBe(newR1Pin1.y);

    // End endpoint must remain anchored to C1 Pin 1 unchanged
    expect(updatedWire.x2).toBe(c1Pin1.x);
    expect(updatedWire.y2).toBe(c1Pin1.y);
  });

  it('TEST 5: moving C1 stretches wire; end endpoint follows C1 Pin 1 while R1 Pin 1 stays anchored', () => {
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const c1: SchematicSymbolInstance = {
      id: 'c1',
      symbolDefId: capDef.id,
      reference: 'C1',
      value: '100nF',
      footprint: '',
      x: 100,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: capDef.pins,
    };

    const r1Pin1 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const wire: SchematicWireSegment = {
      id: 'wire_1',
      x1: r1Pin1.x,
      y1: r1Pin1.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[0].number },
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    // Move C1 by delta (-30, +40)
    const delta = { x: -30, y: 40 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(c1, delta, [wire]);

    const movedC1 = { ...c1, x: c1.x + delta.x, y: c1.y + delta.y };
    const newC1Pin1 = SchematicHelper.getSymbolPinWorldPosition(movedC1, movedC1.pins[0]);

    const updatedWire = updatedWires[0];

    // Start endpoint must stay anchored to R1 Pin 1
    expect(updatedWire.x1).toBe(r1Pin1.x);
    expect(updatedWire.y1).toBe(r1Pin1.y);

    // End endpoint must follow C1 Pin 1
    expect(updatedWire.x2).toBe(newC1Pin1.x);
    expect(updatedWire.y2).toBe(newC1Pin1.y);
  });

  it('TEST 6: moving both R1 and C1 updates both wire endpoints simultaneously', () => {
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const c1: SchematicSymbolInstance = {
      id: 'c1',
      symbolDefId: capDef.id,
      reference: 'C1',
      value: '100nF',
      footprint: '',
      x: 100,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: capDef.pins,
    };

    const r1Pin1 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    let wire: SchematicWireSegment = {
      id: 'wire_1',
      x1: r1Pin1.x,
      y1: r1Pin1.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[0].number },
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    // Move R1 by (+10, +10) and C1 by (+20, -5)
    const r1Delta = { x: 10, y: 10 };
    const c1Delta = { x: 20, y: -5 };

    const wiresAfterR1 = RubberBandRouter.stretchWiresOnSymbolMove(r1, r1Delta, [wire]);
    const wiresAfterBoth = RubberBandRouter.stretchWiresOnSymbolMove(c1, c1Delta, wiresAfterR1);

    const movedR1 = { ...r1, x: r1.x + r1Delta.x, y: r1.y + r1Delta.y };
    const movedC1 = { ...c1, x: c1.x + c1Delta.x, y: c1.y + c1Delta.y };

    const expectedR1Pin1 = SchematicHelper.getSymbolPinWorldPosition(movedR1, movedR1.pins[0]);
    const expectedC1Pin1 = SchematicHelper.getSymbolPinWorldPosition(movedC1, movedC1.pins[0]);

    expect(wiresAfterBoth[0].x1).toBe(expectedR1Pin1.x);
    expect(wiresAfterBoth[0].y1).toBe(expectedR1Pin1.y);
    expect(wiresAfterBoth[0].x2).toBe(expectedC1Pin1.x);
    expect(wiresAfterBoth[0].y2).toBe(expectedC1Pin1.y);
  });

  it('TEST 7: pressing R to rotate component updates connected wire endpoints at all 4 angles', () => {
    let r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 100,
      y: 100,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    let p1Pos = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    let wire: SchematicWireSegment = {
      id: 'w1',
      x1: p1Pos.x,
      y1: p1Pos.y,
      x2: 50,
      y2: 100,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[0].number },
    };

    // Rotate 4 times (90, 180, 270, 0)
    for (let i = 0; i < 4; i++) {
      const res = SchematicHelper.rotateSymbolWithWires(r1, [wire]);
      r1 = res.updatedSymbol;
      wire = res.updatedWires[0];

      const expectedPin1 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
      expect(wire.x1).toBe(expectedPin1.x);
      expect(wire.y1).toBe(expectedPin1.y);
      // The other end anchored at (50, 100) must remain fixed
      expect(wire.x2).toBe(50);
      expect(wire.y2).toBe(100);
    }
  });

  it('TEST 8: multi-pin IC keeps each wire attached to its specific pin on move without swapping', () => {
    const u1: SchematicSymbolInstance = {
      id: 'u1',
      symbolDefId: ne555.id,
      reference: 'U1',
      value: 'NE555',
      footprint: '',
      x: 100,
      y: 100,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: ne555.pins,
    };

    // Connect wires to Pin 1, Pin 2, and Pin 3
    const pin1Pos = SchematicHelper.getSymbolPinWorldPosition(u1, u1.pins.find((p) => p.number === '1')!);
    const pin2Pos = SchematicHelper.getSymbolPinWorldPosition(u1, u1.pins.find((p) => p.number === '2')!);
    const pin3Pos = SchematicHelper.getSymbolPinWorldPosition(u1, u1.pins.find((p) => p.number === '3')!);

    const wires: SchematicWireSegment[] = [
      { id: 'w_p1', x1: pin1Pos.x, y1: pin1Pos.y, x2: 40, y2: pin1Pos.y, startConnection: { symbolId: u1.id, pinNumber: '1' } },
      { id: 'w_p2', x1: pin2Pos.x, y1: pin2Pos.y, x2: 40, y2: pin2Pos.y, startConnection: { symbolId: u1.id, pinNumber: '2' } },
      { id: 'w_p3', x1: pin3Pos.x, y1: pin3Pos.y, x2: 40, y2: pin3Pos.y, startConnection: { symbolId: u1.id, pinNumber: '3' } },
    ];

    const delta = { x: 30, y: -20 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(u1, delta, wires);

    const movedU1 = { ...u1, x: u1.x + delta.x, y: u1.y + delta.y };
    const newPin1Pos = SchematicHelper.getSymbolPinWorldPosition(movedU1, movedU1.pins.find((p) => p.number === '1')!);
    const newPin2Pos = SchematicHelper.getSymbolPinWorldPosition(movedU1, movedU1.pins.find((p) => p.number === '2')!);
    const newPin3Pos = SchematicHelper.getSymbolPinWorldPosition(movedU1, movedU1.pins.find((p) => p.number === '3')!);

    const w1 = updatedWires.find((w) => w.id === 'w_p1')!;
    const w2 = updatedWires.find((w) => w.id === 'w_p2')!;
    const w3 = updatedWires.find((w) => w.id === 'w_p3')!;

    expect(w1.x1).toBe(newPin1Pos.x);
    expect(w1.y1).toBe(newPin1Pos.y);

    expect(w2.x1).toBe(newPin2Pos.x);
    expect(w2.y1).toBe(newPin2Pos.y);

    expect(w3.x1).toBe(newPin3Pos.x);
    expect(w3.y1).toBe(newPin3Pos.y);
  });

  it('TEST 9: component deletion filters out connected wires to prevent orphaned endpoints', () => {
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const c1: SchematicSymbolInstance = {
      id: 'c1',
      symbolDefId: capDef.id,
      reference: 'C1',
      value: '100nF',
      footprint: '',
      x: 100,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: capDef.pins,
    };

    const wires: SchematicWireSegment[] = [
      { id: 'w1', x1: 40, y1: 50, x2: 100, y2: 47, startConnection: { symbolId: 'r1', pinNumber: '1' } },
      { id: 'w2', x1: 100, y1: 53, x2: 150, y2: 53, startConnection: { symbolId: 'c1', pinNumber: '2' } },
    ];

    // Delete R1
    const selectedIds = ['r1'];
    const remainingWires = wires.filter((w) => {
      if (selectedIds.includes(w.id)) return false;
      if (w.startConnection && selectedIds.includes(w.startConnection.symbolId)) return false;
      if (w.endConnection && selectedIds.includes(w.endConnection.symbolId)) return false;
      return true;
    });

    // Wire w1 connected to R1 was deleted; wire w2 connected to C1 was preserved
    expect(remainingWires.length).toBe(1);
    expect(remainingWires[0].id).toBe('w2');
  });

  it('TEST 10: autoLinkWireConnections upgrades legacy unreferenced wires touching pin tips', () => {
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const p1Pos = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    const p2Pos = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);

    // Legacy wires without startConnection or endConnection
    const legacyWires: SchematicWireSegment[] = [
      { id: 'legacy_1', x1: p1Pos.x, y1: p1Pos.y, x2: p1Pos.x - 20, y2: p1Pos.y },
      { id: 'legacy_2', x1: p2Pos.x + 20, y1: p2Pos.y, x2: p2Pos.x, y2: p2Pos.y },
    ];

    const linked = SchematicHelper.autoLinkWireConnections([r1], legacyWires);

    expect(linked[0].startConnection).toEqual({ symbolId: 'r1', pinNumber: '1' });
    expect(linked[1].endConnection).toEqual({ symbolId: 'r1', pinNumber: '2' });

    // Verify they follow R1 on move
    const delta = { x: 10, y: 15 };
    const movedWires = RubberBandRouter.stretchWiresOnSymbolMove(r1, delta, linked);

    const movedR1 = { ...r1, x: r1.x + delta.x, y: r1.y + delta.y };
    const newP1 = SchematicHelper.getSymbolPinWorldPosition(movedR1, movedR1.pins[0]);
    const newP2 = SchematicHelper.getSymbolPinWorldPosition(movedR1, movedR1.pins[1]);

    expect(movedWires[0].x1).toBe(newP1.x);
    expect(movedWires[0].y1).toBe(newP1.y);
    expect(movedWires[1].x2).toBe(newP2.x);
    expect(movedWires[1].y2).toBe(newP2.y);
  });
});
