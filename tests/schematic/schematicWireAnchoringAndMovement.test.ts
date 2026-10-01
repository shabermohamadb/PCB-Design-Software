/**
 * FloZ EDA - Schematic Wire Anchoring, Movement, and Orthogonal Routing Test Suite
 * Validates KiCad/Flux-grade topological pin-to-wire anchoring, dynamic rubber-banding,
 * orthogonal Manhattan routing preservation, multi-segment corner tracking, rotation,
 * and junction integrity.
 */

import { describe, it, expect } from 'vitest';
import { RubberBandRouter } from '../../src/schematic/rubberBandRouter';
import { SchematicHelper } from '../../src/schematic/helper';
import { libraryRegistry } from '../../src/library/libraryRegistry';
import {
  SchematicSymbolInstance,
  SchematicWireSegment,
  SchematicJunction,
  Point2D,
} from '../../src/core/types';

import { BUILTIN_SYMBOLS } from '../../src/library/database';

describe('Schematic Wire Anchoring, Movement, and Orthogonal Routing', () => {
  const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
  const capDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_c')!;

  const createResistor = (id: string, ref: string, x: number, y: number, rotation: 0 | 90 | 180 | 270 = 0): SchematicSymbolInstance => ({
    id,
    symbolDefId: resDef.id,
    reference: ref,
    value: '10k',
    footprint: 'R_0805_2012Metric',
    x,
    y,
    rotation,
    mirrorX: false,
    unit: 1,
    fields: {},
    pins: resDef.pins,
  });

  const createCapacitor = (id: string, ref: string, x: number, y: number, rotation: 0 | 90 | 180 | 270 = 0): SchematicSymbolInstance => ({
    id,
    symbolDefId: capDef.id,
    reference: ref,
    value: '100nF',
    footprint: 'C_0805_2012Metric',
    x,
    y,
    rotation,
    mirrorX: false,
    unit: 1,
    fields: {},
    pins: capDef.pins,
  });

  // =========================================================================
  // TEST 1: 2-Segment L-Shape Wire (Horizontal -> Vertical) - Moving Component A
  // =========================================================================
  it('TEST 1: 2-segment L-shaped wire adjusts intermediate corner when Component A moves', () => {
    // R1 at (20, 30), C1 at (60, 70)
    const r1 = createResistor('r1', 'R1', 20, 30);
    const c1 = createCapacitor('c1', 'C1', 60, 70);

    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    // Initial L-shaped wire: Horizontal segment from R1.Pin2 to Corner (c1Pin1.x, r1Pin2.y)
    // Vertical segment from Corner to C1.Pin1
    const corner: Point2D = { x: c1Pin1.x, y: r1Pin2.y };

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: corner.x,
      y2: corner.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
      netName: 'Net-R1-C1',
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: corner.x,
      y1: corner.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
      netName: 'Net-R1-C1',
    };

    // Verify initial orthogonality
    expect(wire1.y1).toBe(wire1.y2); // Horizontal
    expect(wire2.x1).toBe(wire2.x2); // Vertical

    // Move R1 by delta (+15, +20)
    const delta: Point2D = { x: 15, y: 20 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(r1, delta, [wire1, wire2]);

    expect(updatedWires.length).toBe(2);

    const newR1 = { ...r1, x: r1.x + delta.x, y: r1.y + delta.y };
    const newR1Pin2 = SchematicHelper.getSymbolPinWorldPosition(newR1, newR1.pins[1]);

    const updatedW1 = updatedWires.find((w) => w.id === 'w1')!;
    const updatedW2 = updatedWires.find((w) => w.id === 'w2')!;

    // 1. Start of wire1 stays locked to new R1 Pin 2
    expect(updatedW1.x1).toBe(newR1Pin2.x);
    expect(updatedW1.y1).toBe(newR1Pin2.y);

    // 2. Wire 1 must remain strictly HORIZONTAL
    expect(updatedW1.y1).toBe(updatedW1.y2);

    // 3. Wire 2 must remain strictly VERTICAL
    expect(updatedW2.x1).toBe(updatedW2.x2);

    // 4. Wire 1 and Wire 2 must meet at the updated corner
    expect(updatedW1.x2).toBe(updatedW2.x1);
    expect(updatedW1.y2).toBe(updatedW2.y1);

    // 5. End of Wire 2 remains firmly anchored to C1 Pin 1
    expect(updatedW2.x2).toBe(c1Pin1.x);
    expect(updatedW2.y2).toBe(c1Pin1.y);

    // 6. Zero floating or detached segments
    expect(updatedW1.y2).toBe(newR1Pin2.y);
    expect(updatedW2.x1).toBe(c1Pin1.x);
  });

  // =========================================================================
  // TEST 2: 2-Segment Wire - Moving Component B (Opposite End)
  // =========================================================================
  it('TEST 2: 2-segment L-shaped wire adjusts intermediate corner when Component B moves', () => {
    const r1 = createResistor('r1', 'R1', 20, 30);
    const c1 = createCapacitor('c1', 'C1', 60, 70);

    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const corner: Point2D = { x: c1Pin1.x, y: r1Pin2.y };

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: corner.x,
      y2: corner.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
      netName: 'Net-R1-C1',
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: corner.x,
      y1: corner.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
      netName: 'Net-R1-C1',
    };

    // Move C1 by delta (-10, +15)
    const delta: Point2D = { x: -10, y: 15 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(c1, delta, [wire1, wire2]);

    const newC1 = { ...c1, x: c1.x + delta.x, y: c1.y + delta.y };
    const newC1Pin1 = SchematicHelper.getSymbolPinWorldPosition(newC1, newC1.pins[0]);

    const updatedW1 = updatedWires.find((w) => w.id === 'w1')!;
    const updatedW2 = updatedWires.find((w) => w.id === 'w2')!;

    // 1. R1 Pin 2 remains anchored
    expect(updatedW1.x1).toBe(r1Pin2.x);
    expect(updatedW1.y1).toBe(r1Pin2.y);

    // 2. Both wires remain strictly orthogonal
    expect(updatedW1.y1).toBe(updatedW1.y2); // Horizontal
    expect(updatedW2.x1).toBe(updatedW2.x2); // Vertical

    // 3. Meet at corner
    expect(updatedW1.x2).toBe(updatedW2.x1);
    expect(updatedW1.y2).toBe(updatedW2.y1);

    // 4. C1 Pin 1 endpoint follows new C1 position
    expect(updatedW2.x2).toBe(newC1Pin1.x);
    expect(updatedW2.y2).toBe(newC1Pin1.y);
  });

  // =========================================================================
  // TEST 3: 2-Segment Wire - Vertical then Horizontal Orientation
  // =========================================================================
  it('TEST 3: Vertical-then-horizontal wire maintains orthogonal routing on move', () => {
    const r1 = createResistor('r1', 'R1', 30, 20);
    const c1 = createCapacitor('c1', 'C1', 70, 60);

    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    // Vertical first, then Horizontal
    const corner: Point2D = { x: r1Pin2.x, y: c1Pin1.y };

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: corner.x,
      y2: corner.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: corner.x,
      y1: corner.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    expect(wire1.x1).toBe(wire1.x2); // Vertical
    expect(wire2.y1).toBe(wire2.y2); // Horizontal

    // Move R1 by delta (+20, -10)
    const delta: Point2D = { x: 20, y: -10 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(r1, delta, [wire1, wire2]);

    const newR1 = { ...r1, x: r1.x + delta.x, y: r1.y + delta.y };
    const newR1Pin2 = SchematicHelper.getSymbolPinWorldPosition(newR1, newR1.pins[1]);

    const updatedW1 = updatedWires.find((w) => w.id === 'w1')!;
    const updatedW2 = updatedWires.find((w) => w.id === 'w2')!;

    // W1 stays vertical at new R1 X
    expect(updatedW1.x1).toBe(newR1Pin2.x);
    expect(updatedW1.x2).toBe(newR1Pin2.x);
    expect(updatedW1.y1).toBe(newR1Pin2.y);

    // W2 stays horizontal at C1 Y
    expect(updatedW2.y1).toBe(c1Pin1.y);
    expect(updatedW2.y2).toBe(c1Pin1.y);
    expect(updatedW2.x2).toBe(c1Pin1.x);

    // Shared corner connects both
    expect(updatedW1.x2).toBe(updatedW2.x1);
    expect(updatedW1.y2).toBe(updatedW2.y1);
  });

  // =========================================================================
  // TEST 4: Multi-Component Selection Drag (Both Components Moving Together)
  // =========================================================================
  it('TEST 4: Moving both connected components translates wire and corner rigidly without distortion', () => {
    const r1 = createResistor('r1', 'R1', 20, 30);
    const c1 = createCapacitor('c1', 'C1', 60, 70);

    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);
    const corner: Point2D = { x: c1Pin1.x, y: r1Pin2.y };

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: corner.x,
      y2: corner.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: corner.x,
      y1: corner.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    const delta: Point2D = { x: 30, y: 40 };

    const res = RubberBandRouter.stretchWiresOnMultipleSymbolsMove(
      [
        { symbol: r1, delta },
        { symbol: c1, delta },
      ],
      [wire1, wire2]
    );

    const updatedW1 = res.wires.find((w) => w.id === 'w1')!;
    const updatedW2 = res.wires.find((w) => w.id === 'w2')!;

    // Entire wire translated by delta (+30, +40)
    expect(updatedW1.x1).toBe(wire1.x1 + delta.x);
    expect(updatedW1.y1).toBe(wire1.y1 + delta.y);
    expect(updatedW1.x2).toBe(corner.x + delta.x);
    expect(updatedW1.y2).toBe(corner.y + delta.y);

    expect(updatedW2.x1).toBe(corner.x + delta.x);
    expect(updatedW2.y1).toBe(corner.y + delta.y);
    expect(updatedW2.x2).toBe(wire2.x2 + delta.x);
    expect(updatedW2.y2).toBe(wire2.y2 + delta.y);

    // Remains orthogonal
    expect(updatedW1.y1).toBe(updatedW1.y2);
    expect(updatedW2.x1).toBe(updatedW2.x2);
  });

  // =========================================================================
  // TEST 5: Component Rotation with Multi-Segment Wire
  // =========================================================================
  it('TEST 5: Rotating component updates pin coordinates and maintains orthogonal multi-segment wire', () => {
    const r1 = createResistor('r1', 'R1', 40, 40, 0);
    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);

    const targetPos: Point2D = { x: 80, y: 70 };
    const corner: Point2D = { x: targetPos.x, y: r1Pin2.y };

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: corner.x,
      y2: corner.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: corner.x,
      y1: corner.y,
      x2: targetPos.x,
      y2: targetPos.y,
    };

    // Rotate R1 by 90 degrees
    const rotRes = SchematicHelper.rotateSymbolWithWires(r1, [wire1, wire2]);
    expect(rotRes.updatedSymbol.rotation).toBe(90);

    const newPin2Pos = SchematicHelper.getSymbolPinWorldPosition(rotRes.updatedSymbol, r1.pins[1]);

    const updatedW1 = rotRes.updatedWires.find((w) => w.id === 'w1')!;
    const updatedW2 = rotRes.updatedWires.find((w) => w.id === 'w2')!;

    // Pin 2 endpoint follows new rotated position
    expect(updatedW1.x1).toBe(newPin2Pos.x);
    expect(updatedW1.y1).toBe(newPin2Pos.y);

    // Wire 1 and Wire 2 meet at corner
    expect(updatedW1.x2).toBe(updatedW2.x1);
    expect(updatedW1.y2).toBe(updatedW2.y1);

    // Target position stays fixed
    expect(updatedW2.x2).toBe(targetPos.x);
    expect(updatedW2.y2).toBe(targetPos.y);

    // Both remain orthogonal
    expect(updatedW1.y1).toBe(updatedW1.y2); // Horizontal
    expect(updatedW2.x1).toBe(updatedW2.x2); // Vertical
  });

  // =========================================================================
  // TEST 6: Junction Preservation with Branching Wires
  // =========================================================================
  it('TEST 6: Junction remains anchored when one branch moves; moving branch stretches orthogonally', () => {
    const r1 = createResistor('r1', 'R1', 20, 20);
    const r2 = createResistor('r2', 'R2', 20, 80);
    const c1 = createCapacitor('c1', 'C1', 80, 50);

    const junction: SchematicJunction = { id: 'junc_1', x: 50, y: 50 };

    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const r2Pin2 = SchematicHelper.getSymbolPinWorldPosition(r2, r2.pins[1]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    // Branch 1: R1 to Junction (L-shape)
    const w1_1: SchematicWireSegment = {
      id: 'w1_1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: junction.x,
      y2: r1Pin2.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const w1_2: SchematicWireSegment = {
      id: 'w1_2',
      x1: junction.x,
      y1: r1Pin2.y,
      x2: junction.x,
      y2: junction.y,
    };

    // Branch 2: R2 to Junction (L-shape)
    const w2_1: SchematicWireSegment = {
      id: 'w2_1',
      x1: r2Pin2.x,
      y1: r2Pin2.y,
      x2: junction.x,
      y2: r2Pin2.y,
      startConnection: { symbolId: r2.id, pinNumber: r2.pins[1].number },
    };
    const w2_2: SchematicWireSegment = {
      id: 'w2_2',
      x1: junction.x,
      y1: r2Pin2.y,
      x2: junction.x,
      y2: junction.y,
    };

    // Branch 3: Junction to C1
    const w3: SchematicWireSegment = {
      id: 'w3',
      x1: junction.x,
      y1: junction.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    const allWires = [w1_1, w1_2, w2_1, w2_2, w3];

    // Move ONLY R1 by (+10, -10)
    const delta: Point2D = { x: 10, y: -10 };
    const res = RubberBandRouter.stretchWiresOnMultipleSymbolsMove(
      [{ symbol: r1, delta }],
      allWires,
      [junction]
    );

    // Junction must remain anchored at (50, 50) because Branch 2 and Branch 3 did not move
    expect(res.junctions[0].x).toBe(50);
    expect(res.junctions[0].y).toBe(50);

    // Branch 2 and Branch 3 wires are unchanged
    const newW3 = res.wires.find((w) => w.id === 'w3')!;
    expect(newW3.x1).toBe(50);
    expect(newW3.y1).toBe(50);

    // Branch 1 stretches to new R1 position while remaining orthogonal and attached to junction
    const newW1_1 = res.wires.find((w) => w.id === 'w1_1')!;
    const newW1_2 = res.wires.find((w) => w.id === 'w1_2')!;

    const newR1 = { ...r1, x: r1.x + delta.x, y: r1.y + delta.y };
    const newR1Pin2 = SchematicHelper.getSymbolPinWorldPosition(newR1, newR1.pins[1]);

    expect(newW1_1.x1).toBe(newR1Pin2.x);
    expect(newW1_1.y1).toBe(newR1Pin2.y);
    expect(newW1_1.y1).toBe(newW1_1.y2); // Horizontal
    expect(newW1_2.x1).toBe(newW1_2.x2); // Vertical
    expect(newW1_2.x2).toBe(50);
    expect(newW1_2.y2).toBe(50); // Attached to junction
  });

  // =========================================================================
  // TEST 7: Collinear Wire Segment Merging & Pruning
  // =========================================================================
  it('TEST 7: cleanupCollinearWires merges adjacent collinear segments and removes 0-length stubs', () => {
    const wires: SchematicWireSegment[] = [
      // Two adjacent horizontal segments sharing (50, 30)
      { id: 'w1', x1: 20, y1: 30, x2: 50, y2: 30, netName: 'NetA' },
      { id: 'w2', x1: 50, y1: 30, x2: 80, y2: 30, netName: 'NetA' },
      // Zero-length degenerate segment
      { id: 'w3_zero', x1: 80, y1: 30, x2: 80, y2: 30, netName: 'NetA' },
      // Perpendicular vertical segment from (80, 30) to (80, 60)
      { id: 'w4', x1: 80, y1: 30, x2: 80, y2: 60, netName: 'NetA' },
    ];

    const cleaned = RubberBandRouter.cleanupCollinearWires(wires);

    // w1 and w2 should be merged into 1 horizontal segment from (20, 30) to (80, 30)
    // w3_zero should be pruned
    // w4 should remain intact
    expect(cleaned.length).toBe(2);

    const horizontal = cleaned.find((w) => w.y1 === 30 && w.y2 === 30)!;
    expect(horizontal).toBeDefined();
    expect(Math.min(horizontal.x1, horizontal.x2)).toBe(20);
    expect(Math.max(horizontal.x1, horizontal.x2)).toBe(80);

    const vertical = cleaned.find((w) => w.id === 'w4')!;
    expect(vertical).toBeDefined();
    expect(vertical.x1).toBe(80);
    expect(vertical.y1).toBe(30);
    expect(vertical.y2).toBe(60);
  });
});
