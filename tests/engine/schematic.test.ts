import { describe, expect, it } from 'vitest';
import { NetConnectivitySolver } from '../../src/core/schematic/connectivity';
import { SchematicAnnotator } from '../../src/core/schematic/annotator';
import { ERCEngine } from '../../src/features/erc/ercEngine';
import { ECOEngine } from '../../src/sync/ecoEngine';
import { AutoPlacer } from '../../src/core/pcb/autoPlacer';
import { DRCEngine } from '../../src/features/drc/drcEngine';
import { createDemoProject } from '../../src/examples/demoProject';
import { ApexProject, SchematicSheet, SchematicSymbolInstance } from '../../src/core/types';
import { SchematicHelper } from '../../src/core/schematic/helper';
import { board, label, symbol, wire } from './helpers';

const sheet = (patch: Partial<SchematicSheet>, id = 's1'): SchematicSheet => ({ id, name: id, fileName: `${id}.sch`, symbols: [], wires: [], labels: [], junctions: [], hierarchicalSheets: [], ...patch } as SchematicSheet);
const design = (...sheets: SchematicSheet[]): ApexProject => ({ ...board(), schematic: { sheets, activeSheetId: sheets[0].id } });
const tip = (s: SchematicSymbolInstance, n: string) => SchematicHelper.getSymbolPinWorldPosition(s, s.pins.find((p) => p.number === n)!);
const netOf = (p: ApexProject, ref: string, pin: string) => NetConnectivitySolver.solveProject(p.schematic).pins.find((x) => x.symbolRef === ref && x.pinNumber === pin)!.netName;

const r1 = symbol('device_r', 'R1', 50, 50);
const r2 = symbol('device_r', 'R2', 90, 50);
const [a1, a2, b1] = [tip(r1, '1'), tip(r1, '2'), tip(r2, '1')];

describe('Schematic nets', () => {
  it('joins pins at the two ends of a wire and nothing else', () => {
    const p = design(sheet({ symbols: [r1, r2], wires: [wire(a2.x, a2.y, b1.x, b1.y)] }));
    expect(netOf(p, 'R1', '2')).toBe(netOf(p, 'R2', '1'));
    expect(netOf(p, 'R1', '1')).not.toBe(netOf(p, 'R1', '2'));
  });

  it('does not join wires that only cross, unless there is a junction', () => {
    const cross = [wire(60, 20, 60, 30), wire(55, 25, 65, 25)];
    const labels = [label('A', 60, 20), label('B', 55, 25)];
    const nets = (junctions: SchematicSheet['junctions']) => {
      const r = NetConnectivitySolver.solveSheet(sheet({ wires: cross, labels, junctions }));
      return new Set(Object.values(r.wireNets)).size;
    };
    expect(nets([])).toBe(2);
    expect(nets([{ id: 'j', x: 60, y: 25 }])).toBe(1);
  });

  it('keeps local labels on their sheet and joins global labels across sheets', () => {
    const make = (type: 'local' | 'global') =>
      design(
        sheet({ symbols: [r1], labels: [label('SIG', a1.x, a1.y, type)] }, 's1'),
        sheet({ symbols: [r2], labels: [label('SIG', b1.x, b1.y, type)] }, 's2')
      );
    expect(netOf(make('global'), 'R1', '1')).toBe(netOf(make('global'), 'R2', '1'));
    expect(netOf(make('local'), 'R1', '1')).not.toBe(netOf(make('local'), 'R2', '1'));
  });
});

describe('Electrical rules check', () => {
  const codes = (p: ApexProject) => ERCEngine.run(p).map((v) => v.code);

  it('reports unconnected pins, repeated references and joined supplies', () => {
    const p = design(sheet({ symbols: [r1, { ...r2, reference: 'R1' }], labels: [label('+5V', a1.x, a1.y), label('+3V3', a1.x, a1.y)] }));
    expect(codes(p)).toEqual(expect.arrayContaining(['ERC001', 'ERC002', 'ERC007']));
  });

  it('finds nothing wrong with the reference design', () => {
    expect(ERCEngine.run(createDemoProject()).filter((v) => v.severity !== 'info')).toEqual([]);
  });
});

describe('Annotation', () => {
  it('numbers every part once, on all sheets', () => {
    const parts = [0, 1, 2, 3].map((i) => symbol('device_r', i === 1 ? 'R1' : 'R?', 20 * i, 0));
    const out = SchematicAnnotator.annotateProject({ sheets: [sheet({ symbols: parts.slice(0, 2) }), sheet({ symbols: parts.slice(2) }, 's2')], activeSheetId: 's1' });
    const refs = out.sheets.flatMap((s) => s.symbols.map((x) => x.reference)).sort();
    expect(refs).toEqual(['R1', 'R2', 'R3', 'R4']);
  });
});

describe('Schematic to board', () => {
  it('brings an empty board to the same parts and nets as the schematic, without overlaps', () => {
    const demo = createDemoProject();
    const empty = { ...demo, pcb: { ...demo.pcb, footprints: [], tracks: [], vias: [], zones: [] } };
    const { project } = ECOEngine.synchronize(empty);
    expect(project.pcb.footprints.map((f) => f.reference).sort()).toEqual(demo.pcb.footprints.map((f) => f.reference).sort());
    const nets = (p: ApexProject) => p.pcb.footprints.flatMap((f) => f.pads.map((d) => `${f.reference}.${d.number}=${d.netName || ''}`)).sort();
    expect(nets(project)).toEqual(nets(demo));
    const placed = AutoPlacer.placeComponents(project, { forceRegenerate: true });
    expect(DRCEngine.run(placed).filter((v) => v.code === 'DRC005' || v.code === 'DRC009' || v.code === 'DRC004')).toEqual([]);
  });

  it('keeps the place of existing parts and reports nothing to do for a board in sync', () => {
    const demo = createDemoProject();
    expect(ECOEngine.generateReport(demo).changes).toEqual([]);
    const moved = { ...demo, pcb: { ...demo.pcb, footprints: demo.pcb.footprints.map((f, i) => (i === 0 ? { ...f, x: f.x + 1 } : f)) } };
    expect(ECOEngine.applySync(moved).pcb.footprints[0].x).toBe(moved.pcb.footprints[0].x);
  });
});
