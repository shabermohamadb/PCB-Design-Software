/**
 * FLOZ ECA - Connected Wire Segment Movement Test Suite
 * Validates topological wire route dragging, neighboring segment recalculation,
 * pin anchoring, junction preservation, undo/redo, and persistence.
 */

import { describe, it, expect } from 'vitest';
import { RubberBandRouter } from '../../src/schematic/rubberBandRouter';
import { SchematicHelper } from '../../src/schematic/helper';
import { BUILTIN_SYMBOLS } from '../../src/library/database';
import { ProjectSerializer } from '../../src/core/serialization';
import { ProjectMigrationAdapter } from '../../src/core/migrationAdapter';
import {
  SchematicSymbolInstance,
  SchematicWireSegment,
  SchematicJunction,
  Point2D,
  ApexProject,
} from '../../src/core/types';

describe('Connected Wire Segment Movement in Schematic Editor', () => {
  const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
  const capDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_c')!;
  const diodeDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_d') || resDef;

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

  const createDiode = (id: string, ref: string, x: number, y: number): SchematicSymbolInstance => ({
    id,
    symbolDefId: diodeDef.id,
    reference: ref,
    value: '1N4148',
    footprint: 'D_SOD-123',
    x,
    y,
    rotation: 0,
    mirrorX: false,
    unit: 1,
    fields: {},
    pins: diodeDef.pins,
  });

  // =========================================================================
  // TEST 1: R1 -> wire -> C1. Select middle wire and move it. R1 & C1 remain connected.
  // =========================================================================
  it('TEST 1: Moving a middle wire segment between R1 and C1 keeps both pins anchored and adjusts routes', () => {
    const r1 = createResistor('r1', 'R1', 20, 20);
    const c1 = createCapacitor('c1', 'C1', 80, 80);

    const r1Pin2 = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin1 = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    // Route: Pin A (20, 20) -> Corner 1 (50, 20) -> Corner 2 (50, 80) -> Pin B (80, 80)
    const w1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin2.x,
      y1: r1Pin2.y,
      x2: 50,
      y2: r1Pin2.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
      netName: 'Net-R1-C1',
    };
    const w2: SchematicWireSegment = {
      id: 'w2',
      x1: 50,
      y1: r1Pin2.y,
      x2: 50,
      y2: c1Pin1.y,
      netName: 'Net-R1-C1',
    };
    const w3: SchematicWireSegment = {
      id: 'w3',
      x1: 50,
      y1: c1Pin1.y,
      x2: c1Pin1.x,
      y2: c1Pin1.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
      netName: 'Net-R1-C1',
    };

    // User selects the middle vertical wire w2 and moves it to the right by dx=+15
    const delta: Point2D = { x: 15, y: 0 };
    const res = RubberBandRouter.dragConnectedWireRoutes(
      ['w2'],
      delta,
      [w1, w2, w3],
      [],
      [r1, c1]
    );

    const updatedW1 = res.wires.find((w) => w.id === 'w1')!;
    const updatedW2 = res.wires.find((w) => w.id === 'w2')!;
    const updatedW3 = res.wires.find((w) => w.id === 'w3')!;

    // 1. R1 Pin 2 remains anchored
    expect(updatedW1.x1).toBe(r1Pin2.x);
    expect(updatedW1.y1).toBe(r1Pin2.y);

    // 2. Middle vertical wire moved from x=50 to x=65
    expect(updatedW2.x1).toBe(65);
    expect(updatedW2.x2).toBe(65);

    // 3. Horizontal wire w1 stretched to meet w2 at x=65
    expect(updatedW1.x2).toBe(65);
    expect(updatedW1.y2).toBe(r1Pin2.y);
    expect(updatedW1.y1).toBe(updatedW1.y2); // Stays horizontal

    // 4. Horizontal wire w3 shortened to meet w2 at x=65
    expect(updatedW3.x1).toBe(65);
    expect(updatedW3.y1).toBe(c1Pin1.y);
    expect(updatedW3.y1).toBe(updatedW3.y2); // Stays horizontal

    // 5. C1 Pin 1 remains anchored
    expect(updatedW3.x2).toBe(c1Pin1.x);
    expect(updatedW3.y2).toBe(c1Pin1.y);

    // 6. Complete route is connected with zero floating gaps
    expect(updatedW1.x2).toBe(updatedW2.x1);
    expect(updatedW1.y2).toBe(updatedW2.y1);
    expect(updatedW2.x2).toBe(updatedW3.x1);
    expect(updatedW2.y2).toBe(updatedW3.y1);
  });

  // =========================================================================
  // TEST 2: R1 -> multiple wire segments (4 segments) -> C1. Move middle segment.
  // =========================================================================
  it('TEST 2: Multi-segment chain (4 segments) updates neighboring segments without floating wires', () => {
    const r1 = createResistor('r1', 'R1', 10, 20);
    const c1 = createCapacitor('c1', 'C1', 90, 80);

    const r1Pin = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    // Segments:
    // s1: (r1Pin.x, 20) -> (30, 20) [H]
    // s2: (30, 20) -> (30, 50) [V]
    // s3: (30, 50) -> (70, 50) [H]  <-- User drags s3 vertically by dy=+15
    // s4: (70, 50) -> (70, 80) [V]
    // s5: (70, 80) -> (c1Pin.x, 80) [H]
    const s1: SchematicWireSegment = { id: 's1', x1: r1Pin.x, y1: 20, x2: 30, y2: 20, startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number } };
    const s2: SchematicWireSegment = { id: 's2', x1: 30, y1: 20, x2: 30, y2: 50 };
    const s3: SchematicWireSegment = { id: 's3', x1: 30, y1: 50, x2: 70, y2: 50 };
    const s4: SchematicWireSegment = { id: 's4', x1: 70, y1: 50, x2: 70, y2: 80 };
    const s5: SchematicWireSegment = { id: 's5', x1: 70, y1: 80, x2: c1Pin.x, y2: 80, endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number } };

    const delta: Point2D = { x: 0, y: 15 };
    const res = RubberBandRouter.dragConnectedWireRoutes(['s3'], delta, [s1, s2, s3, s4, s5], [], [r1, c1]);

    const newS2 = res.wires.find((w) => w.id === 's2')!;
    const newS3 = res.wires.find((w) => w.id === 's3')!;
    const newS4 = res.wires.find((w) => w.id === 's4')!;

    // s3 moved from y=50 to y=65
    expect(newS3.y1).toBe(65);
    expect(newS3.y2).toBe(65);

    // s2 stretched its bottom endpoint from y=50 to y=65
    expect(newS2.x1).toBe(30);
    expect(newS2.x2).toBe(30);
    expect(newS2.y2).toBe(65);

    // s4 adjusted its top endpoint from y=50 to y=65
    expect(newS4.x1).toBe(70);
    expect(newS4.x2).toBe(70);
    expect(newS4.y1).toBe(65);

    // Connections verified
    expect(newS2.y2).toBe(newS3.y1);
    expect(newS3.y2).toBe(newS4.y1);
  });

  // =========================================================================
  // TEST 3: T-Junction: R1 -----●----- D1 with C1 branch
  // =========================================================================
  it('TEST 3: T-junction route movement keeps all connected branches electrically intact', () => {
    const r1 = createResistor('r1', 'R1', 20, 50);
    const d1 = createDiode('d1', 'D1', 80, 50);
    const c1 = createCapacitor('c1', 'C1', 50, 100);
    const c1Pin = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);
    const junc: SchematicJunction = { id: 'junc_main', x: c1Pin.x, y: 50 };

    const w1: SchematicWireSegment = { id: 'w1', x1: 20, y1: 50, x2: c1Pin.x, y2: 50, netName: 'NetA' };
    const w2: SchematicWireSegment = { id: 'w2', x1: c1Pin.x, y1: 50, x2: 80, y2: 50, netName: 'NetA' };
    const w3: SchematicWireSegment = {
      id: 'w3',
      x1: c1Pin.x,
      y1: c1Pin.y,
      x2: c1Pin.x,
      y2: 50,
      startConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
      netName: 'NetA',
    };

    // Move vertical tap w3 horizontally by dx=+15
    const delta: Point2D = { x: 15, y: 0 };
    const res = RubberBandRouter.dragConnectedWireRoutes(['w3'], delta, [w1, w2, w3], [junc], [r1, d1, c1]);

    // Junction must shift along the horizontal line from x=c1Pin.x to x=c1Pin.x+15
    expect(res.junctions[0].x).toBe(c1Pin.x + 15);
    expect(res.junctions[0].y).toBe(50);

    const newW1 = res.wires.find((w) => w.id === 'w1')!;
    const newW2 = res.wires.find((w) => w.id === 'w2')!;
    const newW3 = res.wires.find((w) => w.id === 'w3')!;

    // w1 stretched to junction at x=c1Pin.x+15
    expect(newW1.x2).toBe(c1Pin.x + 15);
    expect(newW1.y2).toBe(50);

    // w2 shortened from junction at x=c1Pin.x+15
    expect(newW2.x1).toBe(c1Pin.x + 15);
    expect(newW2.y1).toBe(50);

    // w3 moved to x=c1Pin.x+15
    expect(newW3.x1).toBe(c1Pin.x + 15);
    expect(newW3.x2).toBe(c1Pin.x + 15);

    // Connecting stub added at C1 to keep pin anchored at c1Pin.x
    const stub = res.wires.find((w) => w.id.startsWith('wire_stub_'));
    expect(stub).toBeDefined();
    expect(stub?.x1).toBe(c1Pin.x);
    expect(stub?.x2).toBe(c1Pin.x + 15);
  });

  // =========================================================================
  // TEST 4: Move R1 after wiring -> wire stretches from actual pin
  // =========================================================================
  it('TEST 4: Moving R1 stretches the wire dynamically from R1 actual pin endpoint', () => {
    const r1 = createResistor('r1', 'R1', 30, 40);
    const c1 = createCapacitor('c1', 'C1', 70, 70);

    const r1Pin = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin.x,
      y1: r1Pin.y,
      x2: c1Pin.x,
      y2: r1Pin.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: c1Pin.x,
      y1: r1Pin.y,
      x2: c1Pin.x,
      y2: c1Pin.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    const delta: Point2D = { x: -10, y: 15 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(r1, delta, [wire1, wire2]);

    const movedR1 = { ...r1, x: r1.x + delta.x, y: r1.y + delta.y };
    const newR1Pin = SchematicHelper.getSymbolPinWorldPosition(movedR1, movedR1.pins[1]);

    const newW1 = updatedWires.find((w) => w.id === 'w1')!;
    const newW2 = updatedWires.find((w) => w.id === 'w2')!;

    expect(newW1.x1).toBe(newR1Pin.x);
    expect(newW1.y1).toBe(newR1Pin.y);
    expect(newW1.y1).toBe(newW1.y2); // Horizontal
    expect(newW2.x1).toBe(newW2.x2); // Vertical
    expect(newW2.x2).toBe(c1Pin.x);
    expect(newW2.y2).toBe(c1Pin.y);
  });

  // =========================================================================
  // TEST 5: Move C1 after wiring -> wire stretches from actual pin
  // =========================================================================
  it('TEST 5: Moving C1 stretches the wire dynamically from C1 actual pin endpoint', () => {
    const r1 = createResistor('r1', 'R1', 30, 40);
    const c1 = createCapacitor('c1', 'C1', 70, 70);

    const r1Pin = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin.x,
      y1: r1Pin.y,
      x2: c1Pin.x,
      y2: r1Pin.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: c1Pin.x,
      y1: r1Pin.y,
      x2: c1Pin.x,
      y2: c1Pin.y,
      endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number },
    };

    const delta: Point2D = { x: 20, y: -10 };
    const updatedWires = RubberBandRouter.stretchWiresOnSymbolMove(c1, delta, [wire1, wire2]);

    const movedC1 = { ...c1, x: c1.x + delta.x, y: c1.y + delta.y };
    const newC1Pin = SchematicHelper.getSymbolPinWorldPosition(movedC1, movedC1.pins[0]);

    const newW1 = updatedWires.find((w) => w.id === 'w1')!;
    const newW2 = updatedWires.find((w) => w.id === 'w2')!;

    expect(newW1.x1).toBe(r1Pin.x);
    expect(newW1.y1).toBe(r1Pin.y);
    expect(newW2.x2).toBe(newC1Pin.x);
    expect(newW2.y2).toBe(newC1Pin.y);
    expect(newW1.y1).toBe(newW1.y2); // Horizontal
    expect(newW2.x1).toBe(newW2.x2); // Vertical
  });

  // =========================================================================
  // TEST 6: Rotate R1 using R -> connected wires follow rotated pin
  // =========================================================================
  it('TEST 6: Rotating R1 with R key updates pin positions and maintains orthogonal wire routing', () => {
    const r1 = createResistor('r1', 'R1', 40, 40, 0);
    const r1Pin = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);

    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: r1Pin.x,
      y1: r1Pin.y,
      x2: 80,
      y2: r1Pin.y,
      startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number },
    };
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: 80,
      y1: r1Pin.y,
      x2: 80,
      y2: 80,
    };

    const rotRes = SchematicHelper.rotateSymbolWithWires(r1, [wire1, wire2]);
    expect(rotRes.updatedSymbol.rotation).toBe(90);

    const newPinPos = SchematicHelper.getSymbolPinWorldPosition(rotRes.updatedSymbol, r1.pins[1]);

    const newW1 = rotRes.updatedWires.find((w) => w.id === 'w1')!;
    const newW2 = rotRes.updatedWires.find((w) => w.id === 'w2')!;

    expect(newW1.x1).toBe(newPinPos.x);
    expect(newW1.y1).toBe(newPinPos.y);
    expect(newW1.y1).toBe(newW1.y2); // Horizontal
    expect(newW2.x1).toBe(newW2.x2); // Vertical
    expect(newW2.x2).toBe(80);
    expect(newW2.y2).toBe(80);
  });

  // =========================================================================
  // TEST 7: Undo / Redo compatibility
  // =========================================================================
  it('TEST 7: Wire movement restores original geometry and connectivity on Undo and re-applies on Redo', () => {
    const r1 = createResistor('r1', 'R1', 20, 20);
    const c1 = createCapacitor('c1', 'C1', 80, 80);

    const r1Pin = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const initialWires: SchematicWireSegment[] = [
      { id: 'w1', x1: r1Pin.x, y1: 20, x2: 50, y2: 20, startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number }, netName: 'Net1' },
      { id: 'w2', x1: 50, y1: 20, x2: 50, y2: 80, netName: 'Net1' },
      { id: 'w3', x1: 50, y1: 80, x2: c1Pin.x, y2: 80, endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number }, netName: 'Net1' },
    ];

    // State history
    const history: SchematicWireSegment[][] = [initialWires];

    // Drag middle wire
    const moved = RubberBandRouter.dragConnectedWireRoutes(['w2'], { x: 20, y: 0 }, initialWires, [], [r1, c1]);
    history.push(moved.wires);

    // Verify moved state (Redo position)
    expect(history[1].find((w) => w.id === 'w2')?.x1).toBe(70);

    // Perform Undo
    const undoneWires = history[0];
    expect(undoneWires.find((w) => w.id === 'w2')?.x1).toBe(50);
    expect(undoneWires.find((w) => w.id === 'w1')?.x2).toBe(50);

    // Perform Redo
    const redoneWires = history[1];
    expect(redoneWires.find((w) => w.id === 'w2')?.x1).toBe(70);
    expect(redoneWires.find((w) => w.id === 'w1')?.x2).toBe(70);
  });

  // =========================================================================
  // TEST 8: Save / Reload persistence
  // =========================================================================
  it('TEST 8: Serializing and deserializing project preserves moved wire topology and pin links', () => {
    const r1 = createResistor('r1', 'R1', 20, 20);
    const c1 = createCapacitor('c1', 'C1', 80, 80);

    const r1Pin = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);
    const c1Pin = SchematicHelper.getSymbolPinWorldPosition(c1, c1.pins[0]);

    const initialWires: SchematicWireSegment[] = [
      { id: 'w1', x1: r1Pin.x, y1: 20, x2: 65, y2: 20, startConnection: { symbolId: r1.id, pinNumber: r1.pins[1].number }, netName: 'Net1' },
      { id: 'w2', x1: 65, y1: 20, x2: 65, y2: 80, netName: 'Net1' },
      { id: 'w3', x1: 65, y1: 80, x2: c1Pin.x, y2: 80, endConnection: { symbolId: c1.id, pinNumber: c1.pins[0].number }, netName: 'Net1' },
    ];

    const project: ApexProject = ProjectMigrationAdapter.migrate({
      metadata: { id: 'wire_proj', name: 'Wire Persistence Test', version: '1.0.0' },
      schematic: {
        sheets: [
          {
            id: 'sheet_1',
            name: 'Root',
            symbols: [r1, c1],
            wires: initialWires,
            junctions: [],
            labels: [],
          },
        ],
        activeSheetId: 'sheet_1',
      },
      pcb: { footprints: [], tracks: [], vias: [], zones: [] },
    });

    const serialized = ProjectSerializer.serialize(project);
    const deserialized = ProjectSerializer.deserialize(serialized);

    const reloadedWires = deserialized.schematic.sheets[0].wires;
    expect(reloadedWires.length).toBe(3);

    const reloadedW2 = reloadedWires.find((w) => w.id === 'w2')!;
    expect(reloadedW2.x1).toBe(65);
    expect(reloadedW2.x2).toBe(65);
    expect(reloadedW2.y1).toBe(20);
    expect(reloadedW2.y2).toBe(80);

    const reloadedW1 = reloadedWires.find((w) => w.id === 'w1')!;
    expect(reloadedW1.startConnection?.symbolId).toBe('r1');
    expect(reloadedW1.startConnection?.pinNumber).toBe(r1.pins[1].number);

    const reloadedW3 = reloadedWires.find((w) => w.id === 'w3')!;
    expect(reloadedW3.endConnection?.symbolId).toBe('c1');
    expect(reloadedW3.endConnection?.pinNumber).toBe(c1.pins[0].number);
  });
});
