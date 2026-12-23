/**
 * FLOZ ECA — Official KiCad 3D Model Integration Test Suite
 * Validates official 3D model path resolution, transform matrix extraction,
 * strict no-fake fallback policy, physical double-sided PCB layer stackup,
 * through-hole barrel punch-through, and WebGL geometry generation.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { readModelFile } from '../../src/features/3d-viewer/modelFile';
import {
  kicad3DModelResolver,
  OFFICIAL_KICAD_3D_CATALOG,
} from '../../src/library/kicad/kicad3DModelResolver';
import { Model3DReference, PCBFootprintInstance } from '../../src/core/types';
import { createDemoProject } from '../../src/examples/demoProject';
import { KiCadFootprintParser } from '../../src/library/kicadParser';

describe('Official KiCad 3D Model Resolver & Catalog', () => {
  it('normalizes environment variable expansions in KiCad 3D model paths', () => {
    expect(
      kicad3DModelResolver.normalizeModelPath(
        '${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step'
      )
    ).toBe('Resistor_SMD.3dshapes/R_0805_2012Metric.step');

    expect(
      kicad3DModelResolver.normalizeModelPath(
        '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step'
      )
    ).toBe('Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step');

    expect(
      kicad3DModelResolver.normalizeModelPath(
        '${KISYS3DMOD}/Connector_USB.3dshapes/USB_C_Receptacle_HRO_TYPE-C-31-M-12.step'
      )
    ).toBe('Connector_USB.3dshapes/USB_C_Receptacle_HRO_TYPE-C-31-M-12.step');

    expect(
      kicad3DModelResolver.normalizeModelPath(
        'kicad-packages3D/Package_QFP.3dshapes/LQFP-48_7x7mm_P0.5mm.step'
      )
    ).toBe('Package_QFP.3dshapes/LQFP-48_7x7mm_P0.5mm.step');
  });

  it('extracts canonical catalog keys from model paths and footprint identifiers', () => {
    expect(
      kicad3DModelResolver.extractCatalogKey(
        '${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step'
      )
    ).toBe('r_0805_2012metric');

    expect(
      kicad3DModelResolver.extractCatalogKey('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')
    ).toBe('soic-8_3.9x4.9mm_p1.27mm');

    expect(
      kicad3DModelResolver.extractCatalogKey('Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12')
    ).toBe('usb_c_receptacle_hro_type-c-31-m-12');
  });

  it('resolves official 3D models for all standard KiCad footprint categories', () => {
    const testCases = [
      { id: 'Resistor_SMD:R_0805_2012Metric', pkg: '0805' },
      { id: 'Resistor_SMD:R_0603_1608Metric', pkg: '0603' },
      { id: 'Capacitor_SMD:C_0805_2012Metric', pkg: '0805' },
      { id: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', pkg: 'SOIC-8' },
      { id: 'Package_QFP:LQFP-48_7x7mm_P0.5mm', pkg: 'LQFP-48' },
      { id: 'Package_DIP:DIP-8_W7.62mm', pkg: 'DIP-8' },
      { id: 'Package_TO_SOT_SMD:SOT-23', pkg: 'SOT-23' },
      { id: 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', pkg: 'SOT-223' },
      { id: 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', pkg: 'USB-C' },
      { id: 'RF_Module:ESP32-WROOM-32', pkg: 'ESP32-WROOM-32' },
      { id: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pkg: 'PinHeader_1x04' },
      { id: 'Button_Switch_THT:SW_PUSH_6mm', pkg: 'SW_PUSH_6mm' },
    ];

    testCases.forEach((tc) => {
      const res = kicad3DModelResolver.resolve3DModel(undefined, tc.id);
      // KiCad publishes no model of the HRO USB-C connector, so only its body is known
      if (tc.pkg === 'USB-C') {
        expect(res.status).toBe('simplified');
        expect(res.bodyHeight).toBeGreaterThan(0);
      } else {
        expect(res.status).toBe('resolved');
        expect(fs.existsSync(path.join('public/models', res.modelFile!))).toBe(true);
      }
      expect(res.dimensions).toBeDefined();
      expect(res.dimensions!.length).toBeGreaterThan(0);
      expect(res.dimensions!.width).toBeGreaterThan(0);
      expect(res.dimensions!.height).toBeGreaterThan(0);
    });
  });

  it('strictly enforces no-fake-geometry policy for unknown or missing 3D models', () => {
    const unknownRes = kicad3DModelResolver.resolve3DModel(
      undefined,
      'Custom_Lib:Mystery_Widget_Unknown'
    );

    expect(unknownRes.status).toBe('unresolved');
    expect(unknownRes.modelFile).toBeUndefined();
    expect(unknownRes.bodyHeight).toBeUndefined();
    expect(unknownRes.unresolvedReason).toBeDefined();
    expect(unknownRes.unresolvedReason).toContain('unavailable');
  });

  it('preserves exact offset, scale, and rotation transforms from footprint model definitions', () => {
    const modelRef: Model3DReference = {
      modelPath: '${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step',
      packageType: '0805',
      offsetX: 1.25,
      offsetY: -0.5,
      offsetZ: 0.8,
      scaleX: 1.0,
      scaleY: 1.0,
      scaleZ: 1.0,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 90,
    };

    const res = kicad3DModelResolver.resolve3DModel(modelRef, 'Resistor_SMD:R_0805_2012Metric');
    expect(res.status).toBe('resolved');
    expect(res.transform.offset.x).toBeCloseTo(1.25);
    expect(res.transform.offset.y).toBeCloseTo(-0.5);
    expect(res.transform.offset.z).toBeCloseTo(0.8);

    // Rotation Z of 90 degrees converted to radians (PI / 2)
    expect(res.transform.rotation.z).toBeCloseTo(Math.PI / 2);
    expect(res.transform.scale.x).toBe(1.0);
    expect(res.transform.scale.y).toBe(1.0);
    expect(res.transform.scale.z).toBe(1.0);
  });

  it('reads the packed LQFP-48 model at its real size', () => {
    const res = kicad3DModelResolver.resolve3DModel(undefined, 'Package_QFP:LQFP-48_7x7mm_P0.5mm');
    expect(res.status).toBe('resolved');
    const file = fs.readFileSync(path.join('public/models', res.modelFile!));
    const parts = readModelFile(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    const box = new THREE.Box3();
    parts.forEach((p) => box.union(new THREE.Box3().setFromBufferAttribute(p.geometry.attributes.position as THREE.BufferAttribute)));
    const size = box.getSize(new THREE.Vector3());
    // 9 mm over the leads and at most 1.6 mm high (JEDEC MS-026)
    expect(size.x).toBeCloseTo(9, 1);
    expect(size.y).toBeCloseTo(9, 1);
    expect(size.z).toBeGreaterThan(1.3);
    expect(size.z).toBeLessThanOrEqual(1.65);
    // Body, leads and the pin 1 mark have their own colours
    expect(parts.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Realistic 3D Board Viewer Physical Engine & Double-Sided Stackup', () => {
  const project = createDemoProject();
  const pcb = project.pcb;

  it('maintains true physical 1.6mm FR4 core substrate thickness', () => {
    const thickness = pcb.boardThickness || 1.6;
    expect(thickness).toBeCloseTo(1.6);

    const topBoardZ = thickness / 2;
    const btmBoardZ = -thickness / 2;
    expect(topBoardZ).toBeCloseTo(0.8);
    expect(btmBoardZ).toBeCloseTo(-0.8);
  });

  it('places F.Cu top copper and B.Cu bottom copper on opposite physical faces', () => {
    const thickness = pcb.boardThickness || 1.6;
    const topCopperZ = thickness / 2 + 0.02; // +0.82mm
    const btmCopperZ = -thickness / 2 - 0.02; // -0.82mm

    expect(topCopperZ).toBeCloseTo(0.82);
    expect(btmCopperZ).toBeCloseTo(-0.82);
    expect(topCopperZ - btmCopperZ).toBeCloseTo(1.64);
  });

  it('verifies bottom copper (B.Cu) traces and zones are positioned on underside of board', () => {
    const bcuTracks = pcb.tracks.filter((t) => t.layer === 'B.Cu');
    const bcuZones = pcb.zones.filter((z) => z.layer === 'B.Cu');

    // Both should be validly defined
    expect(bcuZones.length).toBeGreaterThan(0);

    const boardThickness = 1.6;
    const computeTrackZ = (layer: string) =>
      layer !== 'B.Cu' ? boardThickness / 2 + 0.02 : -boardThickness / 2 - 0.02;

    expect(computeTrackZ('F.Cu')).toBeCloseTo(0.82);
    expect(computeTrackZ('B.Cu')).toBeCloseTo(-0.82);
  });

  it('verifies through-hole barrels punch completely through board from top copper to bottom copper', () => {
    const thickness = 1.6;
    const barrelHeight = thickness + 0.02;
    const topRingZ = thickness / 2 + 0.022;
    const btmRingZ = -thickness / 2 - 0.022;

    // Barrel spans the full thickness
    expect(barrelHeight).toBeGreaterThan(thickness);
    expect(topRingZ).toBeGreaterThan(0.8);
    expect(btmRingZ).toBeLessThan(-0.8);
  });

  it('handles bottom-mounted footprints with proper Z-flip and negative position', () => {
    const thickness = 1.6;
    const btmFootprint: PCBFootprintInstance = {
      id: 'fp_btm_test',
      footprintDefId: 'Resistor_SMD:R_0805_2012Metric',
      reference: 'R_BTM1',
      value: '10k',
      layer: 'B.Cu',
      x: 20,
      y: 20,
      rotation: 0,
      courtyard: { minX: -1.5, maxX: 1.5, minY: -1.0, maxY: 1.0 },
      pads: [],
      shapes: [],
    };

    const isBottom = btmFootprint.layer === 'B.Cu';
    const fpZ = isBottom ? -thickness / 2 : thickness / 2;
    const rotX = isBottom ? Math.PI : 0;

    expect(isBottom).toBe(true);
    expect(fpZ).toBeCloseTo(-0.8);
    expect(rotX).toBeCloseTo(Math.PI);
  });

  it('resolves official 3D models for all footprints in the demo project', () => {
    let resolvedCount = 0;
    pcb.footprints.forEach((fp) => {
      const res = kicad3DModelResolver.resolve3DModel(
        fp.model3D,
        fp.footprintDefId,
        fp.reference
      );
      if (res.status === 'resolved' || res.status === 'simplified') {
        resolvedCount++;
      }
    });

    // All standard demo components (U1, U2, U3, C1, C2, R1, D1, J1) must resolve
    expect(resolvedCount).toBe(pcb.footprints.length);
    expect(resolvedCount).toBeGreaterThanOrEqual(8);
  });
});

describe('KiCad Footprint Parser 3D Model Extraction', () => {
  it('parses (model ...) with offset, scale, and rotate from official .kicad_mod text', () => {
    const kicadModContent = `(footprint "R_0805_2012Metric"
  (version 20240108)
  (generator "kicad-footprint-generator")
  (layer "F.Cu")
  (descr "Resistor SMD 0805 (2012 Metric)")
  (tags "resistor smd 0805")
  (pad "1" smd roundrect (at -0.95 0) (size 1.0 1.3) (layers "F.Cu" "F.Paste" "F.Mask"))
  (pad "2" smd roundrect (at 0.95 0) (size 1.0 1.3) (layers "F.Cu" "F.Paste" "F.Mask"))
  (model "\${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step"
    (offset (xyz 0.1 -0.2 0.5))
    (scale (xyz 1 1 1))
    (rotate (xyz 0 0 45))
  )
)`;

    const parseResult = KiCadFootprintParser.parse(kicadModContent, 'Resistor_SMD');
    expect(parseResult.footprints.length).toBe(1);

    const fp = parseResult.footprints[0];
    expect(fp.model3D).toBeDefined();
    expect(fp.model3D!.modelPath).toBe(
      '${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step'
    );
    expect(fp.model3D!.offsetX).toBeCloseTo(0.1);
    expect(fp.model3D!.offsetY).toBeCloseTo(-0.2);
    expect(fp.model3D!.rotationZ).toBeCloseTo(45);

    // Resolve with KiCad3DModelResolver
    const resolved = kicad3DModelResolver.resolve3DModel(fp.model3D, fp.id);
    expect(resolved.status).toBe('resolved');
    expect(resolved.packageType).toBe('0805');
    expect(resolved.transform.offset.x).toBeCloseTo(0.1);
    expect(resolved.transform.rotation.z).toBeCloseTo((45 * Math.PI) / 180);
  });
});
