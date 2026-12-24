import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { SchematicSheet } from '../../src/core/types';
import { ProjectSerializer } from '../../src/core/models/serialization';
import { NetConnectivitySolver } from '../../src/core/schematic/connectivity';
import { flipItems, mirrorItems, moveItems, rotateItems } from '../../src/core/schematic/sheetEdit';
import { createBlankProject } from '../../src/examples/demoProject';
import { validationSheet } from './validationSheet';

const nets = (sheet: SchematicSheet) =>
  Object.values(NetConnectivitySolver.solveSheet(sheet).netGraph.nets).map((n) => n.pins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort().join(' ')).filter(Boolean).sort();

/** Written by hand from the purpose of the circuit */
const EXPECTED: Record<string, string> = {
  'Net-(C1-Pad1)': 'C1.1 J1.1 U1.1 U1.3',
  GND: 'C1.2 C2.2 C3.1 J1.4 J2.4 Q1.2 U1.2 U2.1',
  '+3.3V': 'C2.1 D1.K J2.1 R1.1 U1.5 U2.4 U2.8',
  'Net-(C3-Pad2)': 'C3.2 R2.1 U2.2 U2.6',
  'Net-(C4-Pad2)': 'C4.2 R3.2 U2.3',
  'Net-(D1-PadA)': 'D1.A Q1.3',
  SENSE: 'J2.2 R4.2',
  'Net-(Q1-Pad1)': 'Q1.1 R3.1 R4.1',
  'Net-(R1-Pad2)': 'R1.2 R2.2 U2.7',
  'Net-(C4-Pad1)': 'C4.1',
  'Net-(J1-Pad2)': 'J1.2',
  'Net-(J1-Pad3)': 'J1.3',
  'Net-(J2-Pad3)': 'J2.3',
  'Net-(U2-Pad5)': 'U2.5',
};

describe('Validation schematic', () => {
  const sheet = validationSheet();
  const project = { ...createBlankProject('Validation'), schematic: { activeSheetId: sheet.id, sheets: [sheet] } };

  it('has every intended connection and no other', () => {
    const { netGraph } = NetConnectivitySolver.solveSheet(sheet);
    expect(Object.fromEntries(Object.values(netGraph.nets).map((n) => [n.name, n.pins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort().join(' ')]))).toEqual(EXPECTED);
  });

  it('has the netlist that KiCad 7.0.11 finds in the exported schematic', () => {
    // Made with `npm run check:kicad`, which also compares randomly wired sheets
    const text = fs.readFileSync('tests/fixtures/validation.kicad.net', 'utf8');
    const kicad = text.split('(net ').slice(1).map((n) => [...n.matchAll(/\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)/g)].map((m) => `${m[1]}.${m[2]}`).sort().join(' ')).sort();
    expect(nets(sheet)).toEqual(kicad);
  });

  it('reports exactly the pins and the wire that were left open', () => {
    const found = NetConnectivitySolver.solveSheet(sheet);
    expect(found.unconnectedPins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort()).toEqual(['C4.1', 'J1.2', 'J1.3', 'J2.3', 'U2.5']);
    expect(found.floatingWires).toHaveLength(1);
    // Both ends of the loose wire, and the two stubs that stick out of the joined crossing
    const steps = found.danglingWires.map((d) => `${Math.round(d.point.x / 1.27)},${Math.round(d.point.y / 1.27)}`).sort();
    expect(steps).toEqual(['140,105', '15,100', '150,110', '25,100']);
  });

  it('keeps its nets when it is saved and reopened', () => {
    const read = ProjectSerializer.deserialize(ProjectSerializer.serialize(project)).schematic.sheets[0];
    expect(read.wires).toEqual(sheet.wires);
    expect(nets(read)).toEqual(nets(sheet));
  });

  it('keeps its nets when any part is moved, turned or mirrored', () => {
    const before = nets(sheet);
    const changed: string[] = [];
    sheet.symbols.forEach((s) => {
      const item = [{ kind: 'symbol' as const, id: s.id }];
      const edits = { right: moveItems(sheet, item, 2.54, 0), up: moveItems(sheet, item, 0, -3.81), far: moveItems(sheet, item, 12.7, 162.56), turn: rotateItems(sheet, item), mirror: mirrorItems(sheet, item), flip: flipItems(sheet, item) };
      Object.entries(edits).forEach(([name, edited]) => {
        const after = nets(edited);
        if (before.some((g) => !after.some((h) => g.split(' ').every((p) => h.split(' ').includes(p))))) changed.push(`${s.reference} ${name}: lost`);
        else if (name === 'far' && after.join() !== before.join()) changed.push(`${s.reference} ${name}: joined`);
      });
    });
    expect(changed).toEqual([]);
  });
});
