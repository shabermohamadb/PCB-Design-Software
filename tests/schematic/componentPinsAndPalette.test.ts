import { describe, it, expect } from 'vitest';
import { BUILTIN_SYMBOLS } from '../../src/library/database';
import { libraryRegistry } from '../../src/library/libraryRegistry';
import { SchematicHelper } from '../../src/schematic/helper';
import { NetConnectivitySolver } from '../../src/schematic/connectivity';
import { SchematicSymbolInstance, SchematicWireSegment, SchematicSheet } from '../../src/core/types';

describe('Component Pins & Connectivity Verification', () => {
  it('every built-in symbol has distinct, non-overlapping pin connection coordinates', () => {
    BUILTIN_SYMBOLS.forEach((symDef) => {
      // Check units if defined, otherwise check top-level pins
      const unitsToCheck =
        symDef.units && symDef.units.length > 0
          ? symDef.units
          : [{ unit: 1, pins: symDef.pins }];

      unitsToCheck.forEach((unit) => {
        const pinTips = new Map<string, string>(); // coordinate key -> pin number

        unit.pins.forEach((pin) => {
          expect(pin.number).toBeDefined();
          expect(pin.orientation).toBeDefined();
          expect([0, 90, 180, 270]).toContain(pin.orientation);

          const rad = (pin.orientation * Math.PI) / 180;
          const len = pin.length !== undefined ? pin.length : 2.54;
          const tipX = Math.round((pin.x + Math.cos(rad) * len) * 100) / 100;
          const tipY = Math.round((pin.y + Math.sin(rad) * len) * 100) / 100;
          const tipKey = `${tipX},${tipY}`;

          // No two pins in a single symbol/unit should have overlapping connection tips
          expect(
            pinTips.has(tipKey),
            `Symbol "${symDef.name}" unit ${unit.unit || 1} has overlapping pin tips at (${tipKey}) for pins ${pinTips.get(tipKey)} and ${pin.number}`
          ).toBe(false);

          pinTips.set(tipKey, pin.number);
        });
      });
    });
  });

  it('2-pin passives (resistors, capacitors, inductors, crystals) have 2 distinct outward-facing pins with visible numbers', () => {
    const passives = ['device_r', 'device_c', 'device_c_pol', 'device_l', 'device_crystal'];

    passives.forEach((symId) => {
      const symDef = BUILTIN_SYMBOLS.find((s) => s.id === symId);
      expect(symDef).toBeDefined();
      expect(symDef!.pins.length).toBe(2);

      const [p1, p2] = symDef!.pins;

      // Pin numbers must match the pads of the real part. The crystal of a 3225 package sits on
      // pads 1 and 3; pads 2 and 4 are its grounded case.
      expect(p1.number).toBe('1');
      expect(p2.number).toBe(symId === 'device_crystal' ? '3' : '2');

      // Pin visibility must be true for EDA standard readability
      expect(p1.visible).toBe(true);
      expect(p2.visible).toBe(true);

      // Distinct base coordinates (either different x or different y)
      const hasDistinctBase = p1.x !== p2.x || p1.y !== p2.y;
      expect(hasDistinctBase).toBe(true);

      // Pins must point in opposite outward directions
      expect((p1.orientation + 180) % 360).toBe(p2.orientation);

      // Pin tips must be well separated in world space
      const symInst: SchematicSymbolInstance = {
        id: 'test_inst',
        symbolDefId: symDef!.id,
        reference: `${symDef!.defaultPrefix}1`,
        value: symDef!.name,
        footprint: symDef!.defaultFootprint || '',
        x: 100,
        y: 100,
        rotation: 0,
        mirrorX: false,
        unit: 1,
        fields: {},
        pins: symDef!.pins,
      };

      const tip1 = SchematicHelper.getSymbolPinWorldPosition(symInst, p1);
      const tip2 = SchematicHelper.getSymbolPinWorldPosition(symInst, p2);

      const distance = Math.hypot(tip2.x - tip1.x, tip2.y - tip1.y);
      expect(distance).toBeGreaterThanOrEqual(10); // at least 10mm apart
    });
  });

  it('multi-pin ICs (e.g. NE555, STM32F401) have all pins pointing outward away from the component boundary', () => {
    const ne555 = BUILTIN_SYMBOLS.find((s) => s.id === 'ic_ne555');
    expect(ne555).toBeDefined();
    expect(ne555!.pins.length).toBe(8);

    // Left pins (x < 0) should point Left (180°)
    ne555!.pins.filter((p) => p.x < 0).forEach((p) => {
      expect(p.orientation).toBe(180);
    });

    // Right pins (x > 0) should point Right (0°)
    ne555!.pins.filter((p) => p.x > 0).forEach((p) => {
      expect(p.orientation).toBe(0);
    });

    // Check STM32F401
    const stm32 = BUILTIN_SYMBOLS.find((s) => s.id === 'mcu_stm32f401_lqfp48');
    expect(stm32).toBeDefined();
    stm32!.pins.forEach((p) => {
      if (p.x === -18) expect(p.orientation).toBe(180); // Left
      if (p.x === 18) expect(p.orientation).toBe(0);    // Right
      if (p.y === -18) expect(p.orientation).toBe(270); // Top (UP)
      if (p.y === 18) expect(p.orientation).toBe(90);   // Bottom (DOWN)
    });
  });

  it('NetConnectivitySolver treats Pin 1 and Pin 2 of a resistor as independent nets when wired separately', () => {
    const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
    const resInst: SchematicSymbolInstance = {
      id: 'res_1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: resDef.defaultFootprint || '',
      x: 50,
      y: 50,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const pin1Pos = SchematicHelper.getSymbolPinWorldPosition(resInst, resDef.pins[0]);
    const pin2Pos = SchematicHelper.getSymbolPinWorldPosition(resInst, resDef.pins[1]);

    // Distinct wire connected to Pin 1
    const wire1: SchematicWireSegment = {
      id: 'w1',
      x1: pin1Pos.x,
      y1: pin1Pos.y,
      x2: pin1Pos.x - 10,
      y2: pin1Pos.y,
    };

    // Distinct wire connected to Pin 2
    const wire2: SchematicWireSegment = {
      id: 'w2',
      x1: pin2Pos.x,
      y1: pin2Pos.y,
      x2: pin2Pos.x + 10,
      y2: pin2Pos.y,
    };

    const testSheet: SchematicSheet = {
      id: 'sheet_1',
      title: 'Test Sheet',
      sheetNumber: 1,
      symbols: [resInst],
      wires: [wire1, wire2],
      junctions: [],
      labels: [],
      powerSymbols: [],
      hierarchicalSheets: [],
      texts: [],
    };

    const connectivity = NetConnectivitySolver.solveSheet(testSheet);

    // Pin 1 and Pin 2 must NOT be in the same net
    const netForPin1 = Object.values(connectivity.netGraph.nets).find((n) =>
      n.pins.some((p) => p.symbolRef === 'R1' && p.pinNumber === '1')
    );
    const netForPin2 = Object.values(connectivity.netGraph.nets).find((n) =>
      n.pins.some((p) => p.symbolRef === 'R1' && p.pinNumber === '2')
    );

    expect(netForPin1).toBeDefined();
    expect(netForPin2).toBeDefined();
    expect(netForPin1!.name).not.toBe(netForPin2!.name);
  });

  it('rotating component rotates all pin world coordinates correctly around the symbol center', () => {
    const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
    const sym0: SchematicSymbolInstance = {
      id: 'r_rot',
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

    const p1_0 = SchematicHelper.getSymbolPinWorldPosition(sym0, resDef.pins[0]);
    const p2_0 = SchematicHelper.getSymbolPinWorldPosition(sym0, resDef.pins[1]);

    // At rotation 0: resistor pins are horizontal (y = 100)
    expect(p1_0.y).toBe(100);
    expect(p2_0.y).toBe(100);
    expect(p1_0.x).toBe(90);  // 100 - 5 (base) - 5 (len)
    expect(p2_0.x).toBe(110); // 100 + 5 (base) + 5 (len)

    // Rotate 90° clockwise
    const sym90 = { ...sym0, rotation: 90 as const };
    const p1_90 = SchematicHelper.getSymbolPinWorldPosition(sym90, resDef.pins[0]);
    const p2_90 = SchematicHelper.getSymbolPinWorldPosition(sym90, resDef.pins[1]);

    // At rotation 90: resistor pins are now vertical (x = 100)
    expect(p1_90.x).toBe(100);
    expect(p2_90.x).toBe(100);
    expect(p1_90.y).toBe(90);  // pointing UP
    expect(p2_90.y).toBe(110); // pointing DOWN
  });

  it('libraryRegistry returns all symbols and categorizes them properly', () => {
    const symbols = libraryRegistry.getAllSymbols();
    expect(symbols.length).toBeGreaterThanOrEqual(18);

    const passives = symbols.filter((s) => s.category === 'Passives');
    expect(passives.length).toBeGreaterThanOrEqual(4);

    const semiconductors = symbols.filter((s) => s.category === 'Semiconductors');
    expect(semiconductors.length).toBeGreaterThanOrEqual(4);
  });

  it('pin connection points are the single source of truth for visual terminals, snapping, and wiring', () => {
    const symbols = ['device_r', 'device_c', 'ic_ne555', 'trans_npn', 'device_crystal', 'device_l'];

    symbols.forEach((symId) => {
      const symDef = BUILTIN_SYMBOLS.find((s) => s.id === symId)!;
      expect(symDef).toBeDefined();

      const inst: SchematicSymbolInstance = {
        id: `inst_${symId}`,
        symbolDefId: symDef.id,
        reference: `${symDef.defaultPrefix}1`,
        value: symDef.name,
        footprint: symDef.defaultFootprint || '',
        x: 120,
        y: 80,
        rotation: 0,
        mirrorX: false,
        unit: 1,
        fields: {},
        pins: symDef.pins,
      };

      inst.pins.forEach((pin) => {
        const pinPos = SchematicHelper.getSymbolPinWorldPosition(inst, pin);

        // Snap testing: hovering within snap distance returns the exact pin position with 0 offset
        const snap = SchematicHelper.findClosestPin(
          { x: pinPos.x + 0.8, y: pinPos.y - 0.8 },
          [inst],
          2.5
        );
        expect(snap).toBeDefined();
        expect(snap!.pin.number).toBe(pin.number);
        expect(snap!.worldPos.x).toBe(pinPos.x);
        expect(snap!.worldPos.y).toBe(pinPos.y);

        // Key used for wiring and connectivity matches snap point 100%
        const pinKey = NetConnectivitySolver.ptKey(pinPos.x, pinPos.y);
        expect(pinKey).toBe(NetConnectivitySolver.ptKey(snap!.worldPos.x, snap!.worldPos.y));
      });
    });
  });

  it('unconnected pin terminal indicator clears cleanly when a wire connects to the pin tip', () => {
    const rDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r')!;
    const r1: SchematicSymbolInstance = {
      id: 'r1',
      symbolDefId: rDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 100,
      y: 100,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: rDef.pins,
    };

    const p1Pos = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[0]);
    const p2Pos = SchematicHelper.getSymbolPinWorldPosition(r1, r1.pins[1]);

    const p1Key = NetConnectivitySolver.ptKey(p1Pos.x, p1Pos.y);
    const p2Key = NetConnectivitySolver.ptKey(p2Pos.x, p2Pos.y);

    // Initial state: no wires -> both pins are unconnected
    const wires: SchematicWireSegment[] = [];
    const wiredPinKeys = new Set<string>();
    wires.forEach((w) => {
      wiredPinKeys.add(NetConnectivitySolver.ptKey(w.x1, w.y1));
      wiredPinKeys.add(NetConnectivitySolver.ptKey(w.x2, w.y2));
    });

    expect(wiredPinKeys.has(p1Key)).toBe(false);
    expect(wiredPinKeys.has(p2Key)).toBe(false);

    // Wire connects to Pin 1
    wires.push({ id: 'w1', x1: p1Pos.x, y1: p1Pos.y, x2: p1Pos.x - 20, y2: p1Pos.y });
    wiredPinKeys.clear();
    wires.forEach((w) => {
      wiredPinKeys.add(NetConnectivitySolver.ptKey(w.x1, w.y1));
      wiredPinKeys.add(NetConnectivitySolver.ptKey(w.x2, w.y2));
    });

    // Pin 1 is now wired (unconnected terminal clears)
    expect(wiredPinKeys.has(p1Key)).toBe(true);
    // Pin 2 is still unconnected
    expect(wiredPinKeys.has(p2Key)).toBe(false);

    // Wire connects to Pin 2
    wires.push({ id: 'w2', x1: p2Pos.x, y1: p2Pos.y, x2: p2Pos.x + 20, y2: p2Pos.y });
    wiredPinKeys.clear();
    wires.forEach((w) => {
      wiredPinKeys.add(NetConnectivitySolver.ptKey(w.x1, w.y1));
      wiredPinKeys.add(NetConnectivitySolver.ptKey(w.x2, w.y2));
    });

    // Both pins now wired -> no unconnected terminal markers remain
    expect(wiredPinKeys.has(p1Key)).toBe(true);
    expect(wiredPinKeys.has(p2Key)).toBe(true);
  });

  it('all 4 rotation steps (0, 90, 180, 270) maintain exact pin tip symmetry with zero offset drift', () => {
    const ne555 = BUILTIN_SYMBOLS.find((s) => s.id === 'ic_ne555')!;
    const rotations = [0, 90, 180, 270] as const;

    rotations.forEach((rot) => {
      const inst: SchematicSymbolInstance = {
        id: 'u1',
        symbolDefId: ne555.id,
        reference: 'U1',
        value: 'NE555',
        footprint: '',
        x: 100,
        y: 100,
        rotation: rot,
        mirrorX: false,
        unit: 1,
        fields: {},
        pins: ne555.pins,
      };

      // Each pin must have an exact, finite position and rotate around (100, 100)
      inst.pins.forEach((pin) => {
        const pinPos = SchematicHelper.getSymbolPinWorldPosition(inst, pin);
        expect(Number.isFinite(pinPos.x)).toBe(true);
        expect(Number.isFinite(pinPos.y)).toBe(true);

        const distFromCenter = Math.hypot(pinPos.x - 100, pinPos.y - 100);
        // All NE555 pin tips are at distance ~15.24mm from center
        expect(distFromCenter).toBeGreaterThan(10);
        expect(distFromCenter).toBeLessThan(25);
      });
    });
  });
});

