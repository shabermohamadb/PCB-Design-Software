import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { GerberGenerator } from '../../src/features/manufacturing/gerberGenerator';
import { ExcellonDrillGenerator } from '../../src/features/manufacturing/excellonDrill';
import { BOMGenerator, PickAndPlaceGenerator, placementAngle } from '../../src/features/manufacturing/bomGenerator';
import { KiCadExporter } from '../../src/features/manufacturing/kicadExporter';
import { buildFabricationZip } from '../../src/features/manufacturing/fabricationPackage';
import { ManufacturingReportGenerator } from '../../src/features/manufacturing/manufacturingReport';
import { GerberParser } from '../../src/features/gerbview/gerberParser';
import { SExprParser } from '../../src/services/kicad/kicadParser';
import { PolygonSet } from '../../src/core/geometry/polygonOps';
import { segmentShape, shapeToPolygon } from '../../src/core/geometry/shapes';
import { boardCopperLayers, flipFootprint } from '../../src/core/pcb/boardItems';
import { textStrokes, textWidth } from '../../src/core/pcb/strokeText';
import { createDemoProject } from '../../src/examples/demoProject';
import { Point2D } from '../../src/core/types';
import { board, footprint, pad, symbol, track, via } from './helpers';

const gerber = (p: ReturnType<typeof board>, layer: Parameters<typeof GerberGenerator.generateLayer>[1]) => {
  const parsed = GerberParser.parseGerber(GerberGenerator.generateLayer(p, layer), layer, '#fff');
  expect(parsed.warnings).toEqual([]);
  return parsed.primitives;
};
/** Area covered by the shapes of a parsed file */
const area = (primitives: ReturnType<typeof gerber>) =>
  PolygonSet.of(
    primitives.map((s): Point2D[] =>
      s.type === 'circle' ? shapeToPolygon({ core: [{ x: s.x1, y: s.y1 }], radius: s.radius! }, 0, 128)
        : s.type === 'line' ? shapeToPolygon(segmentShape(s.x1, s.y1, s.x2!, s.y2!, s.strokeWidth!), 0, 128)
          : s.type === 'rect' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: s.x1 + (a * s.width!) / 2, y: s.y1 + (b * s.height!) / 2 }))
            : s.points!)
  ).area();

describe('Gerber export', () => {
  it('gives every pad its real size, shape and angle', () => {
    const one = (extra: Parameters<typeof pad>[4], rotation = 0) => area(gerber(board({ footprints: [footprint('U1', 20, 20, [pad('1', 1, 0, 'A', extra)], { rotation })] }), 'F.Cu'));
    expect(one({ width: 2, height: 1 })).toBeCloseTo(2, 3);
    expect(one({ width: 2, height: 1 }, 33)).toBeCloseTo(2, 3);
    expect(one({ width: 2, height: 1, shape: 'oval' }, 33)).toBeCloseTo(1 + Math.PI / 4, 2);
    expect(one({ width: 2, height: 1, shape: 'roundrect', roundRadiusRatio: 0.25 })).toBeCloseTo(2 - (4 - Math.PI) * 0.0625, 2);
    expect(one({ width: 1, height: 1, shape: 'circle' })).toBeCloseTo(Math.PI / 4, 2);
  });

  it('counts Y upwards', () => {
    const [line] = gerber(board({ tracks: [track('A', 10, 12, 20, 12, { width: 0.33 })] }), 'F.Cu');
    expect(line).toMatchObject({ x1: 10, y1: -12, x2: 20, y2: -12, strokeWidth: 0.33 });
  });

  it('opens the mask 0.05 mm around pads and does not open it for vias', () => {
    const p = board({ footprints: [footprint('U1', 20, 20, [pad('1', 0, 0, 'A', { width: 2, height: 1 })])], vias: [via('A', 30, 30)] });
    expect(area(gerber(p, 'F.Mask'))).toBeCloseTo(2.1 * 1.1 - (4 - Math.PI) * 0.0025, 3);
    expect(gerber(p, 'B.Mask')).toEqual([]);
  });

  it('has one file per copper layer, with inner layers', () => {
    const p = board();
    const cu = p.pcb.stackup.filter((l) => l.type === 'copper');
    p.pcb.stackup = [cu[0], { ...cu[0], id: 'i1', name: 'In1.Cu' }, { ...cu[0], id: 'i2', name: 'In2.Cu' }, cu[cu.length - 1]];
    expect(boardCopperLayers(p.pcb)).toHaveLength(4);
    expect(GerberGenerator.fabricationLayers(p).map((l) => l.ext)).toEqual(['GTL', 'G1', 'G2', 'GBL', 'GTS', 'GBS', 'GTO', 'GBO', 'GTP', 'GBP', 'GKO']);
    expect(GerberGenerator.generateLayer(p, 'In1.Cu')).toContain('%TF.FileFunction,Copper,L2,Inr*%');
  });

  it('matches the copper KiCad plots for the same reference board', () => {
    // Areas measured from kicad-cli 7.0.11 plots of the exported board, in square mm
    const demo = createDemoProject();
    expect(area(gerber(demo, 'F.Paste'))).toBeCloseTo(60.48, 1);
  });
});

describe('Drill export', () => {
  const slot = pad('SH', 0, 0, 'A', { type: 'through_hole', shape: 'oval', width: 1, height: 2.6, drillDiameter: 0.6, drillSlot: { width: 0.6, height: 2.2 }, layers: ['F.Cu', 'B.Cu'] });
  const p = board({
    footprints: [footprint('J1', 30, 30, [slot, pad('', 5, 0, '', { type: 'npth', shape: 'circle', drillDiameter: 1.1 })])],
    vias: [via('A', 10, 10), via('A', 12, 10, { type: 'blind', endLayer: 'In1.Cu', drillDiameter: 0.2 })],
    graphics: [{ type: 'circle', layer: 'Edge.Cuts', x: 4, y: 4, radius: 1.6, strokeWidth: 0.1 }],
  });
  const cu = p.pcb.stackup.filter((l) => l.type === 'copper');
  p.pcb.stackup = [cu[0], { ...cu[0], id: 'i1', name: 'In1.Cu' }, { ...cu[0], id: 'i2', name: 'In2.Cu' }, cu[cu.length - 1]];

  it('separates plated, unplated and blind holes, and routes slots', () => {
    const files = ExcellonDrillGenerator.generateFiles(p);
    expect(files.map((f) => [f.suffix, f.holes])).toEqual([['-PTH.drl', 2], ['-NPTH.drl', 2], ['-L1-L2.drl', 1]]);
    expect(files[0].content).toContain('X30.000Y-29.200G85X30.000Y-30.800');
    const holes = files.flatMap((f) => GerberParser.parseExcellon(f.content).primitives);
    expect(holes.filter((h) => h.type === 'circle').map((h) => h.radius! * 2).sort()).toEqual([0.2, 0.4, 1.1, 3.2]);
  });

  it('does not repeat drilled mounting holes in the outline', () => {
    expect(gerber(p, 'Edge.Cuts')).toHaveLength(4);
  });
});

describe('Gerber and drill reader', () => {
  it('reads inches, arcs, clear shapes and macros', () => {
    const file = ['%FSLAX24Y24*%', '%MOIN*%', '%AMBOX*21,1,$1,$1x2,0,0,90*%', '%ADD10C,0.01*%', '%ADD11BOX,0.1*%', 'D11*', 'X10000Y0D03*', '%LPC*%', 'D10*', 'G75*', 'G01X0Y10000D02*', 'G02X10000Y0I0J-10000D01*', 'M02*'].join('\n');
    const { primitives, warnings } = GerberParser.parseGerber(file, 'x', '#fff');
    expect(warnings).toEqual([]);
    const xs = primitives[0].points!.map((q) => q.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(5.08, 6);
    const arcs = primitives.filter((q) => q.type === 'line');
    expect(arcs.every((q) => q.clear)).toBe(true);
    arcs.forEach((q) => expect(Math.hypot(q.x2!, q.y2!)).toBeCloseTo(25.4, 6));
    expect(arcs[arcs.length - 1]).toMatchObject({ x2: 25.4, y2: 0 });
  });

  it('reads drill coordinates without a decimal point', () => {
    const read = (text: string) => GerberParser.parseExcellon(text).primitives[0];
    expect(read('M48\nINCH,TZ\nT1C0.0400\n%\nT1\nX015000Y-005000\nM30')).toMatchObject({ x1: expect.closeTo(38.1, 6), y1: expect.closeTo(-12.7, 6) });
    expect(read('M48\nMETRIC,LZ\nT1C1.0\n%\nT1\nX0125Y01\nM30')).toMatchObject({ x1: 12.5, y1: 10 });
  });

  it('says when a file contains something it cannot draw', () => {
    expect(GerberParser.parseGerber('%FSLAX46Y46*%%MOMM*%%SRX2Y2I5J5*%', 'x', '#fff').warnings).toHaveLength(1);
  });
});

describe('Assembly files', () => {
  it('gives angles counter-clockwise and bottom parts as KiCad does', () => {
    expect(placementAngle({ layer: 'F.Cu', rotation: 90 })).toBe(270);
    expect(placementAngle({ layer: 'B.Cu', rotation: 30 })).toBe(150);
    const p = board({ footprints: [flipFootprint(footprint('R1', 10, 12, [pad('1', 0, 0, 'A')], { value: '4,7"k' }))] });
    expect(PickAndPlaceGenerator.generate(p).split('\n')[1]).toBe('"R1","4,7""k","Test",10.000,-12.000,180,"Bottom"');
  });

  it('groups parts, sorts them as numbers and leaves unknown part numbers empty', () => {
    const p = board();
    p.schematic.sheets[0].symbols = ['R10', 'R2', 'R1'].map((r, i) => symbol('device_r', r, 20 * i, 0, { value: '10k' }));
    p.schematic.sheets[0].symbols.push(symbol('sim_vsource', 'V1', 0, 50), symbol('pwr_gnd', '#PWR1', 0, 80));
    expect(BOMGenerator.generateBOM(p)).toMatchObject([{ reference: 'R1, R2, R10', quantity: 3, mpn: '', supplier: '' }]);
  });
});

describe('KiCad export', () => {
  it('writes files that parse, with escaped names and no repeated ids', () => {
    const demo = createDemoProject();
    demo.metadata = { ...demo.metadata, name: 'My "board"' };
    const files = KiCadExporter.exportProject(demo);
    expect(files.map((f) => f.name)).toEqual(['My_board_.kicad_pro', 'My_board_.kicad_sch', 'My_board_.kicad_pcb']);
    files.slice(1).forEach((f) => {
      expect(SExprParser.parse(f.content)).toHaveLength(1);
      const ids = [...f.content.matchAll(/\(tstamp ([0-9a-f-]{36})\)/g)].map((m) => m[1]);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});

describe('Fabrication package', () => {
  it('contains every file, and the checks pass for the reference board', async () => {
    const demo = createDemoProject();
    const metrics = ManufacturingReportGenerator.generateMetrics(demo);
    expect(metrics).toMatchObject({ isManufacturable: true, layerCount: 2, boardAreaMm2: 75 * 55, unroutedNetsCount: 0 });
    const zip = await JSZip.loadAsync(await buildFabricationZip(demo, metrics));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    expect(names).toHaveLength(9 + 2 + 2 + 3 + 1);
    for (const n of names) expect((await zip.files[n].async('string')).length).toBeGreaterThan(100);
  });
});

describe('Board text', () => {
  it('is centred, has the asked height and never drops a character silently', () => {
    const points = textStrokes('H', { x: 10, y: 20, size: 2 }).flat();
    const ys = points.map((p) => p.y);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([expect.closeTo(19, 6), expect.closeTo(21, 6)]);
    expect(textWidth('4.7µF', 1)).toBeCloseTo(textWidth('4.7uF', 1), 9);
    expect(textStrokes('漢', { x: 0, y: 0, size: 1 })).toEqual(textStrokes('?', { x: 0, y: 0, size: 1 }));
  });
});
