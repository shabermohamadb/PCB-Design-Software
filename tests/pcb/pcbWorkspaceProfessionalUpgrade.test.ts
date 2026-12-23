/**
 * FLOZ ECA - Professional PCB Layout Workspace Upgrade Verification Suite
 * Tests footprint data integrity, on-board automatic placement, mounting holes,
 * dynamic copper track attachment on move and rotate, layer switching, and 3D compatibility.
 */

import { padNumbersForPin } from '../../src/core/pcb/pinMapping';
import { describe, it, expect } from 'vitest';
import { FootprintSynthesizer } from '../../src/pcb/footprintSynthesizer';
import { AutoPlacer } from '../../src/pcb/autoPlacer';
import { PCBTrackAttachmentHelper } from '../../src/pcb/trackAttachmentHelper';
import { ECOEngine } from '../../src/sync/ecoEngine';
import { createDemoProject } from '../../src/examples/demoProject';
import {
  SchematicSymbolInstance,
  ApexProject,
  PCBTrackSegment,
  PCBFootprintInstance,
  Point2D,
} from '../../src/core/types';

describe('Professional PCB Layout Workspace Upgrade', () => {
  const createMockSymbol = (
    ref: string,
    val: string,
    pinNumbers: string[],
    footprint = ''
  ): SchematicSymbolInstance => ({
    id: `sym_${ref.toLowerCase()}`,
    symbolDefId: `def_${ref.toLowerCase()}`,
    reference: ref,
    value: val,
    footprint,
    x: 100,
    y: 100,
    rotation: 0,
    mirrorX: false,
    unit: 1,
    fields: {},
    pins: pinNumbers.map((num, i) => ({
      id: `pin_${ref}_${num}`,
      number: num,
      name: `PIN_${num}`,
      electricalType: 'passive',
      x: i * 5,
      y: 0,
      length: 5,
      orientation: 0,
      visible: true,
    })),
  });

  // =========================================================================
  // 1. DATA INTEGRITY: Pad count matches schematic pin count
  // =========================================================================
  describe('1. Real Footprint Data Integrity & Pad Count Derivation', () => {
    it('creates 2 pads for 2-pin resistor with correct pad numbers', () => {
      const sym = createMockSymbol('R1', '10k', ['1', '2']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(2);
      expect(fp.pads[0].number).toBe('1');
      expect(fp.pads[1].number).toBe('2');
      expect(fp.isSMD).toBe(true);
    });

    it('creates 2 pads for polarized capacitor with polarity marking', () => {
      const sym = createMockSymbol('C1', '10uF_POL', ['+', '-']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(2);
      expect(fp.pads[0].number).toBe('+');
      expect(fp.pads[1].number).toBe('-');
      // The plus sign of the KiCad footprint is drawn next to the positive pad on the left
      expect(fp.pads[0].x).toBeLessThan(0);
      expect(fp.shapes.some((s) => s.layer === 'F.Silkscreen' && s.points?.every((p) => p.x < fp.pads[0].x))).toBe(true);
    });

    it('creates 2 pads for LED with cathode indicator', () => {
      const sym = createMockSymbol('D1', 'LED_RED', ['A', 'K']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(2);
      // KiCad numbers the cathode of every LED as pad 1
      expect(padNumbersForPin({ number: 'K', name: 'K' }, fp.id, fp.pads)).toEqual(['1']);
      expect(padNumbersForPin({ number: 'A', name: 'A' }, fp.id, fp.pads)).toEqual(['2']);
      expect(fp.shapes.length).toBeGreaterThan(0);
    });

    it('creates 3 pads for transistor without collapsing to generic single/2-pad', () => {
      const sym = createMockSymbol('Q1', '2N2222', ['1', '2', '3']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(3);
      expect(fp.pads.map((p) => p.number)).toEqual(['1', '2', '3']);
    });

    it('creates 5 pads for SOT-23-5 voltage regulator', () => {
      const sym = createMockSymbol('U2', 'AP2112K-3.3', ['1', '2', '3', '4', '5']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(5);
      expect(fp.pads.map((p) => p.number)).toEqual(['1', '2', '3', '4', '5']);
    });

    it('creates exactly 8 pads for 8-pin IC with pin 1 marker notch', () => {
      const sym = createMockSymbol('U1', 'NE555', ['1', '2', '3', '4', '5', '6', '7', '8']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(8);
      expect(fp.pads.map((p) => p.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
      // Pads run counter-clockwise seen from above, as on the real part: 1 to 4 down the left
      // side, 5 to 8 up the right side
      const at = (n: string) => fp.pads.find((p) => p.number === n)!;
      expect(at('1').x).toBeLessThan(0);
      expect(at('4').y).toBeGreaterThan(at('1').y);
      expect(at('5').x).toBeGreaterThan(0);
      expect(at('8').y).toBeLessThan(at('5').y);
      // Pin 1 is marked on the silkscreen beside its pad
      const pin1 = at('1');
      expect(
        fp.shapes.some((s) => s.layer === 'F.Silkscreen' && s.type === 'polygon' && s.points!.some((p) => Math.hypot(p.x - pin1.x, p.y - pin1.y) < 1.5))
      ).toBe(true);
    });

    it('creates 14 pads for 14-pin logic IC', () => {
      const pinNums = Array.from({ length: 14 }, (_, i) => `${i + 1}`);
      const sym = createMockSymbol('U3', '74HC00', pinNums);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(14);
      expect(fp.pads.map((p) => p.number)).toEqual(pinNums);
    });

    it('creates 48 pads for 48-pin microcontroller', () => {
      const pinNums = Array.from({ length: 48 }, (_, i) => `${i + 1}`);
      const sym = createMockSymbol('U4', 'STM32F401', pinNums);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(48);
      expect(fp.pads.map((p) => p.number)).toEqual(pinNums);
    });

    it('creates N pads for connectors matching exact pin count', () => {
      const sym = createMockSymbol('J1', 'Header_1x6', ['1', '2', '3', '4', '5', '6']);
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);
      expect(fp.pads.length).toBe(6);
      expect(fp.pads.every((p) => p.type === 'through_hole')).toBe(true);
    });
  });

  // =========================================================================
  // 2. AUTOMATIC PLACEMENT & BOARD GENERATION
  // =========================================================================
  describe('2. Automatic Placement & Board Outline Generation', () => {
    it('generates rectangular board outline with 4 corner mounting holes around components', () => {
      const project = createDemoProject();
      // Remove existing board outline
      const projectNoBoard: ApexProject = {
        ...project,
        pcb: {
          ...project.pcb,
          boardOutline: [],
          graphics: [],
        },
      };

      const placed = AutoPlacer.placeComponents(projectNoBoard);

      // Must have valid rectangular board outline (4 vertices)
      expect(placed.pcb.boardOutline.length).toBe(4);

      // Must contain 4 corner mounting holes in Edge.Cuts with radius=1.6mm (M3)
      const holes = placed.pcb.graphics.filter(
        (g) => g.layer === 'Edge.Cuts' && g.type === 'circle' && g.radius === 1.6
      );
      expect(holes.length).toBe(4);

      // All footprints must be placed inside board bounds
      const minX = Math.min(...placed.pcb.boardOutline.map((p) => p.x));
      const maxX = Math.max(...placed.pcb.boardOutline.map((p) => p.x));
      const minY = Math.min(...placed.pcb.boardOutline.map((p) => p.y));
      const maxY = Math.max(...placed.pcb.boardOutline.map((p) => p.y));

      placed.pcb.footprints.forEach((fp) => {
        expect(fp.x).toBeGreaterThan(minX);
        expect(fp.x).toBeLessThan(maxX);
        expect(fp.y).toBeGreaterThan(minY);
        expect(fp.y).toBeLessThan(maxY);
      });

      // No fake hardcoded "USB 5V LED INDICATOR" text
      const fakeText = placed.pcb.texts.find((t) => t.text.includes('USB 5V LED INDICATOR'));
      expect(fakeText).toBeUndefined();
    });

    it('preserves existing board outline and footprint positions when board already exists', () => {
      const project = createDemoProject();
      const origOutline = [...project.pcb.boardOutline];
      const origU1 = project.pcb.footprints.find((f) => f.reference === 'U1')!;

      const placed = AutoPlacer.placeComponents(project);

      expect(placed.pcb.boardOutline).toEqual(origOutline);
      const newU1 = placed.pcb.footprints.find((f) => f.reference === 'U1')!;
      expect(newU1.x).toBe(origU1.x);
      expect(newU1.y).toBe(origU1.y);
    });
  });

  // =========================================================================
  // 3. DYNAMIC COPPER TRACK ATTACHMENT ON MOVE & ROTATE
  // =========================================================================
  describe('3. Dynamic Copper Track Attachment & Movement', () => {
    it('moves connected copper tracks dynamically when a footprint is moved', () => {
      const fp: PCBFootprintInstance = {
        id: 'fp_r1',
        footprintDefId: 'Resistor_SMD:R_0805_2012Metric',
        reference: 'R1',
        value: '10k',
        layer: 'F.Cu',
        x: 30,
        y: 40,
        rotation: 0,
        courtyard: { minX: -2, minY: -1, maxX: 2, maxY: 1 },
        pads: [
          { id: 'p1', number: '1', name: '1', type: 'smd', shape: 'rect', x: -1.0, y: 0, width: 1, height: 1, layers: ['F.Cu'], netName: 'NetA' },
          { id: 'p2', number: '2', name: '2', type: 'smd', shape: 'rect', x: 1.0, y: 0, width: 1, height: 1, layers: ['F.Cu'], netName: 'NetB' },
        ],
        shapes: [],
      };

      // Pad 1 is at (29, 40), Pad 2 is at (31, 40)
      const track1: PCBTrackSegment = {
        id: 'trk_1',
        netId: 'net_a',
        netName: 'NetA',
        layer: 'F.Cu',
        x1: 29,
        y1: 40,
        x2: 10,
        y2: 40,
        width: 0.25,
      };

      const track2: PCBTrackSegment = {
        id: 'trk_2',
        netId: 'net_b',
        netName: 'NetB',
        layer: 'F.Cu',
        x1: 50,
        y1: 40,
        x2: 31,
        y2: 40,
        width: 0.25,
      };

      // Move R1 from (30, 40) to (35, 45) -> delta is (+5, +5)
      const newPos: Point2D = { x: 35, y: 45 };
      const res = PCBTrackAttachmentHelper.moveFootprintWithTracks('fp_r1', newPos, [fp], [track1, track2], []);

      const newFp = res.footprints[0];
      expect(newFp.x).toBe(35);
      expect(newFp.y).toBe(45);

      // Track 1 endpoint attached to Pad 1 must now be at (34, 45)
      const newTrack1 = res.tracks.find((t) => t.id === 'trk_1')!;
      expect(newTrack1.x1).toBe(34);
      expect(newTrack1.y1).toBe(45);
      expect(newTrack1.x2).toBe(10); // Far endpoint remains anchored
      expect(newTrack1.y2).toBe(40);

      // Track 2 endpoint attached to Pad 2 must now be at (36, 45)
      const newTrack2 = res.tracks.find((t) => t.id === 'trk_2')!;
      expect(newTrack2.x2).toBe(36);
      expect(newTrack2.y2).toBe(45);
      expect(newTrack2.x1).toBe(50); // Far endpoint remains anchored
      expect(newTrack2.y1).toBe(40);
    });

    it('rotates connected copper tracks dynamically when R key rotates footprint by 90 degrees', () => {
      const fp: PCBFootprintInstance = {
        id: 'fp_r1',
        footprintDefId: 'Resistor_SMD:R_0805_2012Metric',
        reference: 'R1',
        value: '10k',
        layer: 'F.Cu',
        x: 30,
        y: 40,
        rotation: 0,
        courtyard: { minX: -2, minY: -1, maxX: 2, maxY: 1 },
        pads: [
          { id: 'p1', number: '1', name: '1', type: 'smd', shape: 'rect', x: -1.0, y: 0, width: 1, height: 1, layers: ['F.Cu'], netName: 'NetA' },
          { id: 'p2', number: '2', name: '2', type: 'smd', shape: 'rect', x: 1.0, y: 0, width: 1, height: 1, layers: ['F.Cu'], netName: 'NetB' },
        ],
        shapes: [],
      };

      // Pad 1 at (29, 40), Pad 2 at (31, 40)
      const track1: PCBTrackSegment = {
        id: 'trk_1',
        netId: 'net_a',
        netName: 'NetA',
        layer: 'F.Cu',
        x1: 29,
        y1: 40,
        x2: 10,
        y2: 40,
        width: 0.25,
      };

      // Rotate R1 by 90 degrees around its origin (30, 40):
      // Pad 1 moves from (29, 40) to (30, 39)
      // Pad 2 moves from (31, 40) to (30, 41)
      const res = PCBTrackAttachmentHelper.rotateFootprintWithTracks('fp_r1', 90, [fp], [track1], []);

      const newFp = res.footprints[0];
      expect(newFp.rotation).toBe(90);

      const newTrack1 = res.tracks.find((t) => t.id === 'trk_1')!;
      expect(newTrack1.x1).toBe(30);
      expect(newTrack1.y1).toBe(39);
      expect(newTrack1.x2).toBe(10);
      expect(newTrack1.y2).toBe(40);
    });
  });

  // =========================================================================
  // 4. SCHEMATIC ECO SYNCHRONIZATION
  // =========================================================================
  describe('4. Schematic ECO Synchronization', () => {
    it('synchronizes all schematic symbols to PCB footprints inside the board outline', () => {
      const project = createDemoProject();
      const synced = ECOEngine.applySync(project);

      // Footprint count should match physical schematic symbols
      const physicalSyms = synced.schematic.sheets[0].symbols.filter((s) => !s.reference.startsWith('#'));
      expect(synced.pcb.footprints.length).toBe(physicalSyms.length);

      // Verify every footprint has valid pad count matching symbol
      synced.pcb.footprints.forEach((fp) => {
        const sym = physicalSyms.find((s) => s.reference === fp.reference)!;
        expect(fp.pads.length).toBeGreaterThanOrEqual(sym.pins.length);
      });

      // Board outline must be valid
      expect(synced.pcb.boardOutline.length).toBeGreaterThanOrEqual(3);
    });
  });

  // =========================================================================
  // 5. 3D VIEWER COMPATIBILITY
  // =========================================================================
  describe('5. 3D Board Viewer Compatibility', () => {
    it('ensures all footprints have 3D model references matching package types', () => {
      const project = createDemoProject();
      project.pcb.footprints.forEach((fp) => {
        expect(fp.model3D).toBeDefined();
        expect(fp.model3D?.packageType).toBeDefined();
        expect(typeof fp.model3D?.offsetZ).toBe('number');
      });
    });

    it('ensures top and bottom copper tracks have distinct layers compatible with double-sided rendering', () => {
      const project = createDemoProject();
      const topTracks = project.pcb.tracks.filter((t) => t.layer === 'F.Cu');
      const btmTracks = project.pcb.tracks.filter((t) => t.layer === 'B.Cu');

      expect(topTracks.length).toBeGreaterThan(0);
      expect(btmTracks.length).toBeGreaterThan(0);
      // Both F.Cu and B.Cu tracks are valid PCB tracks
      project.pcb.tracks.forEach((track) => {
        expect(['F.Cu', 'B.Cu', 'In1.Cu', 'In2.Cu']).toContain(track.layer);
      });
    });
  });
});
