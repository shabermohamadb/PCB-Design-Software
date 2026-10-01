import { describe, it, expect } from 'vitest';
import { SchematicHelper } from '../../src/schematic/helper';
import { BUILTIN_SYMBOLS } from '../../src/library/database';
import { libraryRegistry } from '../../src/library/libraryRegistry';
import { CircuitGenerator } from '../../src/ai/circuitGenerator';
import { createEmptyProject } from '../../src/examples/demoProject';
import { SchematicSymbolInstance, SchematicWireSegment } from '../../src/core/types';

describe('Professional Schematic Canvas — Selection Bounds & Circuit Centering', () => {
  const resDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_r') || libraryRegistry.getSymbolById('sym_r')!;
  const capDef = BUILTIN_SYMBOLS.find((s) => s.id === 'device_c') || libraryRegistry.getSymbolById('sym_c')!;
  const ne555Def = BUILTIN_SYMBOLS.find((s) => s.id === 'ic_ne555') || libraryRegistry.getSymbolById('sym_ne555')!;

  it('1. getSymbolBoundingBox computes tight, accurate visual bounds without artificial 5mm padding', () => {
    const resistor: SchematicSymbolInstance = {
      id: 'sym_test_r1',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: 'Resistor_SMD:R_0805_2012Metric',
      x: 100,
      y: 100,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const bb = SchematicHelper.getSymbolBoundingBox(resistor);

    // In device_r: horizontal pins extend to x = -10 and +10 (total 20mm span)
    // and vertical body height is -2 to +2 (total 4mm span).
    const width = bb.maxX - bb.minX;
    const height = bb.maxY - bb.minY;

    // Tight bounds: exactly 0.5mm clearance on all sides
    // Width is exactly 20 + 2*0.5 = 21mm, Height is exactly 4 + 2*0.5 = 5mm.
    // Previously with artificial 5mm margins on all sides, height was >13mm!
    expect(width).toBeCloseTo(21.0, 1);
    expect(height).toBeCloseTo(5.0, 1);

    // Centered around symbol x=100, y=100
    expect((bb.minX + bb.maxX) / 2).toBeCloseTo(100, 1);
    expect((bb.minY + bb.maxY) / 2).toBeCloseTo(100, 1);
  });

  it('2. getSymbolBoundingBox correctly adjusts dimensions upon 90-degree rotation', () => {
    const resistor0: SchematicSymbolInstance = {
      id: 'sym_r_0',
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

    const resistor90: SchematicSymbolInstance = {
      id: 'sym_r_90',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '10k',
      footprint: '',
      x: 100,
      y: 100,
      rotation: 90,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const bb0 = SchematicHelper.getSymbolBoundingBox(resistor0);
    const bb90 = SchematicHelper.getSymbolBoundingBox(resistor90);

    const w0 = bb0.maxX - bb0.minX;
    const h0 = bb0.maxY - bb0.minY;
    const w90 = bb90.maxX - bb90.minX;
    const h90 = bb90.maxY - bb90.minY;

    // Upon 90 deg rotation, width and height swap within 0.5mm tolerance
    expect(Math.abs(w0 - h90)).toBeLessThan(0.5);
    expect(Math.abs(h0 - w90)).toBeLessThan(0.5);
  });

  it('3. calculateCircuitFitView calculates true bounding box and centers circuit at viewport midpoint', () => {
    // Simulate AI-generated circuit: Voltage Divider with two resistors and connecting wires
    let prj = createEmptyProject();
    const proposal = CircuitGenerator.generateVoltageDivider(prj, 'VIN', 'VOUT', '10k', '4.7k', { x: 150, y: 80 });
    prj = proposal.applyAction(prj);

    const sheet = prj.schematic.sheets[0];
    expect(sheet.symbols.length).toBe(2);
    expect(sheet.wires.length).toBeGreaterThanOrEqual(1);

    const viewportWidth = 1000;
    const viewportHeight = 700;

    const fit = SchematicHelper.calculateCircuitFitView(
      viewportWidth,
      viewportHeight,
      sheet.symbols,
      sheet.wires,
      { margin: 50, minZoom: 1.5, maxZoom: 3.6 }
    );

    // Verify zoom is within readable EDA range
    expect(fit.zoom).toBeGreaterThanOrEqual(1.5);
    expect(fit.zoom).toBeLessThanOrEqual(3.6);

    // Verify circuit center lands EXACTLY at viewport midpoint (viewportWidth / 2, viewportHeight / 2)
    const circuitCenterX = (fit.bounds.minX + fit.bounds.maxX) / 2;
    const circuitCenterY = (fit.bounds.minY + fit.bounds.maxY) / 2;

    const screenCenterX = circuitCenterX * fit.zoom + fit.pan.x;
    const screenCenterY = circuitCenterY * fit.zoom + fit.pan.y;

    expect(Math.abs(screenCenterX - viewportWidth / 2)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(screenCenterY - viewportHeight / 2)).toBeLessThanOrEqual(1.0);

    // Verify safe margins: all circuit elements land with at least 40px margin from borders
    sheet.symbols.forEach((sym) => {
      const symBB = SchematicHelper.getSymbolBoundingBox(sym);
      const sMinX = symBB.minX * fit.zoom + fit.pan.x;
      const sMaxX = symBB.maxX * fit.zoom + fit.pan.x;
      const sMinY = symBB.minY * fit.zoom + fit.pan.y;
      const sMaxY = symBB.maxY * fit.zoom + fit.pan.y;

      expect(sMinX).toBeGreaterThanOrEqual(40);
      expect(sMaxX).toBeLessThanOrEqual(viewportWidth - 40);
      expect(sMinY).toBeGreaterThanOrEqual(40);
      expect(sMaxY).toBeLessThanOrEqual(viewportHeight - 40);
    });
  });

  it('4. calculateCircuitFitView prevents small circuits from blowing up to excessive scale', () => {
    // Circuit with just one single resistor
    const singleResistor: SchematicSymbolInstance = {
      id: 'sym_single_r',
      symbolDefId: resDef.id,
      reference: 'R1',
      value: '100R',
      footprint: '',
      x: 100,
      y: 100,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const viewportWidth = 1200;
    const viewportHeight = 800;

    const fit = SchematicHelper.calculateCircuitFitView(
      viewportWidth,
      viewportHeight,
      [singleResistor],
      [],
      { maxZoom: 3.6 }
    );

    // Even though single resistor is small (~10mm), zoom must NOT exceed maxZoom 3.6 px/mm
    expect(fit.zoom).toBeLessThanOrEqual(3.6);
    expect(fit.zoom).toBeGreaterThanOrEqual(1.5);
  });

  it('5. Selection box of a component does NOT enclose nearby distinct components', () => {
    const r1: SchematicSymbolInstance = {
      id: 'sym_r1',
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

    // Adjacent resistor placed 30mm away
    const r2: SchematicSymbolInstance = {
      id: 'sym_r2',
      symbolDefId: resDef.id,
      reference: 'R2',
      value: '10k',
      footprint: '',
      x: 130,
      y: 100,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: resDef.pins,
    };

    const bb1 = SchematicHelper.getSymbolBoundingBox(r1);
    const bb2 = SchematicHelper.getSymbolBoundingBox(r2);

    // R1's tight selection box must not intersect R2's center (130, 100)
    expect(bb1.maxX).toBeLessThan(130);
    // R1 and R2 bounding boxes must be disjoint with clean positive gap
    expect(bb2.minX - bb1.maxX).toBeGreaterThan(5.0);
  });
});
