/**
 * FloZ EDA - Official KiCad Footprint Library Integration Test Suite
 * Comprehensive verification of official KiCad footprint parsing, indexing,
 * lazy-loading, pin-to-pad integrity, ECO synchronization, routing attachment,
 * and 3D board viewer compatibility.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  ApexProject,
  SchematicSymbolInstance,
  FootprintDefinition,
  PCBTrackSegment,
} from '../../src/core/types';
import { KiCadFootprintParser } from '../../src/library/kicadParser';
import { kicadLibraryManager, KiCadLibraryManager } from '../../src/library/kicad/kicadLibraryManager';
import {
  KICAD_FOOTPRINT_INDEX,
  OFFICIAL_KICAD_LIBRARIES,
} from '../../src/library/kicad/kicadFootprintIndex';
import { footprintLibrary } from '../../src/library/footprintLibrary';
import { libraryRegistry } from '../../src/library/libraryRegistry';
import { ECOEngine } from '../../src/sync/ecoEngine';
import { PCBTrackAttachmentHelper } from '../../src/pcb/trackAttachmentHelper';
import { createDemoProject } from '../../src/examples/demoProject';

describe('Official KiCad Footprint Library Integration Suite', () => {
  beforeEach(() => {
    kicadLibraryManager.clearCache();
  });

  describe('1. Authoritative KiCad Index & Search Engine', () => {
    it('should contain comprehensive indexed entries with accurate pad counts and dimensions', () => {
      expect(KICAD_FOOTPRINT_INDEX.length).toBeGreaterThan(40);
      expect(OFFICIAL_KICAD_LIBRARIES.length).toBeGreaterThan(20);

      // Check essential standard packages
      const r0805 = KICAD_FOOTPRINT_INDEX.find((e) => e.name.includes('R_0805'));
      expect(r0805).toBeDefined();
      expect(r0805?.padCount).toBe(2);
      expect(r0805?.isSMD).toBe(true);

      const soic8 = KICAD_FOOTPRINT_INDEX.find((e) => e.name.includes('SOIC-8'));
      expect(soic8).toBeDefined();
      expect(soic8?.padCount).toBe(8);
      expect(soic8?.isSMD).toBe(true);

      const lqfp48 = KICAD_FOOTPRINT_INDEX.find((e) => e.name.includes('LQFP-48'));
      expect(lqfp48).toBeDefined();
      expect(lqfp48?.padCount).toBe(48);

      const dip8 = KICAD_FOOTPRINT_INDEX.find((e) => e.name.includes('DIP-8'));
      expect(dip8).toBeDefined();
      expect(dip8?.padCount).toBe(8);
      expect(dip8?.isSMD).toBe(false);
    });

    it('should perform fast multi-token and category search across KiCad footprints', () => {
      const searchRes = kicadLibraryManager.searchFootprints('0805');
      expect(searchRes.length).toBeGreaterThan(0);
      expect(searchRes.some((f) => f.id.includes('Resistor_SMD'))).toBe(true);

      const passives = kicadLibraryManager.searchFootprints('', 'Passives');
      expect(passives.length).toBeGreaterThan(0);
      passives.forEach((p) => {
        expect(['Resistor_SMD', 'Resistor_THT', 'Capacitor_SMD', 'Capacitor_THT', 'Capacitor_Tantalum_SMD', 'Inductor_SMD']).toContain(p.library);
      });

      const icSearch = kicadLibraryManager.searchFootprints('SOIC');
      expect(icSearch.length).toBeGreaterThan(0);
      expect(icSearch[0].padCount).toBeGreaterThanOrEqual(8);
    });

    it('should retrieve footprint definitions via kicadLibraryManager and cache them', () => {
      const fp = kicadLibraryManager.getFootprint('Resistor_SMD:R_0805_2012Metric');
      expect(fp).toBeDefined();
      expect(fp?.id).toBe('Resistor_SMD:R_0805_2012Metric');
      expect(fp?.pads.length).toBe(2);
      expect(fp?.pads[0].number).toBe('1');
      expect(fp?.pads[1].number).toBe('2');
      expect(fp?.courtyard).toBeDefined();
      expect(fp?.courtyard.maxX).toBeGreaterThan(fp?.courtyard.minX!);

      // Cached lookup
      const cached = kicadLibraryManager.getFootprint('Resistor_SMD:R_0805_2012Metric');
      expect(cached).toBe(fp);
    });
  });

  describe('2. Real KiCad .kicad_mod File Parsing from Local Master Repository', () => {
    const kicadRepoPath = path.resolve(process.cwd(), 'Kicad/kicad-footprints-master');
    const hasLocalRepo = fs.existsSync(kicadRepoPath);

    it('should parse real official KiCad R_0805_2012Metric.kicad_mod file', () => {
      if (!hasLocalRepo) return;

      const filePath = path.join(kicadRepoPath, 'Resistor_SMD.pretty/R_0805_2012Metric.kicad_mod');
      expect(fs.existsSync(filePath)).toBe(true);

      const content = fs.readFileSync(filePath, 'utf-8');
      const result = KiCadFootprintParser.parse(content, 'Resistor_SMD');

      expect(result.errors).toHaveLength(0);
      expect(result.footprints).toHaveLength(1);

      const fp = result.footprints[0];
      expect(fp.name).toBe('R_0805_2012Metric');
      expect(fp.library).toBe('Resistor_SMD');
      expect(fp.pads).toHaveLength(2);

      // Verify pad 1 and pad 2
      const pad1 = fp.pads.find((p) => p.number === '1');
      const pad2 = fp.pads.find((p) => p.number === '2');
      expect(pad1).toBeDefined();
      expect(pad2).toBeDefined();
      expect(pad1?.type).toBe('smd');
      expect(pad1?.x).toBeLessThan(0);
      expect(pad2?.x).toBeGreaterThan(0);

      // Courtyard and 3D Model
      expect(fp.courtyard.maxX).toBeGreaterThan(fp.courtyard.minX);
      expect(fp.model3D).toBeDefined();
      expect(fp.model3D?.modelPath).toContain('R_0805_2012Metric');
    });

    it('should parse official SOIC-8 or DIP-8 footprint file if present', () => {
      if (!hasLocalRepo) return;

      const soicPath = path.join(kicadRepoPath, 'Package_SO.pretty/SOIC-8_3.9x4.9mm_P1.27mm.kicad_mod');
      if (fs.existsSync(soicPath)) {
        const content = fs.readFileSync(soicPath, 'utf-8');
        const res = KiCadFootprintParser.parse(content, 'Package_SO');
        expect(res.footprints).toHaveLength(1);
        const fp = res.footprints[0];
        expect(fp.pads.length).toBe(8);
        expect(fp.pads.map((p) => p.number).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
      }
    });

    it('should parse through-hole pin header footprint with drill diameters', () => {
      if (!hasLocalRepo) return;

      const headerPath = path.join(
        kicadRepoPath,
        'Connector_PinHeader_2.54mm.pretty/PinHeader_1x04_P2.54mm_Vertical.kicad_mod'
      );
      if (fs.existsSync(headerPath)) {
        const content = fs.readFileSync(headerPath, 'utf-8');
        const res = KiCadFootprintParser.parse(content, 'Connector_PinHeader_2.54mm');
        expect(res.footprints).toHaveLength(1);
        const fp = res.footprints[0];
        expect(fp.pads.length).toBe(4);
        expect(fp.pads[0].type).toBe('through_hole');
        expect(fp.pads[0].drillDiameter).toBeGreaterThan(0.5);
      }
    });
  });

  describe('3. Unified Footprint Library & Registry Integration', () => {
    it('should resolve KiCad footprints through footprintLibrary.getFootprint', () => {
      const fp = footprintLibrary.getFootprint('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm');
      expect(fp).toBeDefined();
      expect(fp?.pads.length).toBe(8);
      expect(fp?.isSMD).toBe(true);
    });

    it('should search footprints through libraryRegistry seamlessly', () => {
      const results = libraryRegistry.searchFootprints('LQFP-48');
      expect(results.length).toBeGreaterThan(0);
      const lqfp = results[0];
      expect(lqfp.pads.length).toBe(48);
    });

    it('should list official KiCad libraries in libraryRegistry', () => {
      const libs = libraryRegistry.getAllLibraries();
      const hasKiCad = libs.some((l) => l.name === 'Package_SO' || l.id.includes('kicad_fp_'));
      expect(hasKiCad).toBe(true);
    });
  });

  describe('4. 100% Pin-to-Pad Data Integrity & ECO Forward Annotation', () => {
    it('should preserve all physical pads and map nets correctly during ECO sync', () => {
      const project: ApexProject = createDemoProject();
      project.schematic.sheets[0].symbols = [
        {
          id: 'sym_u1',
          symbolDefId: 'MCU_Microchip_ATtiny:ATtiny85-20SU',
          reference: 'U1',
          value: 'ATtiny85',
          footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
          x: 100,
          y: 100,
          rotation: 0,
          mirrorX: false,
          unit: 1,
          fields: {},
          pins: [
            { id: 'p1', number: '1', name: 'PB5', electricalType: 'input', x: 0, y: 0, orientation: 0, length: 0, visible: true },
            { id: 'p2', number: '2', name: 'PB3', electricalType: 'bidirectional', x: 0, y: 10, orientation: 0, length: 0, visible: true },
            { id: 'p3', number: '3', name: 'PB4', electricalType: 'bidirectional', x: 0, y: 20, orientation: 0, length: 0, visible: true },
            { id: 'p4', number: '4', name: 'GND', electricalType: 'power_in', x: 0, y: 30, orientation: 0, length: 0, visible: true },
            { id: 'p5', number: '5', name: 'PB0', electricalType: 'bidirectional', x: 20, y: 0, orientation: 180, length: 0, visible: true },
            { id: 'p6', number: '6', name: 'PB1', electricalType: 'bidirectional', x: 20, y: 10, orientation: 180, length: 0, visible: true },
            { id: 'p7', number: '7', name: 'PB2', electricalType: 'bidirectional', x: 20, y: 20, orientation: 180, length: 0, visible: true },
            { id: 'p8', number: '8', name: 'VCC', electricalType: 'power_in', x: 20, y: 30, orientation: 180, length: 0, visible: true },
          ],
        },
        {
          id: 'sym_r1',
          symbolDefId: 'Device:R',
          reference: 'R1',
          value: '10k',
          footprint: 'Resistor_SMD:R_0805_2012Metric',
          x: 50,
          y: 50,
          rotation: 0,
          mirrorX: false,
          unit: 1,
          fields: {},
          pins: [
            { id: 'rp1', number: '1', name: '~', electricalType: 'passive', x: 0, y: 0, orientation: 0, length: 0, visible: true },
            { id: 'rp2', number: '2', name: '~', electricalType: 'passive', x: 10, y: 0, orientation: 180, length: 0, visible: true },
          ],
        },
      ];
      project.schematic.sheets[0].wires = [
        {
          id: 'w1',
          netName: 'RESET',
          x1: 50,
          y1: 50,
          x2: 100,
          y2: 100,
        },
      ];
      project.schematic.sheets[0].labels = [
        { id: 'lbl_1', text: 'RESET', x: 50, y: 50, orientation: 0, type: 'local' },
      ];
      project.schematic.sheets[0].junctions = [];
      project.schematic.sheets[0].powerSymbols = [];
      project.pcb.footprints = [];

      // Apply ECO sync
      const syncedProject = ECOEngine.applySync(project);

      // Verify U1 on PCB
      const u1Fp = syncedProject.pcb.footprints.find((f) => f.reference === 'U1');
      expect(u1Fp).toBeDefined();
      expect(u1Fp?.footprintDefId).toBe('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm');
      // Crucial requirement: Must have all 8 pads, NEVER collapsed into 2
      expect(u1Fp?.pads.length).toBe(8);
      expect(u1Fp?.pads.map((p) => p.number).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);

      // Verify R1 on PCB
      const r1Fp = syncedProject.pcb.footprints.find((f) => f.reference === 'R1');
      expect(r1Fp).toBeDefined();
      expect(r1Fp?.footprintDefId).toBe('Resistor_SMD:R_0805_2012Metric');
      expect(r1Fp?.pads.length).toBe(2);

      // Verify net assignment
      const r1Pad1 = r1Fp?.pads.find((p) => p.number === '1');
      const u1Pad1 = u1Fp?.pads.find((p) => p.number === '1');
      expect(r1Pad1?.netName).toBe('RESET');
      expect(u1Pad1?.netName).toBe('RESET');
    });
  });

  describe('5. PCB Routing Track Attachment & Rotation with KiCad Footprints', () => {
    it('should maintain track attachment when footprint is moved or rotated with R', () => {
      const soicFp = kicadLibraryManager.getFootprint('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')!;
      expect(soicFp).toBeDefined();

      const initialFootprint = {
        id: 'fp_u1',
        footprintDefId: soicFp.id,
        reference: 'U1',
        value: 'SOIC-8',
        layer: 'F.Cu' as const,
        x: 40,
        y: 40,
        rotation: 0,
        pads: JSON.parse(JSON.stringify(soicFp.pads)),
        shapes: JSON.parse(JSON.stringify(soicFp.shapes)),
        courtyard: { ...soicFp.courtyard },
      };

      const pad1 = initialFootprint.pads.find((p: any) => p.number === '1')!;
      const pad1World = { x: initialFootprint.x + pad1.x, y: initialFootprint.y + pad1.y };

      const tracks: PCBTrackSegment[] = [
        {
          id: 'track_1',
          netId: 'net_reset',
          netName: 'RESET',
          layer: 'F.Cu',
          width: 0.25,
          x1: pad1World.x,
          y1: pad1World.y,
          x2: pad1World.x - 10,
          y2: pad1World.y,
        },
      ];

      // 1. Move footprint by (+15, +10)
      const moveRes = PCBTrackAttachmentHelper.moveFootprintWithTracks(
        'fp_u1',
        { x: 55, y: 50 },
        [initialFootprint],
        tracks,
        []
      );

      const movedFp = moveRes.footprints[0];
      const movedTrack = moveRes.tracks[0];
      const newPad1Pos = PCBTrackAttachmentHelper.getPadWorldPosition(movedFp, pad1);
      // Track endpoint must track pad 1 position perfectly
      expect(movedTrack.x1).toBe(newPad1Pos.x);
      expect(movedTrack.y1).toBe(newPad1Pos.y);

      // 2. Rotate footprint by 90 degrees
      const rotRes = PCBTrackAttachmentHelper.rotateFootprintWithTracks(
        'fp_u1',
        90,
        [movedFp],
        [movedTrack],
        []
      );

      const rotFp = rotRes.footprints[0];
      const rotTrack = rotRes.tracks[0];
      expect(rotFp.rotation).toBe(90);

      const rotPad1Pos = PCBTrackAttachmentHelper.getPadWorldPosition(rotFp, pad1);
      expect(rotTrack.x1).toBe(rotPad1Pos.x);
      expect(rotTrack.y1).toBe(rotPad1Pos.y);
    });
  });

  describe('6. 3D Model Package Compatibility', () => {
    it('should provide complete 3D package metadata for official KiCad packages', () => {
      const packagesToTest = [
        'Resistor_SMD:R_0805_2012Metric',
        'Capacitor_SMD:C_0805_2012Metric',
        'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
        'Package_QFP:LQFP-48_7x7mm_P0.5mm',
        'Package_DIP:DIP-8_W7.62mm',
        'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical',
        'Button_Switch_SMD:SW_Push_SPST_NO_6x6mm_H5mm',
      ];

      packagesToTest.forEach((pkgId) => {
        const fp = kicadLibraryManager.getFootprint(pkgId);
        expect(fp).toBeDefined();
        expect(fp?.model3D).toBeDefined();
        expect(fp?.model3D?.packageType).toBeDefined();
        expect(fp?.model3D?.scaleX).toBe(1);
        expect(fp?.model3D?.scaleY).toBe(1);
        expect(fp?.model3D?.scaleZ).toBe(1);
      });
    });
  });
});
