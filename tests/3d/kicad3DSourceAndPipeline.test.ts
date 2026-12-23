/**
 * FLOZ ECA — Official KiCad 3D Model Source & Pipeline Architecture Test Suite
 * Conforms to Official KiCad 3D Architecture Specifications:
 * - kicad-packages3D-source cataloging (.FCStd, .scad, CadQuery/StepUp .py)
 * - Strict multi-tier resolution:
 *     1. Rendered model exists -> 'resolved' (1:1 mm geometry)
 *     2. Source exists + model missing -> 'source_available' (strictly NO fake geometry)
 *     3. Neither exists -> 'unresolved' (subtle boundary, strictly NO fake geometry)
 *     4. Validation failure -> 'validation_error'
 * - Pre-render validation pipeline (Requirement 13):
 *     Symbol -> Pin mapping -> Footprint -> Pad positions -> 3D model -> Origin -> Scale -> Rotation -> PCB position
 * - Unified Model Cache conforming to Requirement 6
 * - Project Overrides separation (preserves read-only official KiCad libraries)
 * - WRL unit normalization
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { kicad3DSourceIndex } from '../../src/library/kicad/kicad3DSourceIndex';
import { kicad3DModelCache, KICAD_WRL_SCALE_FACTOR } from '../../src/library/kicad/kicad3DModelCache';
import { kicad3DModelResolver } from '../../src/library/kicad/kicad3DModelResolver';
import { PCBFootprintInstance, SchematicSymbolInstance, SymbolDefinition, Model3DReference } from '../../src/core/types';

describe('Official KiCad 3D Source Repository (kicad-packages3D-source)', () => {
  it('indexes mechanical CAD source files with correct formats and generator tools', () => {
    const allSources = kicad3DSourceIndex.getAllSources();
    expect(allSources.length).toBeGreaterThanOrEqual(18);

    // Verify presence of CadQuery Python generator scripts
    const r0805 = kicad3DSourceIndex.getSourceEntry('r_0805_2012metric');
    expect(r0805).toBeDefined();
    expect(r0805?.sourceFormat).toBe('py');
    expect(r0805?.generatorTool).toBe('CadQuery');
    expect(r0805?.buildCommand).toContain('python cq_chip_resistor.py');
    expect(r0805?.hasRenderedModel).toBe(true);

    // Verify presence of FreeCAD .FCStd sources
    const usbC = kicad3DSourceIndex.getSourceEntry('usb_c_receptacle_hro_type-c-31-m-12');
    expect(usbC).toBeDefined();
    expect(usbC?.sourceFormat).toBe('FCStd');
    expect(usbC?.generatorTool).toBe('FreeCAD');
    expect(usbC?.buildCommand).toContain('freecad');

    // Verify presence of OpenSCAD .scad sources
    const toroid = kicad3DSourceIndex.getSourceEntry('l_toroid_vertical_d16mm');
    expect(toroid).toBeDefined();
    expect(toroid?.sourceFormat).toBe('scad');
    expect(toroid?.generatorTool).toBe('OpenSCAD');
    expect(toroid?.buildCommand).toContain('openscad');
  });

  it('correctly identifies packages with official sources but missing rendered models', () => {
    // 1. WSON-8 package (CadQuery parametric source exists in kicad-packages3D-source, but no rendered step)
    const wsonSource = kicad3DSourceIndex.getSourceEntry('wson-8_6x5mm_p1.27mm');
    expect(wsonSource).toBeDefined();
    expect(wsonSource?.hasRenderedModel).toBe(false);
    expect(wsonSource?.sourceFormat).toBe('py');
    expect(wsonSource?.generatorTool).toBe('CadQuery');

    // 2. Optical sensor AS7262 (FreeCAD .FCStd mechanical model)
    const as7262Source = kicad3DSourceIndex.getSourceEntry('sensor_optical:as7262');
    expect(as7262Source).toBeDefined();
    expect(as7262Source?.hasRenderedModel).toBe(false);
    expect(as7262Source?.sourceFormat).toBe('FCStd');
    expect(as7262Source?.generatorTool).toBe('FreeCAD');

    // 3. Vertical Toroid Inductor (OpenSCAD .scad)
    const toroidSource = kicad3DSourceIndex.getSourceEntry('inductor_tht:l_toroid_vertical_d16mm');
    expect(toroidSource).toBeDefined();
    expect(toroidSource?.hasRenderedModel).toBe(false);
    expect(toroidSource?.sourceFormat).toBe('scad');
    expect(toroidSource?.generatorTool).toBe('OpenSCAD');
  });
});

describe('Multi-Tier 3D Resolution & Strict No-Fake-Geometry Policy', () => {
  it('Tier 1: resolves official rendered models with 1:1 metric geometry generator', () => {
    const res = kicad3DModelResolver.resolve3DModel(
      undefined,
      'Resistor_SMD:R_0805_2012Metric',
      'R1'
    );

    expect(res.status).toBe('resolved');
    expect(res.officialModelPath).toBe('Resistor_SMD.3dshapes/R_0805_2012Metric.step');
    expect(res.dimensions).toBeDefined();
    expect(res.dimensions?.length).toBe(2.0);
    expect(res.dimensions?.width).toBe(1.25);
    expect(res.modelFile).toBe('Resistor_SMD/R_0805_2012Metric.flm');
  });

  it('Tier 2: marks "source_available" when source exists but rendered model is missing', () => {
    // 1. Package_DFN_QFN:WSON-8_6x5mm_P1.27mm has a CadQuery .py source file, but no rendered model in kicad-packages3D
    const resWson = kicad3DModelResolver.resolve3DModel(
      undefined,
      'Package_DFN_QFN:WSON-8_6x5mm_P1.27mm',
      'U5'
    );

    expect(resWson.status).toBe('source_available');
    expect(resWson.sourceEntry).toBeDefined();
    expect(resWson.sourceEntry?.sourceFormat).toBe('py');
    expect(resWson.sourceEntry?.generatorTool).toBe('CadQuery');
    expect(resWson.unresolvedReason).toContain('Official mechanical CAD source available');

    // STRICT EDA REQUIREMENT: Zero fake boxes or approximate meshes!
    expect(resWson.modelFile).toBeUndefined();
    expect(resWson.bodyHeight).toBeUndefined();

    // 2. Sensor_Optical:AS7262 has a FreeCAD .FCStd source file
    const resAs = kicad3DModelResolver.resolve3DModel(
      undefined,
      'Sensor_Optical:AS7262',
      'U6'
    );

    expect(resAs.status).toBe('source_available');
    expect(resAs.sourceEntry?.sourceFormat).toBe('FCStd');
    expect(resAs.sourceEntry?.generatorTool).toBe('FreeCAD');
    expect(resAs.modelFile).toBeUndefined();
    expect(resAs.bodyHeight).toBeUndefined();
  });

  it('Tier 3: marks "unresolved" when neither rendered model nor source exists', () => {
    const res = kicad3DModelResolver.resolve3DModel(
      undefined,
      'Custom_Obscure_Lib:Unknown_Widget_9999',
      'X1'
    );

    expect(res.status).toBe('unresolved');
    expect(res.sourceEntry).toBeUndefined();
    expect(res.unresolvedReason).toContain('unavailable');

    // STRICT EDA REQUIREMENT: Zero fake boxes!
    expect(res.modelFile).toBeUndefined();
    expect(res.bodyHeight).toBeUndefined();
  });
});

describe('Pre-Render Validation Pipeline (Requirement 13)', () => {
  const validFootprint: PCBFootprintInstance = {
    id: 'fp-1',
    footprintDefId: 'Resistor_SMD:R_0805_2012Metric',
    reference: 'R1',
    value: '10k',
    layer: 'F.Cu',
    x: 20,
    y: 15,
    rotation: 0,
    courtyard: { minX: -1.5, minY: -1.0, maxX: 1.5, maxY: 1.0 },
    pads: [
      { id: 'p1', number: '1', name: '1', type: 'smd', netId: 'net-1', netName: 'VCC', shape: 'rect', x: -0.95, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
      { id: 'p2', number: '2', name: '2', type: 'smd', netId: 'net-2', netName: 'OUT', shape: 'rect', x: 0.95, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
    ],
    shapes: [],
    model3D: {
      modelPath: 'Resistor_SMD.3dshapes/R_0805_2012Metric.step',
      packageType: '0805',
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0.04,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
    },
  };

  it('passes validation for valid component, symbol, and 3D transforms', () => {
    const symbolDef: SymbolDefinition = {
      id: 'sym-r',
      name: 'R',
      library: 'Device',
      description: 'Resistor',
      keywords: ['R'],
      category: 'Passive',
      defaultPrefix: 'R',
      defaultFootprint: 'Resistor_SMD:R_0805_2012Metric',
      pins: [
        { id: 'pin1', number: '1', name: '~', electricalType: 'passive', x: 0, y: 5, length: 2.54, orientation: 270, visible: true },
        { id: 'pin2', number: '2', name: '~', electricalType: 'passive', x: 0, y: -5, length: 2.54, orientation: 90, visible: true },
      ],
      shapes: [],
    };

    const valResult = kicad3DModelResolver.validateComponent3D(validFootprint, undefined, symbolDef);
    expect(valResult.valid).toBe(true);
    expect(valResult.errors).toHaveLength(0);
  });

  it('fails validation when symbol pin count exceeds footprint pad count', () => {
    const soic8Symbol: SymbolDefinition = {
      id: 'sym-soic8',
      name: 'LM358',
      library: 'Linear',
      description: 'Dual OpAmp',
      keywords: ['opamp'],
      category: 'IC',
      defaultPrefix: 'U',
      defaultFootprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
      pins: Array.from({ length: 8 }, (_, i) => ({
        id: `pin-${i + 1}`,
        number: String(i + 1),
        name: `P${i + 1}`,
        electricalType: 'passive',
        x: 0,
        y: i * 2.54,
        length: 2.54,
        orientation: 0,
        visible: true,
      })),
      shapes: [],
    };

    // Attempting to map 8-pin symbol onto a 2-pad resistor footprint
    const valResult = kicad3DModelResolver.validateComponent3D(validFootprint, undefined, soic8Symbol);
    expect(valResult.valid).toBe(false);
    expect(valResult.errors[0]).toContain('Pin count mismatch');
  });

  it('fails validation when pad coordinates are non-finite (NaN / Infinity)', () => {
    const corruptFootprint: PCBFootprintInstance = {
      ...validFootprint,
      pads: [
        { id: 'p1', number: '1', name: '1', type: 'smd', netId: 'net-1', netName: 'VCC', shape: 'rect', x: NaN, y: 0, width: 1.0, height: 1.3, layers: ['F.Cu'] },
      ],
    };

    const valResult = kicad3DModelResolver.validateComponent3D(corruptFootprint);
    expect(valResult.valid).toBe(false);
    expect(valResult.errors[0]).toContain('invalid non-finite coordinates');
  });

  it('fails validation when 3D model scale factor is non-positive or corrupt', () => {
    const invalidScaleFootprint: PCBFootprintInstance = {
      ...validFootprint,
      model3D: {
        ...validFootprint.model3D!,
        scaleX: -1.0, // Illegal negative scale
      },
    };

    const valResult = kicad3DModelResolver.validateComponent3D(invalidScaleFootprint);
    expect(valResult.valid).toBe(false);
    expect(valResult.errors[0]).toContain('scaleX must be positive finite');
  });

  it('causes resolve3DModel to return "validation_error" status on invalid component', () => {
    const corruptFootprint: PCBFootprintInstance = {
      ...validFootprint,
      pads: [
        { id: 'p1', number: '1', name: '1', type: 'smd', netId: 'net-1', netName: 'VCC', shape: 'rect', x: 0, y: 0, width: -2.0, height: 1.3, layers: ['F.Cu'] },
      ],
    };

    const res = kicad3DModelResolver.resolve3DModel(
      corruptFootprint.model3D,
      corruptFootprint.footprintDefId,
      corruptFootprint.reference,
      corruptFootprint
    );

    expect(res.status).toBe('validation_error');
    expect(res.validationErrors).toBeDefined();
    expect(res.validationErrors?.length).toBeGreaterThan(0);
    expect(res.modelFile).toBeUndefined();
    expect(res.bodyHeight).toBeUndefined();
  });
});

describe('KiCad 3D Model Cache & Project Overrides Engine', () => {
  beforeEach(() => {
    kicad3DModelCache.clear();
    kicad3DModelCache.clearAllProjectOverrides();
  });

  it('caches resolved model entries conforming to Requirement 6 schema', () => {
    kicad3DModelResolver.resolve3DModel(undefined, 'Resistor_SMD:R_0805_2012Metric', 'R1');

    const cached = kicad3DModelCache.get('R1') || kicad3DModelCache.get('Resistor_SMD:R_0805_2012Metric');
    expect(cached).toBeDefined();
    expect(cached?.modelName).toBe('R_0805_2012Metric.step');
    expect(cached?.modelFormat).toBe('step');
    expect(cached?.availabilityStatus).toBe('rendered_model_available');
    expect(cached?.isOfficial).toBe(true);
    expect(cached?.lastResolved).toBeGreaterThan(0);
  });

  it('normalizes KiCad WRL units (0.1 inch = 2.54mm)', () => {
    const rawScale = { x: 1.0, y: 1.0, z: 1.0 };
    const normalized = kicad3DModelCache.normalizeWRLScale(rawScale);

    expect(KICAD_WRL_SCALE_FACTOR).toBe(2.54);
    expect(normalized.x).toBeCloseTo(1 / 2.54, 5);
    expect(normalized.y).toBeCloseTo(1 / 2.54, 5);
    expect(normalized.z).toBeCloseTo(1 / 2.54, 5);
  });

  it('supports project custom overrides without mutating official KiCad assets', () => {
    // 1. Initially resolves official model
    const initial = kicad3DModelResolver.resolve3DModel(undefined, 'Resistor_SMD:R_0805_2012Metric', 'R1');
    expect(initial.status).toBe('resolved');
    expect(initial.isCustomOverride).toBe(false);

    // 2. Set project custom override for 'R1'
    kicad3DModelCache.setProjectOverride('R1', {
      customOffset: { x: 5.0, y: -2.0, z: 1.5 },
      customScale: { x: 1.2, y: 1.2, z: 1.2 },
      customRotation: { x: 90, y: 0, z: 45 },
      enabled: true,
      notes: 'Custom physical clearance test',
    });

    // 3. Resolve again — should pick up custom override
    const overridden = kicad3DModelResolver.resolve3DModel(undefined, 'Resistor_SMD:R_0805_2012Metric', 'R1');
    expect(overridden.isCustomOverride).toBe(true);
    expect(overridden.transform.offset.x).toBe(5.0);
    expect(overridden.transform.offset.y).toBe(-2.0);
    expect(overridden.transform.offset.z).toBe(1.5);
    expect(overridden.transform.scale.x).toBe(1.2);
    expect(overridden.transform.rotation.x).toBeCloseTo((90 * Math.PI) / 180, 5);

    // 4. Verify official catalog was NOT mutated
    expect(kicad3DModelResolver.getCatalogEntry('r_0805_2012metric')?.dimensions.length).toBe(2.0);

    // 5. Clear project override and verify resolution reverts to standard
    kicad3DModelCache.clearProjectOverride('R1');
    const reverted = kicad3DModelResolver.resolve3DModel(undefined, 'Resistor_SMD:R_0805_2012Metric', 'R1');
    expect(reverted.isCustomOverride).toBe(false);
    expect(reverted.transform.offset.x).toBe(0);
  });
});
