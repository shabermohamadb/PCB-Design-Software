/**
 * Electrical behaviour of the schematic: every test looks at the netlist, never at the drawing.
 */
import { describe, expect, it } from 'vitest';
import { ApexProject, Point2D, SchematicSheet } from '../../src/core/types';
import { emptySheet } from '../../src/core/models/projectDefaults';
import { ProjectSession } from '../../src/core/models/projectSession';
import { ProjectSerializer } from '../../src/core/models/serialization';
import { NetConnectivitySolver } from '../../src/core/schematic/connectivity';
import { SchematicHelper } from '../../src/core/schematic/helper';
import {
  addJunction, addWirePath, copyItems, createLabel, createSymbol, deleteItems, elbowPath, flipItems, isConnectionPoint, mirrorItems, moveItems, moveWireEnd,
  nearestCrossing, pasteItems, pasteTouches, rotateItems, snapToConnection, tidyWires,
} from '../../src/core/schematic/sheetEdit';
import { WirePathFinder } from '../../src/core/schematic/wiring';
import { pointToSegmentDistance } from '../../src/core/geometry/shapes';
import { createBlankProject } from '../../src/examples/demoProject';
import { ERCEngine } from '../../src/features/erc/ercEngine';
import { libraryRegistry } from '../../src/services/libraries/libraryRegistry';

/** Positions are given in steps of the 1.27 mm grid */
const G = 1.27;
const at = (x: number, y: number): Point2D => ({ x: Math.round(x * G * 1000) / 1000, y: Math.round(y * G * 1000) / 1000 });
const blank = () => emptySheet('s1', 'Main', 1);
type Turn = 0 | 90 | 180 | 270;

function part(sheet: SchematicSheet, id: string, x: number, y: number, rotation: Turn = 0, mirrorX = false): SchematicSheet {
  return tidyWires({ ...sheet, symbols: [...sheet.symbols, createSymbol(libraryRegistry.getSymbolById(id)!, at(x, y), sheet.symbols, { rotation, mirrorX })] });
}
const parts = (...list: Array<[string, number, number, Turn?]>) => list.reduce((s, [id, x, y, r]) => part(s, id, x, y, r), blank());
const draw = (sheet: SchematicSheet, ...points: Array<[number, number]>) => addWirePath(sheet, points.map(([x, y]) => at(x, y)));
const symbolOf = (sheet: SchematicSheet, ref: string) => sheet.symbols.find((s) => s.reference === ref)!;
const item = (sheet: SchematicSheet, ref: string) => [{ kind: 'symbol' as const, id: symbolOf(sheet, ref).id }];
function pin(sheet: SchematicSheet, name: string): Point2D {
  const [ref, number] = name.split('.');
  const s = symbolOf(sheet, ref);
  return SchematicHelper.getSymbolPinWorldPosition(s, s.pins.find((p) => p.number === number)!);
}
const join = (sheet: SchematicSheet, a: string, b: string, horizontalFirst = true) => addWirePath(sheet, elbowPath(pin(sheet, a), pin(sheet, b), horizontalFirst));
/** Joined pins, one text per net with two or more of them */
const nets = (sheet: SchematicSheet) =>
  Object.values(NetConnectivitySolver.solveSheet(sheet).netGraph.nets)
    .map((n) => n.pins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort().join(' '))
    .filter((g) => g.includes(' '))
    .sort();
const wireAt = (sheet: SchematicSheet, x: number, y: number) => {
  const p = at(x, y);
  return sheet.wires.find((w) => Math.min(w.x1, w.x2) - 0.01 <= p.x && p.x <= Math.max(w.x1, w.x2) + 0.01 && Math.min(w.y1, w.y2) - 0.01 <= p.y && p.y <= Math.max(w.y1, w.y2) + 0.01)!;
};
const project = (sheet: SchematicSheet): ApexProject => {
  const p = createBlankProject('Wiring');
  return { ...p, schematic: { activeSheetId: sheet.id, sheets: [sheet] } };
};

// Resistor pins are 8 steps left (1) and right (2) of its middle, capacitor pins 5 steps above (1) and below (2)
const crossing = () => {
  const s = parts(['device_r', 20, 40], ['device_r', 60, 40], ['device_c', 40, 25], ['device_c', 40, 55]);
  return join(join(s, 'R1.2', 'R2.1'), 'C1.2', 'C2.1');
};

describe('Connections', () => {
  it('1. a wire that ends on a pin is connected to it', () => {
    const s = join(parts(['device_r', 20, 20], ['device_r', 50, 20]), 'R1.2', 'R2.1');
    expect(nets(s)).toEqual(['R1.2 R2.1']);
    expect(NetConnectivitySolver.solveSheet(s).danglingWires).toEqual([]);
  });

  it('2. a wire that ends beside a pin is not connected, however close it is', () => {
    const base = parts(['device_r', 20, 20], ['device_r', 50, 20]);
    const [a, b] = [pin(base, 'R1.2'), pin(base, 'R2.1')];
    for (const gap of [1.27, 0.5, 0.1, 0.02]) {
      const s = addWirePath(base, [a, { x: b.x - gap, y: b.y }]);
      expect(nets(s), `${gap} mm`).toEqual([]);
      expect(NetConnectivitySolver.solveSheet(s).danglingWires).toHaveLength(1);
    }
  });

  it('3. two wires that meet end to end are connected', () => {
    let s = parts(['device_r', 20, 20], ['device_r', 60, 30]);
    s = draw(s, [28, 20], [40, 20]);
    expect(nets(s)).toEqual([]);
    s = draw(s, [40, 20], [40, 30], [52, 30]);
    expect(nets(s)).toEqual(['R1.2 R2.1']);
    expect(s.junctions).toEqual([]);
  });

  it('4. a wire that ends on another wire makes a T-junction', () => {
    let s = join(parts(['device_r', 20, 20], ['device_r', 60, 20], ['device_c', 40, 40]), 'R1.2', 'R2.1');
    s = draw(s, [40, 35], [40, 20]);
    expect(nets(s)).toEqual(['C1.1 R1.2 R2.1']);
    expect(s.junctions).toMatchObject([at(40, 20)]);
    expect(s.wires).toHaveLength(3);
  });

  it('5. four wires that meet in one place are connected', () => {
    let s = parts(['device_r', 20, 40], ['device_r', 60, 40], ['device_c', 40, 25], ['device_c', 40, 55]);
    ([[28, 40], [52, 40], [40, 30], [40, 50]] as Array<[number, number]>).forEach((from) => (s = draw(s, from, [40, 40])));
    expect(nets(s)).toEqual(['C1.2 C2.1 R1.2 R2.1']);
    expect(s.junctions).toHaveLength(1);
  });

  it('6. wires that only cross are not connected', () => {
    const s = crossing();
    expect(nets(s)).toEqual(['C1.2 C2.1', 'R1.2 R2.1']);
    expect(s.junctions).toEqual([]);
    expect(s.wires).toHaveLength(2);
  });

  it('7. a junction joins wires that cross, and deleting it separates them again', () => {
    const s = crossing();
    const crossingPoint = nearestCrossing(s, at(40.3, 39.8), 2)!;
    expect(crossingPoint).toEqual(at(40, 40));
    const joined = addJunction(s, crossingPoint);
    expect(nets(joined)).toEqual(['C1.2 C2.1 R1.2 R2.1']);
    expect(joined.wires).toHaveLength(4);
    const apart = deleteItems(joined, [{ kind: 'junction', id: joined.junctions[0].id }]);
    expect(nets(apart)).toEqual(['C1.2 C2.1', 'R1.2 R2.1']);
    expect(apart.wires).toHaveLength(2);
    // Where nothing crosses there is nothing to join
    expect(addJunction(s, at(35, 40))).toBe(s);
    expect(addJunction(s, at(5, 5))).toBe(s);
  });

  it('7b. a T-junction cannot lose its dot while it is still connected', () => {
    let s = join(parts(['device_r', 20, 20], ['device_r', 60, 20], ['device_c', 40, 40]), 'R1.2', 'R2.1');
    s = draw(s, [40, 35], [40, 20]);
    const without = deleteItems(s, [{ kind: 'junction', id: s.junctions[0].id }]);
    expect(nets(without)).toEqual(['C1.1 R1.2 R2.1']);
    expect(without.junctions).toHaveLength(1);
  });

  it('8. many pins share one net, also through equal labels', () => {
    let s = parts(['device_r', 20, 20], ['device_r', 20, 30], ['device_r', 20, 40], ['device_c', 60, 40]);
    s = join(join(s, 'R1.2', 'R2.2'), 'R2.2', 'R3.2');
    expect(nets(s)).toEqual(['R1.2 R2.2 R3.2']);
    s = { ...s, labels: [createLabel('BUS', pin(s, 'R1.2'), 'local'), createLabel('BUS', pin(s, 'C1.1'), 'local')] };
    expect(nets(s)).toEqual(['C1.1 R1.2 R2.2 R3.2']);
    expect(Object.keys(NetConnectivitySolver.solveSheet(s).netGraph.nets)).toContain('BUS');
  });
});

describe('Moving, turning and mirroring', () => {
  /** An eight-pin part with a branch, a crossing and a loop back to itself */
  const wired = () => {
    let s = parts(['ic_ne555', 50, 50], ['device_r', 20, 30], ['device_r', 16, 70], ['device_c', 85, 60]);
    s = join(s, 'R1.2', 'U1.2', false);
    s = join(s, 'R2.2', 'U1.1', false);
    s = join(s, 'C1.1', 'U1.3', false);
    return join(s, 'C1.2', 'R2.1', false);
  };

  it('9. turning a part keeps its connections, all the way round', () => {
    let s = wired();
    const before = nets(s);
    expect(before.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < 4; i++) {
      s = rotateItems(s, item(s, 'U1'));
      expect(nets(s), `${(i + 1) * 90} degrees`).toEqual(before);
    }
  });

  it('10. mirroring a part keeps its connections, both ways', () => {
    const s = wired();
    for (const ref of ['U1', 'R1', 'C1']) {
      expect(nets(mirrorItems(s, item(s, ref))), ref).toEqual(nets(s));
      expect(nets(flipItems(s, item(s, ref))), ref).toEqual(nets(s));
    }
  });

  it('puts each pin where the turned and mirrored symbol shows it', () => {
    const def = libraryRegistry.getSymbolById('trans_npn')!;
    const tip = (rotation: Turn, mirrorX: boolean, number: string) => {
      const s = createSymbol(def, { x: 0, y: 0 }, [], { rotation, mirrorX });
      return SchematicHelper.getSymbolPinWorldPosition(s, s.pins.find((p) => p.number === number)!);
    };
    // Base on the left, collector (3) above and emitter (2) below, right of the middle
    expect([tip(0, false, '1'), tip(0, false, '3'), tip(0, false, '2')]).toEqual([at(-5, 0), at(2, -6), at(2, 6)]);
    expect([tip(90, false, '1'), tip(90, false, '3'), tip(90, false, '2')]).toEqual([at(0, -5), at(6, 2), at(-6, 2)]);
    expect([tip(180, false, '1'), tip(180, false, '3'), tip(180, false, '2')]).toEqual([at(5, 0), at(-2, 6), at(-2, -6)]);
    expect([tip(0, true, '1'), tip(0, true, '3'), tip(0, true, '2')]).toEqual([at(5, 0), at(-2, -6), at(-2, 6)]);
    expect([tip(90, true, '1'), tip(90, true, '3'), tip(90, true, '2')]).toEqual([at(0, 5), at(6, -2), at(-6, -2)]);
  });

  it('11. moving a part keeps its connections and its right angles', () => {
    const s = wired();
    for (const [dx, dy] of [[10, 0], [-6, 4], [0, -12], [30, 30], [1, 1]]) {
      const moved = moveItems(s, item(s, 'U1'), dx * G, dy * G);
      expect(nets(moved), `${dx}, ${dy}`).toEqual(nets(s));
      expect(moved.wires.every((w) => w.x1 === w.x2 || w.y1 === w.y2)).toBe(true);
    }
  });

  it('11b. a wire that follows a part goes round foreign pins instead of touching them', () => {
    // Pins of a header lie in one line on the way of the wire
    let s = parts(['device_r', 20, 20], ['device_r', 60, 20], ['conn_header_1x8', 33, 40]);
    s = join(s, 'R1.2', 'R2.1');
    for (let dy = 1; dy <= 40; dy++) {
      const moved = moveItems(s, item(s, 'R2'), 0, dy * G);
      expect(nets(moved), `${dy} steps down`).toEqual(['R1.2 R2.1']);
    }
  });

  it('11d. finds a way out of a pocket of foreign pins', () => {
    const finder = new WirePathFinder(G);
    // A ring of pins one step apart round the start, with one gap at the bottom
    for (let i = -6; i <= 6; i++) [[i, -6], [i, 6], [-6, i], [6, i]].forEach(([x, y]) => (x !== 3 || y !== 6) && finder.addPoint(at(x, y), 1));
    for (let i = -6; i < 6; i++) [[i + 0.5, -6], [-6, i + 0.5], [6, i + 0.5]].forEach(([x, y]) => finder.addPoint(at(x, y), 1));
    const path = finder.find(at(0, 0), at(20, -20), 2, true);
    expect(path[0]).toEqual(at(0, 0));
    expect(path[path.length - 1]).toEqual(at(20, -20));
    path.slice(1).forEach((q, i) => expect(q.x === path[i].x || q.y === path[i].y).toBe(true));
    for (let i = -6; i <= 6; i++) [[i, -6], [i, 6], [-6, i], [6, i]].forEach(([x, y]) => (x !== 3 || y !== 6) && path.slice(1).forEach((q, k) => expect(pointToSegmentDistance(at(x, y), path[k], q)).toBeGreaterThan(0.1)));
  });

  it('11c. a new corner that meets a wire already there stays connected', () => {
    // Fault found by random edits: the shorter of two wires on one line was dropped with its connection
    let s = parts(['device_r', 20, 20], ['device_r', 60, 30], ['device_c', 40, 60]);
    s = join(s, 'R1.2', 'R2.1');
    s = join(s, 'R1.2', 'C1.1');
    const before = nets(s);
    for (let dx = -20; dx <= 20; dx += 2) for (let dy = -20; dy <= 20; dy += 5) expect(nets(moveItems(s, item(s, 'C1'), dx * G, dy * G)).join(), `${dx}, ${dy}`).toContain(before[0].split(' ')[0]);
  });
});

describe('Editing wires', () => {
  it('12. a wire segment slides sideways, and its neighbours follow', () => {
    const s = join(parts(['device_r', 20, 20], ['device_r', 60, 30]), 'R1.2', 'R2.1');
    const upright = s.wires.find((w) => w.x1 === w.x2)!;
    const moved = moveItems(s, [{ kind: 'wire', id: upright.id }], -8 * G, 0);
    expect(nets(moved)).toEqual(['R1.2 R2.1']);
    expect(moved.wires.find((w) => w.id === upright.id)!.x1).toBeCloseTo(upright.x1 - 8 * G, 3);
  });

  it('12b. one arm of a T-junction can be moved on its own', () => {
    let s = join(parts(['device_r', 20, 20], ['device_r', 60, 20], ['device_c', 40, 40]), 'R1.2', 'R2.1');
    s = draw(s, [40, 35], [40, 20]);
    const right = wireAt(s, 46, 20);
    const moved = moveItems(s, [{ kind: 'wire', id: right.id }], 0, -4 * G);
    expect(nets(moved)).toEqual(['C1.1 R1.2 R2.1']);
    expect(wireAt(moved, 34, 20)).toBeDefined();
  });

  it('13. deleting a wire separates what it joined and nothing else', () => {
    let s = join(parts(['device_r', 20, 20], ['device_r', 60, 20], ['device_c', 40, 40]), 'R1.2', 'R2.1');
    s = draw(s, [40, 35], [40, 20]);
    const cut = deleteItems(s, [{ kind: 'wire', id: wireAt(s, 46, 20).id }]);
    expect(nets(cut)).toEqual(['C1.1 R1.2']);
    // Two arms are left, so the dot goes
    expect(cut.junctions).toEqual([]);
    const all = deleteItems(s, s.wires.map((w) => ({ kind: 'wire' as const, id: w.id })));
    expect(nets(all)).toEqual([]);
    expect(all.junctions).toEqual([]);
  });

  it('14. a wire is split where a branch or a pin joins it', () => {
    let s = draw(blank(), [0, 0], [40, 0]);
    expect(s.wires).toHaveLength(1);
    s = draw(s, [10, 10], [10, 0]);
    expect(s.wires).toHaveLength(3);
    // The upper pin of a capacitor that is put on the wire
    s = part(s, 'device_c', 30, 5);
    expect(s.wires).toHaveLength(4);
    expect(s.junctions).toHaveLength(2);
    expect(NetConnectivitySolver.solveSheet(s).unconnectedPins.map((p) => p.pinNumber)).toContain('2');
  });

  it('15. wires on one line become one wire, with no dot between them', () => {
    let s = draw(blank(), [0, 0], [10, 0]);
    s = draw(s, [10, 0], [20, 0]);
    s = draw(s, [15, 0], [30, 0]);
    s = draw(s, [2, 0], [8, 0]);
    expect(s.wires).toMatchObject([{ x1: 0, y1: 0, x2: at(30, 0).x, y2: 0 }]);
    expect(s.junctions).toEqual([]);
  });

  it('15b. a dot goes when its branch goes, and the wire is whole again', () => {
    let s = draw(draw(blank(), [0, 0], [40, 0]), [10, 10], [10, 0]);
    s = deleteItems(s, [{ kind: 'wire', id: wireAt(s, 10, 5).id }]);
    expect(s.wires).toHaveLength(1);
    expect(s.junctions).toEqual([]);
  });

  it('reconnects a wire end to another pin', () => {
    const s = join(parts(['device_r', 20, 20], ['device_r', 50, 20], ['device_r', 50, 30]), 'R1.2', 'R2.1');
    const w = s.wires[0];
    const which = Math.abs(w.x2 - pin(s, 'R2.1').x) < 0.01 ? 'end' : 'start';
    const moved = moveWireEnd(s, w.id, which, pin(s, 'R3.1'));
    // The straight part passes the first pin on its way down only if it is told to; here it turns there
    expect(nets(moved).join()).toContain('R3.1');
    const away = moveWireEnd(s, w.id, which, at(35, 25));
    expect(nets(away)).toEqual([]);
    expect(nets(moveWireEnd(away, away.wires.find((x) => NetConnectivitySolver.solveSheet(away).danglingWires[0].wireId === x.id)!.id, NetConnectivitySolver.solveSheet(away).danglingWires[0].point.y === away.wires.find((x) => NetConnectivitySolver.solveSheet(away).danglingWires[0].wireId === x.id)!.y1 ? 'start' : 'end', pin(s, 'R3.1')))).toEqual(['R1.2 R3.1']);
  });
});

describe('Copies', () => {
  it('notices when a copy would connect to the original', () => {
    const s = join(parts(['device_r', 20, 20], ['device_r', 50, 20]), 'R1.2', 'R2.1');
    const clip = copyItems(s, [...item(s, 'R1'), ...item(s, 'R2'), { kind: 'wire', id: s.wires[0].id }])!;
    expect(pasteTouches(s, clip, at(16, 0))).toBe(true);
    expect(pasteTouches(s, clip, at(2, 2))).toBe(false);
    expect(nets(pasteItems(s, clip, at(2, 2), s.symbols).sheet)).toEqual(['R1.2 R2.1', 'R3.2 R4.1']);
  });
});

describe('Snapping', () => {
  const snapped = (sheet: SchematicSheet, cursor: Point2D) => snapToConnection(sheet, cursor, at(Math.round(cursor.x / G), Math.round(cursor.y / G)), G, 2);

  it('16. puts every library pin on the grid', () => {
    const off: string[] = [];
    libraryRegistry.getAllSymbols().forEach((def) =>
      [...def.pins, ...(def.units ?? []).flatMap((u) => u.pins)].forEach((p) => {
        const tip = SchematicHelper.getSymbolPinWorldPosition({ ...createSymbol(def, { x: 0, y: 0 }, []), pins: [p] }, p);
        if ([tip.x, tip.y].some((v) => Math.abs(v / G - Math.round(v / G)) * G > 0.002)) off.push(`${def.id}.${p.number}`);
      })
    );
    expect(off).toEqual([]);
  });

  it('16b. goes to the pin under the cursor, but not to one a grid step away', () => {
    const s = parts(['device_r', 20, 20]);
    const p = pin(s, 'R1.2');
    expect(snapped(s, { x: p.x + 0.5, y: p.y - 0.5 })).toEqual({ point: p, connected: true });
    expect(snapped(s, { x: p.x, y: p.y + G })).toEqual({ point: at(28, 21), connected: false });
    expect(snapped(s, { x: p.x + 0.9, y: p.y })).toEqual({ point: at(29, 20), connected: false });
  });

  it('16c. never stops just beside a pin that is off the grid', () => {
    const base = parts(['device_r', 20, 20]);
    const s = { ...base, symbols: base.symbols.map((x) => ({ ...x, x: x.x + 0.3, y: x.y + 0.2 })) };
    const p = pin(s, 'R1.2');
    for (let dx = -0.6; dx <= 0.6; dx += 0.1) {
      const { point } = snapped(s, { x: p.x + dx, y: p.y });
      const distance = Math.hypot(point.x - p.x, point.y - p.y);
      expect(distance === 0 || distance > 0.6, `${dx}`).toBe(true);
    }
  });

  it('16d. finds a wire between its ends', () => {
    const s = draw(blank(), [0, 0], [20, 0]);
    expect(snapped(s, { x: 7 * G + 0.2, y: 0.4 })).toEqual({ point: at(7, 0), connected: true });
    expect(isConnectionPoint(s, at(7, 0))).toBe(true);
    expect(isConnectionPoint(s, at(7, 1))).toBe(false);
  });
});

describe('Faults on the sheet', () => {
  it('20. finds wires that reach nothing', () => {
    let s = draw(parts(['device_r', 20, 20]), [28, 20], [40, 20]);
    let found = NetConnectivitySolver.solveSheet(s);
    expect(found.danglingWires.map((d) => d.point)).toEqual([at(40, 20)]);
    expect(found.floatingWires).toEqual([]);
    // A closed loop has no loose end and still belongs to no part
    s = draw(s, [60, 60], [70, 60], [70, 70], [60, 70], [60, 60]);
    found = NetConnectivitySolver.solveSheet(s);
    expect(found.danglingWires).toHaveLength(1);
    expect(found.floatingWires).toHaveLength(1);
    expect(found.floatingWires[0].wireIds).toHaveLength(4);
    const codes = ERCEngine.run(project(s)).map((v) => v.code);
    expect(codes.filter((c) => c === 'ERC008')).toHaveLength(1);
    expect(codes.filter((c) => c === 'ERC013')).toHaveLength(1);
  });

  it('21. finds pins without a connection, also at the end of a loose wire', () => {
    const s = draw(join(parts(['device_r', 20, 20], ['device_r', 50, 20]), 'R1.2', 'R2.1'), [58, 20], [70, 20]);
    const found = NetConnectivitySolver.solveSheet(s);
    expect(found.unconnectedPins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort()).toEqual(['R1.1', 'R2.2']);
    // Only the first has nothing on it at all
    expect(found.openPins).toEqual([pin(s, 'R1.1')]);
  });

  it('22. does not join wires that run close beside each other', () => {
    const base = parts(['device_r', 20, 20], ['device_r', 60, 20], ['device_r', 20, 30], ['device_r', 60, 30]);
    let s = join(base, 'R1.2', 'R2.1');
    // One grid step below the first wire, and then a hair's breadth
    s = draw(s, [28, 30], [30, 30], [30, 21], [50, 21], [50, 30], [52, 30]);
    expect(nets(s)).toEqual(['R1.2 R2.1', 'R3.2 R4.1']);
    const y = at(0, 20).y + 0.05;
    const hair = addWirePath(join(base, 'R1.2', 'R2.1'), [at(28, 30), { x: at(30, 0).x, y: at(0, 30).y }, { x: at(30, 0).x, y }, { x: at(50, 0).x, y }, at(50, 30), at(52, 30)]);
    expect(nets(hair)).toEqual(['R1.2 R2.1', 'R3.2 R4.1']);
  });
});

describe('Projects', () => {
  const circuit = () => {
    let s = addJunction(crossing(), at(40, 40));
    s = join(part(s, 'device_r', 90, 40), 'R2.2', 'R3.1');
    return s;
  };

  it('17. a saved and reopened schematic has the same wires, dots and nets', () => {
    const s = circuit();
    const read = ProjectSerializer.deserialize(ProjectSerializer.serialize(project(s))).schematic.sheets[0];
    expect(read.wires).toEqual(s.wires);
    expect(read.junctions).toEqual(s.junctions);
    expect(NetConnectivitySolver.solveSheet(read).netGraph).toEqual(NetConnectivitySolver.solveSheet(s).netGraph);
  });

  it('17b. near misses stay apart when a new project is reopened', () => {
    const base = parts(['device_r', 20, 20], ['device_r', 50, 20]);
    const b = pin(base, 'R2.1');
    const s = addWirePath(base, [pin(base, 'R1.2'), { x: b.x - 0.1, y: b.y }]);
    expect(nets(ProjectSerializer.deserialize(ProjectSerializer.serialize(project(s))).schematic.sheets[0])).toEqual([]);
  });

  it('17c. a project of the former format keeps the connections it had', () => {
    const base = parts(['device_r', 20, 20], ['device_r', 50, 20], ['device_c', 40, 40]);
    const [a, b, c] = [pin(base, 'R1.2'), pin(base, 'R2.1'), pin(base, 'C1.1')];
    // These gaps counted as touching: 0.1 mm to a pin and 0.12 mm to the middle of a wire
    const wires = [
      { id: 'w1', x1: a.x, y1: a.y, x2: b.x - 0.1, y2: b.y },
      { id: 'w2', x1: c.x, y1: c.y, x2: c.x, y2: a.y + 0.12 },
    ];
    const old = JSON.parse(ProjectSerializer.serialize(project({ ...base, wires })));
    old.metadata.schemaVersion = '2.0';
    old.settings.gridSpacingSchematic = 1;
    const read = ProjectSerializer.deserialize(JSON.stringify(old)).schematic.sheets[0];
    expect(nets(read)).toEqual(['C1.1 R1.2 R2.1']);
    expect(ProjectSerializer.deserialize(JSON.stringify(old)).settings.gridSpacingSchematic).toBe(1.27);
    expect(read.junctions).toHaveLength(1);
    expect(read.wires.every((w) => w.x1 === w.x2 || w.y1 === w.y2)).toBe(true);
  });

  it('18. the netlist names each net and lists its pins', () => {
    const s = { ...circuit(), labels: [createLabel('OUT', at(40, 40), 'local' as const)] };
    const { netGraph } = NetConnectivitySolver.solveSheet(s);
    const list = Object.fromEntries(Object.values(netGraph.nets).map((n) => [n.name, n.pins.map((p) => `${p.symbolRef}.${p.pinNumber}`).sort()]));
    expect(list).toEqual({
      OUT: ['C1.2', 'C2.1', 'R1.2', 'R2.1'],
      'Net-(R2-Pad2)': ['R2.2', 'R3.1'],
      'Net-(C1-Pad1)': ['C1.1'],
      'Net-(C2-Pad2)': ['C2.2'],
      'Net-(R1-Pad1)': ['R1.1'],
      'Net-(R3-Pad2)': ['R3.2'],
    });
  });

  it('19. undo and redo bring back the connections of every step', () => {
    const start = parts(['device_r', 20, 40], ['device_r', 60, 40], ['device_c', 40, 25], ['device_c', 40, 55]);
    const session = new ProjectSession(project(start));
    const now = () => session.getState().project.schematic.sheets[0];
    const change = (fn: (s: SchematicSheet) => SchematicSheet, name?: string) =>
      session.update((p) => ({ ...p, schematic: { ...p.schematic, sheets: [fn(p.schematic.sheets[0])] } }), name);
    const states = [nets(now())];
    const step = (fn: (s: SchematicSheet) => SchematicSheet, name: string) => {
      change(fn, name);
      states.push(nets(now()));
    };
    step((s) => join(s, 'R1.2', 'R2.1'), 'Draw wire');
    step((s) => join(s, 'C1.2', 'C2.1'), 'Draw wire');
    step((s) => addJunction(s, at(40, 40)), 'Place junction');
    step((s) => rotateItems(s, item(s, 'R2')), 'Rotate');
    // A drag has many positions and is one step
    const base = now();
    for (let i = 1; i <= 5; i++) change(() => moveItems(base, item(base, 'C1'), i * G, -i * G));
    step((s) => ({ ...s }), 'Move');
    step((s) => deleteItems(s, item(s, 'R1')), 'Delete');
    expect(new Set(states.map(String)).size).toBeGreaterThan(3);
    for (let i = states.length - 2; i >= 0; i--) {
      session.undo();
      expect(nets(now()), `undo to step ${i}`).toEqual(states[i]);
    }
    for (let i = 1; i < states.length; i++) {
      session.redo();
      expect(nets(now()), `redo to step ${i}`).toEqual(states[i]);
    }
  });
});

describe('Random edits', () => {
  /** Joined pins worked out a second time, by plain flood fill that shares no code with the program */
  function plainNets(sheet: SchematicSheet): string[] {
    const dist = (p: Point2D, w: { x1: number; y1: number; x2: number; y2: number }) => {
      const [dx, dy] = [w.x2 - w.x1, w.y2 - w.y1];
      const t = Math.max(0, Math.min(1, ((p.x - w.x1) * dx + (p.y - w.y1) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(w.x1 + t * dx - p.x, w.y1 + t * dy - p.y);
    };
    const pins = sheet.symbols.flatMap((s) => s.pins.map((p) => ({ name: `${s.reference}.${p.number}`, at: SchematicHelper.getSymbolPinWorldPosition(s, p) })));
    const things = [...pins.map((p) => ({ points: [p.at], wire: null, name: p.name })), ...sheet.junctions.map((j) => ({ points: [j as Point2D], wire: null, name: '' })), ...sheet.wires.map((w) => ({ points: [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }], wire: w, name: '' }))];
    const touch = (a: (typeof things)[number], b: (typeof things)[number]) =>
      a.points.some((p) => (b.wire ? dist(p, b.wire) < 0.01 : Math.hypot(b.points[0].x - p.x, b.points[0].y - p.y) < 0.01)) || (a.wire !== null && b.points.some((p) => dist(p, a.wire!) < 0.01));
    const seen = new Set<number>();
    const out: string[] = [];
    things.forEach((_, i) => {
      if (seen.has(i)) return;
      const queue = [i];
      seen.add(i);
      const names: string[] = [];
      while (queue.length) {
        const k = queue.pop()!;
        if (things[k].name) names.push(things[k].name);
        things.forEach((o, j) => !seen.has(j) && touch(things[k], o) && (seen.add(j), queue.push(j)));
      }
      if (names.length > 1) out.push(names.sort().join(' '));
    });
    return out.sort();
  }

  it('never lose a connection, make a false one, or leave a branch without a dot', { timeout: 60_000 }, () => {
    let seed = 20261224;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const int = (n: number) => Math.floor(random() * n);
    const kinds = ['device_r', 'device_c', 'device_r', 'trans_npn', 'ic_ne555', 'conn_header_1x4', 'ic_opamp_lm358'];
    const faults: string[] = [];
    const count: Record<string, number> = {};
    for (let round = 0; round < 250; round++) {
      let s = blank();
      kinds.forEach((id, i) => (s = part(s, id, (i % 4) * 26 + int(4), Math.floor(i / 4) * 28 + int(4), (int(4) * 90) as Turn, random() < 0.5)));
      const names = s.symbols.flatMap((x) => x.pins.map((p) => `${x.reference}.${p.number}`));
      for (let i = 0; i < 6; i++) s = join(s, names[int(names.length)], names[int(names.length)], random() < 0.5);
      for (let step = 0; step < 6; step++) {
        const target = s.symbols[int(s.symbols.length)];
        const one = [{ kind: 'symbol' as const, id: target.id }];
        const [dx, dy] = [(int(15) - 7) * G, (int(15) - 7) * G];
        const kind = ['move', 'turn', 'mirror', 'flip', 'two', 'wire'][int(6)];
        const other = s.symbols[int(s.symbols.length)];
        const segment = s.wires[int(s.wires.length)];
        const items = kind === 'wire' ? [{ kind: 'wire' as const, id: segment.id }] : kind === 'two' ? [...one, { kind: 'symbol' as const, id: other.id }] : one;
        const next = kind === 'turn' ? rotateItems(s, one) : kind === 'mirror' ? mirrorItems(s, one) : kind === 'flip' ? flipItems(s, one) : moveItems(s, items, dx, dy);
        count[kind] = (count[kind] ?? 0) + 1;
        const [before, after] = [nets(s), nets(next)];
        const note = (text: string) => faults.push(`round ${round} step ${step} ${kind} ${target.reference}: ${text}`);
        if (plainNets(next).join() !== after.join()) note('two ways to solve the sheet disagree');
        if (before.some((g) => !after.some((h) => g.split(' ').every((p) => h.split(' ').includes(p))))) note('connection lost');
        else if (before.join() !== after.join()) {
          // Only a pin that was put on something may join it
          const moved = next.symbols.filter((x) => items.some((i) => i.id === x.id)).flatMap((x) => x.pins.map((p) => SchematicHelper.getSymbolPinWorldPosition(x, p)));
          const stays = { ...s, symbols: s.symbols.filter((x) => !items.some((i) => i.id === x.id)) };
          // The same for a wire: only if it was put on something, or something is on it now
          const line = kind === 'wire' && next.wires.find((w) => w.id === segment.id);
          const others = { ...s, wires: s.wires.filter((w) => w !== segment) };
          const there = [...names.map((n) => pin(s, n)), ...others.wires.flatMap((w) => [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }])];
          const landed = line && ([{ x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 }].some((p) => isConnectionPoint(others, p)) || there.some((p) => isConnectionPoint({ ...blank(), wires: [line] }, p)));
          if (!landed && !moved.some((p) => isConnectionPoint(stays, p))) note(`false connection: ${after}`);
        }
        if (next.wires.some((w) => w.x1 !== w.x2 && w.y1 !== w.y2)) note('slanted wire');
        const settled = tidyWires(next);
        if (settled.wires.length !== next.wires.length || settled.junctions.length !== next.junctions.length) note('not in its final form');
        s = next;
      }
    }
    expect(faults).toEqual([]);
    expect(Object.values(count).every((n) => n > 200)).toBe(true);
  });
});
