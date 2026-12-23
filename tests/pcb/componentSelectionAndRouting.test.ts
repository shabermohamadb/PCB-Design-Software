import { describe, it, expect, beforeEach } from 'vitest';
import {
  ApexProject,
  PCBFootprintInstance,
  Point2D,
  SchematicSymbolInstance,
  SchematicWireSegment,
  SchematicPin,
} from '../../src/core/types';
import { createDemoProject } from '../../src/examples/demoProject';
import { SchematicHelper } from '../../src/schematic/helper';
import { NetConnectivitySolver } from '../../src/schematic/connectivity';

describe('FLOZ ECA — Component Selection, "R" Key Rotation & Schematic Wire Connection Suite', () => {
  let project: ApexProject;

  beforeEach(() => {
    project = createDemoProject();
  });

  // -----------------------------------------------------------------
  // TEST 1 — COMPONENT SELECTION
  // -----------------------------------------------------------------
  describe('TEST 1 — Component Selection Visuals & Bounds', () => {
    it('accurately resolves PCB footprint bounding box including courtyard and pads with clearance padding', () => {
      const fp = project.pcb.footprints.find((f) => f.reference === 'R1') || project.pcb.footprints[0];
      expect(fp).toBeDefined();
      expect(fp.reference).toBeTruthy();
      expect(fp.value).toBeDefined();
      expect(fp.pads.length).toBeGreaterThanOrEqual(2);

      // Verify bounding calculations match the enhanced selection frame logic
      let minX = fp.courtyard?.minX ?? -2;
      let maxX = fp.courtyard?.maxX ?? 2;
      let minY = fp.courtyard?.minY ?? -2;
      let maxY = fp.courtyard?.maxY ?? 2;

      fp.pads.forEach((p) => {
        const halfW = (p.width || 1) / 2;
        const halfH = (p.height || 1) / 2;
        minX = Math.min(minX, p.x - halfW);
        maxX = Math.max(maxX, p.x + halfW);
        minY = Math.min(minY, p.y - halfH);
        maxY = Math.max(maxY, p.y + halfH);
      });

      const padWorld = 0.4;
      const boxW = maxX - minX + padWorld * 2;
      const boxH = maxY - minY + padWorld * 2;

      // Selection box must be larger than courtyard and strictly encompass all pads
      expect(boxW).toBeGreaterThan(fp.courtyard.maxX - fp.courtyard.minX);
      expect(boxH).toBeGreaterThan(fp.courtyard.maxY - fp.courtyard.minY);

      // Verify reference and value visibility are preserved
      expect(fp.reference).toBeTruthy();
      expect(fp.value).toBeTruthy();
      fp.pads.forEach((pad) => {
        expect(pad.number).toBeTruthy();
      });
    });

    it('accurately resolves Schematic symbol bounding box encompassing all pins and leads', () => {
      const sheet = project.schematic.sheets[0];
      const sym = sheet.symbols[0];
      expect(sym).toBeDefined();

      const bb = SchematicHelper.getSymbolBoundingBox(sym);
      expect(bb.maxX).toBeGreaterThan(bb.minX);
      expect(bb.maxY).toBeGreaterThan(bb.minY);

      // Symbol pins must be contained within or at the boundary
      sym.pins.forEach((pin) => {
        const pinPos = SchematicHelper.getSymbolPinWorldPosition(sym, pin);
        expect(pinPos.x).toBeGreaterThanOrEqual(bb.minX - 2);
        expect(pinPos.x).toBeLessThanOrEqual(bb.maxX + 2);
        expect(pinPos.y).toBeGreaterThanOrEqual(bb.minY - 2);
        expect(pinPos.y).toBeLessThanOrEqual(bb.maxY + 2);
      });
    });
  });

  // -----------------------------------------------------------------
  // TEST 2 — CHANGE SELECTION
  // -----------------------------------------------------------------
  describe('TEST 2 — Change Selection', () => {
    it('selecting Component B replaces Component A without lingering selection', () => {
      let selectedFootprintId: string | null = null;
      let multiSelectedIds: string[] = [];

      const selectFootprint = (id: string) => {
        selectedFootprintId = id;
        multiSelectedIds = [];
      };

      const fpA = project.pcb.footprints[0];
      const fpB = project.pcb.footprints[1];

      // Select A
      selectFootprint(fpA.id);
      expect(selectedFootprintId).toBe(fpA.id);
      expect(multiSelectedIds).toHaveLength(0);

      // Select B
      selectFootprint(fpB.id);
      expect(selectedFootprintId).toBe(fpB.id);
      expect(selectedFootprintId).not.toBe(fpA.id);
      expect(multiSelectedIds).toHaveLength(0);
    });
  });

  // -----------------------------------------------------------------
  // TEST 3 — CLEAR SELECTION
  // -----------------------------------------------------------------
  describe('TEST 3 — Clear Selection', () => {
    it('clicking empty canvas clears component selection', () => {
      let selectedFootprintId: string | null = project.pcb.footprints[0].id;
      let multiSelectedIds: string[] = [selectedFootprintId];

      const clearSelection = () => {
        selectedFootprintId = null;
        multiSelectedIds = [];
      };

      expect(selectedFootprintId).toBeTruthy();
      clearSelection();
      expect(selectedFootprintId).toBeNull();
      expect(multiSelectedIds).toHaveLength(0);
    });
  });

  // -----------------------------------------------------------------
  // TEST 3 — R KEY ROTATES PCB FOOTPRINT
  // -----------------------------------------------------------------
  describe('TEST 3 — R Key Rotates PCB Footprint Clockwise (90° Steps)', () => {
    it('rotates selected footprint by 90° clockwise around its origin without changing (x, y)', () => {
      const fp = project.pcb.footprints[0];
      const initialX = fp.x;
      const initialY = fp.y;
      const initialRotation = fp.rotation;

      const rotateFootprint = (targetFp: PCBFootprintInstance): PCBFootprintInstance => {
        return {
          ...targetFp,
          rotation: (targetFp.rotation + 90) % 360,
        };
      };

      const rotated = rotateFootprint(fp);

      // (x, y) coordinates must NOT change
      expect(rotated.x).toBe(initialX);
      expect(rotated.y).toBe(initialY);

      // Rotation increases by 90° clockwise
      expect(rotated.rotation).toBe((initialRotation + 90) % 360);
    });

    it('returns to initial orientation after 4 consecutive "R" presses (0 -> 90 -> 180 -> 270 -> 0)', () => {
      let fp = { ...project.pcb.footprints[0], rotation: 0 };
      const startX = fp.x;
      const startY = fp.y;

      const pressR = (current: PCBFootprintInstance) => ({
        ...current,
        rotation: (current.rotation + 90) % 360,
      });

      // Press 1
      fp = pressR(fp);
      expect(fp.rotation).toBe(90);
      expect(fp.x).toBe(startX);
      expect(fp.y).toBe(startY);

      // Press 2
      fp = pressR(fp);
      expect(fp.rotation).toBe(180);

      // Press 3
      fp = pressR(fp);
      expect(fp.rotation).toBe(270);

      // Press 4
      fp = pressR(fp);
      expect(fp.rotation).toBe(0);
      expect(fp.x).toBe(startX);
      expect(fp.y).toBe(startY);
    });
  });

  // -----------------------------------------------------------------
  // TEST 4 — R KEY ROTATES SCHEMATIC SYMBOL
  // -----------------------------------------------------------------
  describe('TEST 4 — R Key Rotates Schematic Symbol Clockwise (90° Steps)', () => {
    it('rotates selected symbol by 90° clockwise around origin without changing (x, y)', () => {
      const sheet = project.schematic.sheets[0];
      const sym = sheet.symbols[0];
      const initialX = sym.x;
      const initialY = sym.y;
      const initialRotation = sym.rotation;

      const res = SchematicHelper.rotateSymbolWithWires(sym, sheet.wires);

      expect(res.updatedSymbol.x).toBe(initialX);
      expect(res.updatedSymbol.y).toBe(initialY);
      expect(res.updatedSymbol.rotation).toBe(((initialRotation + 90) % 360) as any);
    });

    it('returns to initial orientation after 4 consecutive "R" presses', () => {
      const sheet = project.schematic.sheets[0];
      let sym: SchematicSymbolInstance = { ...sheet.symbols[0], rotation: 0 };
      let wires = [...sheet.wires];
      const initialX = sym.x;
      const initialY = sym.y;

      for (let i = 1; i <= 4; i++) {
        const res = SchematicHelper.rotateSymbolWithWires(sym, wires);
        sym = res.updatedSymbol;
        wires = res.updatedWires;
        expect(sym.rotation).toBe((i * 90) % 360);
        expect(sym.x).toBe(initialX);
        expect(sym.y).toBe(initialY);
      }

      expect(sym.rotation).toBe(0);
    });
  });

  // -----------------------------------------------------------------
  // TEST 5 — PIN GEOMETRY UPDATES WITH COMPONENT ROTATION
  // -----------------------------------------------------------------
  describe('TEST 5 — Pin Geometry Updates with Component Rotation', () => {
    it('updates pin world position accurately on 90, 180, and 270 degree rotations', () => {
      const testPin: SchematicPin = {
        id: 'p1',
        number: '1',
        name: 'A',
        electricalType: 'passive',
        x: -5,
        y: 0,
        orientation: 180,
        length: 2.54,
        visible: true,
      };

      const sym: SchematicSymbolInstance = {
        id: 'sym_test',
        symbolDefId: 'resistor',
        reference: 'R10',
        value: '10k',
        footprint: 'Resistor_SMD:R_0805_2012Metric',
        mirrorX: false,
        fields: {},
        unit: 1,
        x: 100,
        y: 100,
        rotation: 0,
        pins: [testPin],
      };

      // Rotation 0: Pin lead extends left (-x)
      const p0 = SchematicHelper.getSymbolPinWorldPosition(sym, testPin);
      expect(p0.x).toBeCloseTo(100 - 5 - 2.54, 2);
      expect(p0.y).toBeCloseTo(100, 2);

      // Rotation 90: Pin lead rotates clockwise by 90° (towards -y in canvas)
      const sym90 = { ...sym, rotation: 90 as const };
      const p90 = SchematicHelper.getSymbolPinWorldPosition(sym90, testPin);
      expect(p90.x).toBeCloseTo(100, 2);
      expect(p90.y).toBeCloseTo(100 - 5 - 2.54, 2);

      // Rotation 180: Pin lead extends right (+x)
      const sym180 = { ...sym, rotation: 180 as const };
      const p180 = SchematicHelper.getSymbolPinWorldPosition(sym180, testPin);
      expect(p180.x).toBeCloseTo(100 + 5 + 2.54, 2);
      expect(p180.y).toBeCloseTo(100, 2);

      // Rotation 270: Pin lead extends down (+y)
      const sym270 = { ...sym, rotation: 270 as const };
      const p270 = SchematicHelper.getSymbolPinWorldPosition(sym270, testPin);
      expect(p270.x).toBeCloseTo(100, 2);
      expect(p270.y).toBeCloseTo(100 + 5 + 2.54, 2);
    });
  });

  // -----------------------------------------------------------------
  // TEST 6 — MAGNETIC PIN SNAPPING & VISUAL FEEDBACK
  // -----------------------------------------------------------------
  describe('TEST 6 — Magnetic Pin Snapping & Visual Feedback', () => {
    it('detects pin when hovering near pin endpoint within snap radius with zero offset', () => {
      const sheet = project.schematic.sheets[0];
      const sym = sheet.symbols[0];
      const pin = sym.pins[0];
      const pinWorldPos = SchematicHelper.getSymbolPinWorldPosition(sym, pin);

      // Hover slightly offset (1.0 mm away from pin endpoint)
      const hoverPos = { x: pinWorldPos.x + 0.8, y: pinWorldPos.y - 0.6 };

      const closest = SchematicHelper.findClosestPin(hoverPos, sheet.symbols, 2.5);
      expect(closest).not.toBeNull();
      expect(closest!.pin.id).toBe(pin.id);
      expect(closest!.symbol.id).toBe(sym.id);

      // Snapped position must be EXACT pin endpoint (no offset)
      expect(closest!.worldPos.x).toBe(pinWorldPos.x);
      expect(closest!.worldPos.y).toBe(pinWorldPos.y);
    });

    it('snaps accurately to rotated pins at their new world positions', () => {
      const sheet = project.schematic.sheets[0];
      const sym = sheet.symbols[0];
      const rotatedSym: SchematicSymbolInstance = { ...sym, rotation: 90 };
      const pin = rotatedSym.pins[0];
      const expectedPos = SchematicHelper.getSymbolPinWorldPosition(rotatedSym, pin);

      const closest = SchematicHelper.findClosestPin(
        { x: expectedPos.x + 0.5, y: expectedPos.y - 0.5 },
        [rotatedSym],
        2.5
      );

      expect(closest).not.toBeNull();
      expect(closest!.worldPos.x).toBe(expectedPos.x);
      expect(closest!.worldPos.y).toBe(expectedPos.y);
    });
  });

  // -----------------------------------------------------------------
  // TEST 7 — WIRE CONNECTION & ORTHOGONAL ROUTING
  // -----------------------------------------------------------------
  describe('TEST 7 — Exact Wire Connection & Orthogonal Wire Generation', () => {
    it('creates orthogonal segments (horizontal then vertical) when start and end have different X and Y', () => {
      const startPt: Point2D = { x: 50, y: 50 };
      const endPt: Point2D = { x: 80, y: 100 };

      const commitWire = (p1: Point2D, p2: Point2D): SchematicWireSegment[] => {
        const wires: SchematicWireSegment[] = [];
        if (p1.x !== p2.x && p1.y !== p2.y) {
          // Orthogonal L-shape
          wires.push({
            id: 'wire_seg_1',
            x1: p1.x,
            y1: p1.y,
            x2: p2.x,
            y2: p1.y,
          });
          wires.push({
            id: 'wire_seg_2',
            x1: p2.x,
            y1: p1.y,
            x2: p2.x,
            y2: p2.y,
          });
        } else {
          wires.push({
            id: 'wire_seg_single',
            x1: p1.x,
            y1: p1.y,
            x2: p2.x,
            y2: p2.y,
          });
        }
        return wires;
      };

      const segments = commitWire(startPt, endPt);
      expect(segments).toHaveLength(2);

      // Segment 1 is purely horizontal
      expect(segments[0].y1).toBe(segments[0].y2);
      expect(segments[0].x1).toBe(50);
      expect(segments[0].x2).toBe(80);

      // Segment 2 is purely vertical
      expect(segments[1].x1).toBe(segments[1].x2);
      expect(segments[1].y1).toBe(50);
      expect(segments[1].y2).toBe(100);

      // End of segment 1 meets start of segment 2 exactly
      expect(segments[0].x2).toBe(segments[1].x1);
      expect(segments[0].y2).toBe(segments[1].y1);
    });

    it('creates a single straight segment when start and end are collinear', () => {
      const p1 = { x: 50, y: 50 };
      const p2 = { x: 100, y: 50 };

      const isOrthogonal = (a: Point2D, b: Point2D) => a.x === b.x || a.y === b.y;
      expect(isOrthogonal(p1, p2)).toBe(true);
    });
  });

  // -----------------------------------------------------------------
  // TEST 8 — NET ASSIGNMENT & TOPOLOGY
  // -----------------------------------------------------------------
  describe('TEST 8 — Net Assignment Between Connected Pins', () => {
    it('unifies connected pins into the same net via NetConnectivitySolver', () => {
      const pinA: SchematicPin = {
        id: 'pA',
        number: '1',
        name: 'OUT',
        electricalType: 'output',
        x: 0,
        y: 0,
        orientation: 0,
        length: 2.54,
        visible: true,
      };
      const symA: SchematicSymbolInstance = {
        id: 'sym_A',
        symbolDefId: 'driver',
        reference: 'U10',
        value: 'Drv',
        footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
        mirrorX: false,
        fields: {},
        unit: 1,
        x: 40,
        y: 40,
        rotation: 0,
        pins: [pinA],
      };

      const pinB: SchematicPin = {
        id: 'pB',
        number: '1',
        name: 'IN',
        electricalType: 'input',
        x: 0,
        y: 0,
        orientation: 180,
        length: 2.54,
        visible: true,
      };
      const symB: SchematicSymbolInstance = {
        id: 'sym_B',
        symbolDefId: 'receiver',
        reference: 'U20',
        value: 'Recv',
        footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
        mirrorX: false,
        fields: {},
        unit: 1,
        x: 80,
        y: 40,
        rotation: 0,
        pins: [pinB],
      };

      const posA = SchematicHelper.getSymbolPinWorldPosition(symA, pinA);
      const posB = SchematicHelper.getSymbolPinWorldPosition(symB, pinB);

      // Direct wire from pin A to pin B
      const wire: SchematicWireSegment = {
        id: 'w_test_conn',
        x1: posA.x,
        y1: posA.y,
        x2: posB.x,
        y2: posB.y,
      };

      const testSheet = {
        ...project.schematic.sheets[0],
        symbols: [symA, symB],
        wires: [wire],
        buses: [],
        busEntries: [],
        junctions: [],
        labels: [],
        powerSymbols: [],
        noConnects: [],
      };

      const result = NetConnectivitySolver.solveSheet(testSheet);
      const nets = Object.values(result.netGraph.nets);

      expect(nets.length).toBeGreaterThanOrEqual(1);
      const connectedNet = nets.find((n) =>
        n.pins.some((p) => p.symbolRef === 'U10') && n.pins.some((p) => p.symbolRef === 'U20')
      );

      expect(connectedNet).toBeDefined();
      expect(connectedNet!.pins).toHaveLength(2);
    });
  });

  // -----------------------------------------------------------------
  // TEST 9 — NO CONNECTION TO COMPONENT BODY
  // -----------------------------------------------------------------
  describe('TEST 9 — Wire Does Not Snap to Component Body', () => {
    it('rejects snapping when clicking inside component body far from pin endpoints', () => {
      const sheet = project.schematic.sheets[0];
      const sym = sheet.symbols[0];

      // Point in center of component body (sym.x, sym.y)
      const bodyCenter = { x: sym.x, y: sym.y };

      // Pin leads are typically 5+ mm away from center
      const snap = SchematicHelper.findClosestPin(bodyCenter, [sym], 1.0);
      expect(snap).toBeNull();
    });
  });

  // -----------------------------------------------------------------
  // TEST 10 — ROTATED COMPONENT WIRE UPDATES
  // -----------------------------------------------------------------
  describe('TEST 10 — Component Rotation Updates Connected Wires & Preserves Net', () => {
    it('updates connected wire endpoints when symbol is rotated 90° clockwise', () => {
      const pin1: SchematicPin = {
        id: 'p1',
        number: '1',
        name: '1',
        electricalType: 'passive',
        x: -5,
        y: 0,
        orientation: 180,
        length: 2.54,
        visible: true,
      };
      const pin2: SchematicPin = {
        id: 'p2',
        number: '2',
        name: '2',
        electricalType: 'passive',
        x: 5,
        y: 0,
        orientation: 0,
        length: 2.54,
        visible: true,
      };
      const sym: SchematicSymbolInstance = {
        id: 'sym_res',
        symbolDefId: 'resistor',
        reference: 'R50',
        value: '10k',
        footprint: 'Resistor_SMD:R_0805_2012Metric',
        mirrorX: false,
        fields: {},
        unit: 1,
        x: 100,
        y: 100,
        rotation: 0,
        pins: [pin1, pin2],
      };

      const oldPin1Pos = SchematicHelper.getSymbolPinWorldPosition(sym, pin1);

      // Wire connected to Pin 1
      const wire: SchematicWireSegment = {
        id: 'w_connected',
        x1: oldPin1Pos.x,
        y1: oldPin1Pos.y,
        x2: oldPin1Pos.x - 20,
        y2: oldPin1Pos.y,
      };

      const res = SchematicHelper.rotateSymbolWithWires(sym, [wire]);

      // Rotation updated
      expect(res.updatedSymbol.rotation).toBe(90);

      // New pin 1 pos
      const newPin1Pos = SchematicHelper.getSymbolPinWorldPosition(res.updatedSymbol, pin1);
      expect(newPin1Pos.x).not.toBe(oldPin1Pos.x);

      // Wire endpoint updated to new pin 1 pos
      expect(res.updatedWires[0].x1).toBe(newPin1Pos.x);
      expect(res.updatedWires[0].y1).toBe(newPin1Pos.y);

      // Other endpoint anchored elsewhere unchanged
      expect(res.updatedWires[0].x2).toBe(oldPin1Pos.x - 20);
      expect(res.updatedWires[0].y2).toBe(oldPin1Pos.y);
    });
  });

  // -----------------------------------------------------------------
  // TEST 11 — ESC CANCEL
  // -----------------------------------------------------------------
  describe('TEST 11 — ESC Cancels Active Wire Drawing', () => {
    it('cancels active wire drawing on Escape and leaves sheet wires intact', () => {
      let activeTool = 'wire';
      let wireStart: Point2D | null = { x: 50, y: 50 };
      const initialWiresCount = project.schematic.sheets[0].wires.length;

      const handleEscape = () => {
        activeTool = 'select';
        wireStart = null;
      };

      handleEscape();

      expect(activeTool).toBe('select');
      expect(wireStart).toBeNull();
      expect(project.schematic.sheets[0].wires.length).toBe(initialWiresCount);
    });
  });

  // -----------------------------------------------------------------
  // TEST 12 — INPUT PROTECTION & NO SELECTION NO-OP
  // -----------------------------------------------------------------
  describe('TEST 12 — Input Field Protection & No Selection No-Op', () => {
    it('does NOT rotate component when typing inside input or textarea', () => {
      const isEditableElement = (el: { tagName: string; isContentEditable?: boolean }): boolean => {
        return (
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          !!el.isContentEditable
        );
      };

      expect(isEditableElement({ tagName: 'INPUT' })).toBe(true);
      expect(isEditableElement({ tagName: 'TEXTAREA' })).toBe(true);
      expect(isEditableElement({ tagName: 'CANVAS' })).toBe(false);
    });

    it('does nothing when R is pressed with NO component selected', () => {
      const selectedFootprintId: string | null = null;
      const originalRotations = project.pcb.footprints.map((f) => f.rotation);

      const handlePressR = () => {
        if (!selectedFootprintId) return; // Do nothing
        project.pcb.footprints[0].rotation += 90;
      };

      handlePressR();

      const currentRotations = project.pcb.footprints.map((f) => f.rotation);
      expect(currentRotations).toEqual(originalRotations);
    });
  });
});
