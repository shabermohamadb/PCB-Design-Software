/**
 * FLOZ ECA — Official KiCad Libraries Ecosystem End-to-End Test Suite
 * Conforms to the 17 Core Requirements for https://gitlab.com/kicad/libraries integration:
 *
 * 1. Dynamic KiCad Repository Discovery & Ecosystem Manager
 * 2. 6 Core Repository Categories (Symbols, Footprints, 3D Models, 3D Sources, Templates, Worksheets)
 * 3. 4-Tier Source-of-Truth Priority (Official > Project > User > Fallback)
 * 4. Central Unified Search & Multi-Term Query Engine
 * 5. Symbol -> Footprint Resolution with Strict Pin-to-Pad Integrity (Never Guess)
 * 6. Footprint -> 3D Model Resolution with Strict No-Fake-Model Policy
 * 7. 3D Model -> 3D Source Mechanical CAD Resolution (.FCStd, .scad, .py)
 * 8. Official Hardware Project Template Instantiation (Cloning & Immutability)
 * 9. "Refresh Libraries" System with Zero Project Mutation
 * 10. Project Library Version Tagging & Reproducibility
 * 11. Pre-PCB Integrity Validation Gate
 * 12. Read-Only Protection & Offline Asset Availability
 */

import { describe, it, expect } from 'vitest';
import { kicadEcosystemManager, KiCadRepositoryDefinition } from '../../src/library/kicad/kicadEcosystemManager';
import { kicadUnifiedIndex } from '../../src/library/kicad/kicadUnifiedIndex';
import { kicadTemplateRegistry } from '../../src/library/kicad/kicadTemplateRegistry';
import { kicadResolutionEngine } from '../../src/library/kicad/kicadResolutionEngine';
import { kicadIntegrityValidator } from '../../src/library/kicad/kicadIntegrityValidator';
import { SymbolDefinition, FootprintDefinition, PCBFootprintInstance, ApexProject } from '../../src/core/types';
import { createBlankProject } from '../../src/examples/demoProject';

describe('Official KiCad Libraries Ecosystem Architecture', () => {

  // =========================================================================
  // 1. REPOSITORY DISCOVERY & ECOSYSTEM MANAGER (Requirements 1, 2, 9, 10, 16)
  // =========================================================================
  describe('KiCad Ecosystem Manager & Discovery Engine', () => {
    it('discovers and indexes all 6 official KiCad library repositories', () => {
      const repos = kicadEcosystemManager.getAllRepositories();
      expect(repos.length).toBeGreaterThanOrEqual(6);

      const repoIds = repos.map((r) => r.id);
      expect(repoIds).toContain('kicad-symbols');
      expect(repoIds).toContain('kicad-footprints');
      expect(repoIds).toContain('kicad-packages3d');
      expect(repoIds).toContain('kicad-packages3d-source');
      expect(repoIds).toContain('kicad-templates');
      expect(repoIds).toContain('kicad-worksheets');

      // Verify all official repositories are strictly marked read-only
      repos.forEach((repo) => {
        expect(repo.readOnly).toBe(true);
        expect(repo.repoUrl).toMatch(/^https:\/\/gitlab\.com\/kicad\/libraries\//);
      });

      // Only what is really packed is called available without a network
      const status = Object.fromEntries(repos.map((r) => [r.id, r.status]));
      expect(status['kicad-symbols']).toBe('offline_available');
      expect(status['kicad-footprints']).toBe('offline_available');
      expect(status['kicad-packages3d']).toBe('offline_available');
      expect(status['kicad-packages3d-source']).toBe('remote_only');
      expect(status['kicad-worksheets']).toBe('remote_only');
    });

    it('supports dynamic registration of newly discovered official repositories', () => {
      const customRepo: KiCadRepositoryDefinition = {
        id: 'kicad-color-themes',
        name: 'KiCad Official Color Themes',
        repoUrl: 'https://gitlab.com/kicad/libraries/kicad-color-themes.git',
        webUrl: 'https://gitlab.com/kicad/libraries/kicad-color-themes',
        type: 'other',
        status: 'offline_available',
        readOnly: true,
        assetCount: 15,
      };

      kicadEcosystemManager.registerRepository(customRepo);
      const retrieved = kicadEcosystemManager.getRepository('kicad-color-themes');
      expect(retrieved).toBeDefined();
      expect(retrieved?.readOnly).toBe(true);
      expect(retrieved?.assetCount).toBe(15);
    });

    it('reads every packed footprint when the libraries are checked', () => {
      const check = kicadEcosystemManager.checkLibraries();
      expect(check.damaged).toEqual([]);
      expect(check.footprints).toBeGreaterThanOrEqual(200);
      expect(check.models).toBeGreaterThanOrEqual(200);
      expect(check.symbols).toBeGreaterThanOrEqual(50);
    });

    it('marks a project with the fingerprint of the packed libraries and notices other ones', () => {
      const project = createBlankProject('Board');
      expect(kicadEcosystemManager.checkProjectLibraryCompatibility(project).reproducible).toBe(false);
      kicadEcosystemManager.tagProjectWithLibraryVersions(project);
      const versions = project.metadata.kicadLibraryVersions!;
      expect(Object.keys(versions).sort()).toEqual(['kicad-footprints', 'kicad-packages3d', 'kicad-symbols']);
      Object.values(versions).forEach((v) => expect(v).toMatch(/^[a-f0-9]{8}$/));
      expect(kicadEcosystemManager.checkProjectLibraryCompatibility(project).reproducible).toBe(true);
      versions['kicad-footprints'] = '00000000';
      expect(kicadEcosystemManager.checkProjectLibraryCompatibility(project).notes).toHaveLength(1);
    });
  });

  // =========================================================================
  // 2. CENTRAL UNIFIED INDEX & MULTI-TERM SEARCH (Requirements 4, 11, 15)
  // =========================================================================
  describe('Central Unified KiCad Index', () => {
    it('indexes metadata across symbols, footprints, 3D models, sources, templates, and worksheets', () => {
      const totalEntries = kicadUnifiedIndex.getTotalCount();
      expect(totalEntries).toBeGreaterThanOrEqual(50);

      // Verify category metrics
      const symCount = kicadUnifiedIndex.getCountByType('symbol');
      const fpCount = kicadUnifiedIndex.getCountByType('footprint');
      const model3dCount = kicadUnifiedIndex.getCountByType('model3d');
      const source3dCount = kicadUnifiedIndex.getCountByType('source3d');
      const templateCount = kicadUnifiedIndex.getCountByType('template');
      const worksheetCount = kicadUnifiedIndex.getCountByType('worksheet');

      expect(symCount).toBeGreaterThanOrEqual(5);
      expect(fpCount).toBeGreaterThanOrEqual(10);
      expect(model3dCount).toBeGreaterThanOrEqual(10);
      expect(source3dCount).toBeGreaterThanOrEqual(10);
      expect(templateCount).toBeGreaterThanOrEqual(5);
      expect(worksheetCount).toBeGreaterThanOrEqual(2);
    });

    it('performs fast multi-term search with type filtering', () => {
      // 1. Search for "resistor 0805"
      const resResults = kicadUnifiedIndex.searchUnified('resistor 0805');
      expect(resResults.length).toBeGreaterThanOrEqual(1);
      const firstRes = resResults[0];
      expect(firstRes.assetName.toLowerCase()).toContain('0805');
      expect(firstRes.sourceOfTruth).toBe('official');

      // 2. Filter search strictly to "template"
      const templateResults = kicadUnifiedIndex.searchUnified('arduino', 'template');
      expect(templateResults.length).toBeGreaterThanOrEqual(1);
      templateResults.forEach((t) => {
        expect(t.assetType).toBe('template');
      });

      // 3. Search for microcontroller "STM32"
      const stmResults = kicadUnifiedIndex.searchUnified('stm32');
      expect(stmResults.length).toBeGreaterThanOrEqual(1);
    });

    it('tracks offline availability status for all assets', () => {
      const results = kicadUnifiedIndex.searchUnified('usb').filter((r) => ['symbol', 'footprint', 'model3d'].includes(r.assetType));
      expect(results.length).toBeGreaterThan(0);
      results.forEach((r) => {
        expect(['available', 'cached', 'offline_available']).toContain(r.availabilityStatus);
      });
    });
  });

  // =========================================================================
  // 3. OFFICIAL HARDWARE PROJECT TEMPLATES (Requirement 8)
  // =========================================================================
  describe('Official Project Templates Registry & Instantiation', () => {
    it('catalogs official KiCad hardware templates with verified board specs', () => {
      const templates = kicadTemplateRegistry.getAllTemplates();
      expect(templates.length).toBeGreaterThanOrEqual(8);

      const templateIds = templates.map((t) => t.id);
      expect(templateIds).toContain('arduino_uno_shield');
      expect(templateIds).toContain('raspberry_pi_hat');
      expect(templateIds).toContain('raspberry_pi_pico');
      expect(templateIds).toContain('stm32_nucleo_64');
      expect(templateIds).toContain('esp32_devkitc');
    });

    it('instantiates an independent project with board outline, mounting holes, and connectors', () => {
      const template = kicadTemplateRegistry.getTemplate('arduino-uno-shield')!;
      expect(template).toBeDefined();

      const newProject = kicadTemplateRegistry.instantiateProjectFromTemplate(template, 'My Arduino Sensor Shield');
      expect(newProject.metadata.name).toBe('My Arduino Sensor Shield');
      expect(newProject.metadata.kicadLibraryVersions).toBeDefined();

      // Verify board outline
      const outline = newProject.pcb.boardOutline;
      expect(outline.length).toBeGreaterThanOrEqual(4);

      // Verify template mounting holes and headers were instantiated
      const pcbFootprints = newProject.pcb.footprints;
      expect(pcbFootprints.length).toBeGreaterThanOrEqual(4); // 4 mounting holes + headers

      const mountingHoles = pcbFootprints.filter((c) => c.reference.startsWith('H'));
      expect(mountingHoles.length).toBe(4);

      // Verify template immutability
      expect(template.mountingHoles.length).toBe(4);
    });
  });

  // =========================================================================
  // 4. HIERARCHICAL RESOLUTION & INTEGRITY ENGINE (Requirements 3, 5, 6, 7)
  // =========================================================================
  describe('Hierarchical 4-Tier KiCad Resolution Engine', () => {
    it('resolves Symbol -> Footprint with matching pin and pad count', () => {
      const symbolDef: SymbolDefinition = {
        id: 'sym_r_0805',
        name: 'R_0805',
        library: 'Device',
        category: 'Passives',
        keywords: ['resistor', '0805'],
        description: 'Resistor 0805',
        defaultPrefix: 'R',
        defaultFootprint: 'Resistor_SMD:R_0805_2012Metric',
        shapes: [],
        pins: [
          { id: 'p1', number: '1', name: '~', electricalType: 'passive', x: 0, y: 0, length: 2.54, orientation: 0, visible: true },
          { id: 'p2', number: '2', name: '~', electricalType: 'passive', x: 5, y: 0, length: 2.54, orientation: 180, visible: true },
        ],
      };

      const result = kicadResolutionEngine.resolveSymbolToFootprint(symbolDef);
      expect(result.status).toBe('resolved');
      expect(result.footprintDefId).toBe('Resistor_SMD:R_0805_2012Metric');
      expect(result.sourceOfTruth).toBe('official');
      expect(result.pinToPadCount.pins).toBe(2);
      expect(result.pinToPadCount.pads).toBe(2);
      expect(result.pinToPadMapping?.['1']).toBe('1');
      expect(result.pinToPadMapping?.['2']).toBe('2');
    });

    it('strictly REJECTS resolution and NEVER GUESSES when pin count exceeds pad count', () => {
      const exoticSymbol: SymbolDefinition = {
        id: 'sym_custom_14pin',
        name: 'CUSTOM_EXOTIC_14PIN_FPGA',
        library: 'Custom',
        category: 'Analog',
        keywords: ['fpga', 'custom'],
        description: 'Exotic IC with no automatic fallback footprint match',
        defaultPrefix: 'U',
        defaultFootprint: 'Resistor_SMD:R_0805_2012Metric', // WRONGLY ASSIGNED 2-PIN FOOTPRINT
        shapes: [],
        pins: Array.from({ length: 14 }, (_, i) => ({
          id: `p${i + 1}`,
          number: String(i + 1),
          name: `P${i + 1}`,
          electricalType: 'input' as const,
          x: 0,
          y: i * 2.54,
          length: 2.54,
          orientation: 0 as const,
          visible: true,
        })),
      };

      const result = kicadResolutionEngine.resolveSymbolToFootprint(exoticSymbol);
      expect(result.status).toBe('incompatible');
      expect(result.incompatibilityReasons).toBeDefined();
      expect(result.incompatibilityReasons![0]).toContain('has 14 pins, but candidate footprint');
    });

    it('resolves Footprint -> 3D Model and enforces STRICT NO-FAKE-MODEL policy', () => {
      // 1. Footprint with official 3D model
      const r0805Footprint: FootprintDefinition = {
        id: 'Resistor_SMD:R_0805_2012Metric',
        name: 'R_0805_2012Metric',
        library: 'Resistor_SMD',
        category: 'Passives',
        keywords: ['resistor', '0805'],
        description: '0805 Chip Resistor',
        pads: [],
        shapes: [],
        courtyard: { minX: -1.2, minY: -0.8, maxX: 1.2, maxY: 0.8 },
        isSMD: true,
        model3D: {
          modelPath: 'Resistor_SMD.3dshapes/R_0805_2012Metric.step',
          packageType: '0805',
          scaleX: 1, scaleY: 1, scaleZ: 1,
          rotationX: 0, rotationY: 0, rotationZ: 0,
          offsetX: 0, offsetY: 0, offsetZ: 0,
        },
      };

      const resWithModel = kicadResolutionEngine.resolveFootprintTo3DModel(r0805Footprint);
      expect(resWithModel.status).toBe('resolved');
      expect(resWithModel.sourceOfTruth).toBe('official');
      expect(resWithModel.officialModelPath).toContain('R_0805_2012Metric.step');

      // 2. Footprint WITHOUT 3D model: Must strictly return model_unavailable (NO fake boxes or random meshes)
      const missingModelFootprint: FootprintDefinition = {
        id: 'Custom_Special:ExoticSensor_NoModel',
        name: 'ExoticSensor_NoModel',
        library: 'Custom_Special',
        category: 'Custom',
        keywords: ['sensor'],
        description: 'Exotic Sensor with no 3D asset',
        pads: [],
        shapes: [],
        courtyard: { minX: -5, minY: -5, maxX: 5, maxY: 5 },
        isSMD: true,
      };

      const resMissing = kicadResolutionEngine.resolveFootprintTo3DModel(missingModelFootprint);
      expect(resMissing.status).toBe('model_unavailable');
      expect(resMissing.unresolvedReason).toContain('Official 3D model unavailable');
      expect(resMissing.resolved3DModel?.status).toBe('unresolved'); // Strictly no fake models
    });

    it('resolves 3D Model -> 3D Source mechanical CAD file', () => {
      const sourceResult = kicadResolutionEngine.resolve3DModelToSource(
        'R_0805_2012Metric',
        'Resistor_SMD.3dshapes/R_0805_2012Metric.step'
      );
      expect(sourceResult.status).toBe('resolved');
      expect(sourceResult.sourceEntry).toBeDefined();
      expect(sourceResult.sourceEntry?.generatorTool).toBe('CadQuery');
      expect(sourceResult.sourceEntry?.sourceFormat).toBe('py');
    });
  });

  // =========================================================================
  // 5. PRE-PCB INTEGRITY VALIDATION GATE (Requirement 12)
  // =========================================================================
  describe('Pre-PCB Integrity Validation Gate', () => {
    it('passes fully compliant component with matched pins, pads, 3D model, and placement', () => {
      const symbolDef: SymbolDefinition = {
        id: 'sym_c_0805',
        name: 'C_0805',
        library: 'Device',
        category: 'Passives',
        keywords: ['capacitor', '0805'],
        description: 'Capacitor',
        defaultPrefix: 'C',
        defaultFootprint: 'Capacitor_SMD:C_0805_2012Metric',
        shapes: [],
        pins: [
          { id: 'p1', number: '1', name: '~', electricalType: 'passive', x: 0, y: 0, length: 2.54, orientation: 0, visible: true },
          { id: 'p2', number: '2', name: '~', electricalType: 'passive', x: 5, y: 0, length: 2.54, orientation: 180, visible: true },
        ],
      };

      const footprintInstance: PCBFootprintInstance = {
        id: 'fp_c1',
        footprintDefId: 'Capacitor_SMD:C_0805_2012Metric',
        reference: 'C1',
        value: '100nF',
        x: 20,
        y: 30,
        rotation: 0,
        layer: 'F.Cu',
        locked: false,
        pads: [
          { id: 'p1', number: '1', name: '1', type: 'smd', shape: 'rect', x: -0.9, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
          { id: 'p2', number: '2', name: '2', type: 'smd', shape: 'rect', x: 0.9, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
        ],
        shapes: [],
        courtyard: { minX: -1.5, minY: -0.9, maxX: 1.5, maxY: 0.9 },
        model3D: {
          modelPath: 'Capacitor_SMD.3dshapes/C_0805_2012Metric.step',
          packageType: '0805',
          scaleX: 1, scaleY: 1, scaleZ: 1,
          rotationX: 0, rotationY: 0, rotationZ: 0,
          offsetX: 0, offsetY: 0, offsetZ: 0,
        },
      };

      const boardOutline = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 80 },
        { x: 0, y: 80 },
      ];

      const report = kicadIntegrityValidator.validateComponent(
        footprintInstance,
        undefined,
        symbolDef,
        boardOutline
      );

      expect(report.passed).toBe(true);
      expect(report.errors.length).toBe(0);
      expect(report.checks.symbolPinsValid).toBe(true);
      expect(report.checks.footprintPadsValid).toBe(true);
      expect(report.checks.pinNumberingMapped).toBe(true);
      expect(report.checks.modelScaleValid).toBe(true);
      expect(report.checks.pcbPositionValid).toBe(true);
    });

    it('detects and flags components placed outside board boundary', () => {
      const footprintInstance: PCBFootprintInstance = {
        id: 'fp_r1',
        footprintDefId: 'Resistor_SMD:R_0805_2012Metric',
        reference: 'R1',
        value: '10k',
        x: 150,
        y: 200, // WAY OUTSIDE 100x80 BOARD
        rotation: 0,
        layer: 'F.Cu',
        locked: false,
        pads: [
          { id: 'p1', number: '1', name: '1', type: 'smd', shape: 'rect', x: -0.9, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
          { id: 'p2', number: '2', name: '2', type: 'smd', shape: 'rect', x: 0.9, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
        ],
        shapes: [],
        courtyard: { minX: -1.2, minY: -0.8, maxX: 1.2, maxY: 0.8 },
      };

      const boardOutline = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 80 },
        { x: 0, y: 80 },
      ];

      const report = kicadIntegrityValidator.validateComponent(
        footprintInstance,
        undefined,
        undefined,
        boardOutline
      );

      expect(report.checks.pcbPositionValid).toBe(false);
      expect(report.warnings.some((w) => w.includes('outside the PCB board outline'))).toBe(true);
    });

    it('flags unmapped pins when symbol pin count exceeds footprint pad count', () => {
      const symbolDef: SymbolDefinition = {
        id: 'sym_ic_8pin',
        name: 'NE555',
        library: 'Timer',
        category: 'Analog',
        keywords: ['timer', '555'],
        description: 'Timer IC',
        defaultPrefix: 'U',
        defaultFootprint: '',
        shapes: [],
        pins: Array.from({ length: 8 }, (_, i) => ({
          id: `p${i + 1}`,
          number: String(i + 1),
          name: `Pin${i + 1}`,
          electricalType: 'input' as const,
          x: 0,
          y: i * 2.54,
          length: 2.54,
          orientation: 0 as const,
          visible: true,
        })),
      };

      // Footprint with only 2 pads
      const deficientFootprint: PCBFootprintInstance = {
        id: 'fp_u1',
        footprintDefId: 'Package_DIP:DIP-2_Deficient',
        reference: 'U1',
        value: 'NE555',
        x: 50,
        y: 50,
        rotation: 0,
        layer: 'F.Cu',
        locked: false,
        pads: [
          { id: 'p1', number: '1', name: '1', type: 'through_hole', shape: 'circle', x: 0, y: 0, width: 1.5, height: 1.5, layers: ['F.Cu'] },
          { id: 'p2', number: '2', name: '2', type: 'through_hole', shape: 'circle', x: 2.54, y: 0, width: 1.5, height: 1.5, layers: ['F.Cu'] },
        ],
        shapes: [],
        courtyard: { minX: -2, minY: -2, maxX: 4, maxY: 2 },
      };

      const report = kicadIntegrityValidator.validateComponent(deficientFootprint, undefined, symbolDef);
      expect(report.passed).toBe(false);
      expect(report.checks.pinNumberingMapped).toBe(false);
      expect(report.errors.some((e) => e.includes('Symbol "NE555" has 8 pins, but footprint') || e.includes('pads'))).toBe(true);
    });
  });
});
