import { describe, expect, it } from 'vitest';
import { SchematicData, SchematicSheet } from '../../src/core/types';
import { emptySheet } from '../../src/core/models/projectDefaults';
import { NetConnectivitySolver } from '../../src/core/schematic/connectivity';
import { SchematicHelper } from '../../src/core/schematic/helper';
import { addWirePath, copyItems, createSymbol, deleteItems, hitTest, itemsInBox, mirrorItems, moveItems, nearestConnection, pasteItems, rotateItems } from '../../src/core/schematic/sheetEdit';
import { libraryRegistry } from '../../src/services/libraries/libraryRegistry';
import { createDemoProject } from '../../src/examples/demoProject';

const symbol = (id: string) => libraryRegistry.getSymbolById(id)!;

function place(sheet: SchematicSheet, id: string, x: number, y: number, rotation: 0 | 90 | 180 | 270 = 0) {
  const s = createSymbol(symbol(id), { x, y }, sheet.symbols, { rotation });
  return { sheet: { ...sheet, symbols: [...sheet.symbols, s] }, part: s };
}
const pin = (sheet: SchematicSheet, id: string, number: string) => {
  const s = sheet.symbols.find((x) => x.id === id)!;
  return SchematicHelper.getSymbolPinWorldPosition(s, s.pins.find((p) => p.number === number)!);
};
/** Pins that are joined, without regard to net names */
const groups = (sheet: SchematicSheet) =>
  Object.values(NetConnectivitySolver.solveSheet(sheet).netGraph.nets)
    .map((n) => n.pins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort().join(' '))
    .filter((g) => g.includes(' '))
    .sort();
const rightAngled = (sheet: SchematicSheet) => sheet.wires.every((w) => Math.abs(w.x1 - w.x2) < 1e-3 || Math.abs(w.y1 - w.y2) < 1e-3);

function twoResistors() {
  const a = place(emptySheet('s1', 'Main', 1), 'device_r', 50.8, 50.8);
  const b = place(a.sheet, 'device_r', 101.6, 50.8);
  let sheet = b.sheet;
  const from = pin(sheet, a.part.id, '2');
  const to = pin(sheet, b.part.id, '1');
  sheet = addWirePath(sheet, [from, to]);
  return { sheet, r1: a.part, r2: b.part };
}

describe('Editing a schematic sheet', () => {
  it('joins two parts with a wire', () => {
    const { sheet } = twoResistors();
    expect(sheet.wires).toHaveLength(1);
    expect(groups(sheet)).toEqual(['R1.2 R2.1']);
  });

  it('bends the wire and keeps it connected when a part moves', () => {
    const { sheet, r2 } = twoResistors();
    const moved = moveItems(sheet, [{ kind: 'symbol', id: r2.id }], 12.7, 25.4);
    expect(groups(moved)).toEqual(['R1.2 R2.1']);
    expect(moved.wires).toHaveLength(2);
    expect(rightAngled(moved)).toBe(true);
    const back = moveItems(moved, [{ kind: 'symbol', id: r2.id }], -12.7, -25.4);
    expect(groups(back)).toEqual(['R1.2 R2.1']);
    expect(back.wires).toHaveLength(1);
  });

  it('keeps a corner in place when the part moves along the wire', () => {
    const { sheet, r2 } = twoResistors();
    const bent = moveItems(sheet, [{ kind: 'symbol', id: r2.id }], 0, 25.4);
    const slid = moveItems(bent, [{ kind: 'symbol', id: r2.id }], 5.08, 0);
    expect(slid.wires).toHaveLength(bent.wires.length);
    expect(groups(slid)).toEqual(['R1.2 R2.1']);
  });

  it('keeps every connection when parts turn or are mirrored', () => {
    const { sheet, r1, r2 } = twoResistors();
    let s = sheet;
    for (let i = 0; i < 4; i++) {
      s = rotateItems(s, [{ kind: 'symbol', id: r2.id }]);
      expect(groups(s)).toEqual(['R1.2 R2.1']);
      expect(rightAngled(s)).toBe(true);
    }
    s = mirrorItems(s, [{ kind: 'symbol', id: r1.id }]);
    expect(groups(s)).toEqual(['R1.2 R2.1']);
  });

  it('keeps a branch connected when the part on one arm moves', () => {
    const { sheet, r2 } = twoResistors();
    const c = place(sheet, 'device_c', 76.2, 76.2);
    const top = pin(c.sheet, c.part.id, '1');
    const joined = addWirePath(c.sheet, [top, { x: top.x, y: sheet.wires[0].y1 }]);
    expect(joined.junctions).toHaveLength(1);
    const before = groups(joined);
    expect(before.some((g) => g.split(' ').length === 3)).toBe(true);
    for (const [dx, dy] of [[0, 20.32], [25.4, 0], [-5.08, -30.48]]) {
      expect(groups(moveItems(joined, [{ kind: 'symbol', id: r2.id }], dx, dy))).toEqual(before);
      expect(groups(moveItems(joined, [{ kind: 'symbol', id: c.part.id }], dx, dy))).toEqual(before);
    }
  });

  it('slides an attached wire sideways and leaves the pins connected', () => {
    const { sheet } = twoResistors();
    const slid = moveItems(sheet, [{ kind: 'wire', id: sheet.wires[0].id }], 10, 7.62);
    expect(groups(slid)).toEqual(['R1.2 R2.1']);
    expect(slid.wires).toHaveLength(3);
  });

  it('adds a wire when parts that touch directly are pulled apart', () => {
    const a = place(emptySheet('s1', 'Main', 1), 'device_r', 50.8, 50.8);
    const p2 = pin(a.sheet, a.part.id, '2');
    const probe = place(a.sheet, 'device_r', 0, 0);
    const p1 = pin(probe.sheet, probe.part.id, '1');
    const touching = place(a.sheet, 'device_r', p2.x - p1.x, p2.y - p1.y);
    expect(groups(touching.sheet)).toEqual(['R1.2 R2.1']);
    const apart = moveItems(touching.sheet, [{ kind: 'symbol', id: touching.part.id }], 25.4, 0);
    expect(groups(apart)).toEqual(['R1.2 R2.1']);
    expect(apart.wires).toHaveLength(1);
  });

  it('deletes a part together with the wire that led only to it', () => {
    const { sheet, r2 } = twoResistors();
    expect(deleteItems(sheet, [{ kind: 'symbol', id: r2.id }]).wires).toHaveLength(0);
  });

  it('pastes a copy with new references and the same connections', () => {
    const { sheet } = twoResistors();
    const all = itemsInBox(sheet, { minX: 0, minY: 0, maxX: 200, maxY: 200 }, false);
    const clip = copyItems(sheet, all)!;
    const pasted = pasteItems(sheet, clip, { x: 0, y: 50.8 }, sheet.symbols);
    expect(pasted.items).toHaveLength(3);
    expect(groups(pasted.sheet)).toEqual(['R1.2 R2.1', 'R3.2 R4.1']);
  });

  it('finds the item under the cursor and the nearest pin', () => {
    const { sheet, r1 } = twoResistors();
    expect(hitTest(sheet, { x: r1.x, y: r1.y }, 1)).toEqual({ kind: 'symbol', id: r1.id });
    const w = sheet.wires[0];
    expect(hitTest(sheet, { x: (w.x1 + w.x2) / 2, y: w.y1 + 0.5 }, 1)).toEqual({ kind: 'wire', id: w.id });
    // On the line through the wire, but beyond its end
    expect(hitTest(sheet, { x: 190, y: w.y1 }, 1)).toBeNull();
    const p = pin(sheet, r1.id, '1');
    expect(nearestConnection(sheet, { x: p.x + 0.5, y: p.y - 0.5 }, 2)).toEqual(p);
  });

  it('places the next free unit of a part with several units', () => {
    const def = libraryRegistry.getAllSymbols().find((s) => (s.units ?? []).filter((u) => u.unit > 0).length > 1)!;
    const first = createSymbol(def, { x: 0, y: 0 }, []);
    const second = createSymbol(def, { x: 50, y: 0 }, [first]);
    expect(second.reference).toBe(first.reference);
    expect(second.unit).not.toBe(first.unit);
  });

  it('never changes the netlist of the demo when any one part is moved, turned or mirrored', () => {
    const { schematic } = createDemoProject();
    const net = (data: SchematicData) =>
      Object.values(NetConnectivitySolver.solveProject(data).netGraph.nets).map((n) => n.pins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort().join(' ')).sort();
    const before = net(schematic);
    const missing: string[] = [];
    schematic.sheets.forEach((sheet, i) =>
      sheet.symbols.forEach((s) => {
        const item = [{ kind: 'symbol' as const, id: s.id }];
        const edits = { move: moveItems(sheet, item, 0, 2.54), turn: rotateItems(sheet, item), mirror: mirrorItems(sheet, item) };
        Object.entries(edits).forEach(([name, edited]) => {
          const after = net({ ...schematic, sheets: schematic.sheets.map((o, j) => (j === i ? edited : o)) });
          // Pins may not lose a connection. New ones can arise where the part is put on top of others.
          const lost = before.filter((g) => !after.some((h) => g.split(' ').every((p) => h.split(' ').includes(p))));
          if (lost.length > 0) missing.push(`${s.reference} ${name}: ${lost[0]}`);
        });
      })
    );
    expect(missing).toEqual([]);
  });
});
