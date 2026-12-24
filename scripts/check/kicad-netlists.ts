/**
 * Compares the netlists of this program with those KiCad finds in the exported schematics: the
 * validation schematic, the reference design and randomly wired and edited sheets.
 *
 * Needs `kicad-cli` (KiCad 7 or later). Run with `npm run check:kicad -- [number of random sheets]`.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ApexProject, SchematicSheet } from '../../src/core/types';
import { emptySheet } from '../../src/core/models/projectDefaults';
import { NetConnectivitySolver } from '../../src/core/schematic/connectivity';
import { SchematicHelper } from '../../src/core/schematic/helper';
import { addJunction, addWirePath, createSymbol, elbowPath, flipItems, mirrorItems, moveItems, nearestCrossing, rotateItems, tidyWires } from '../../src/core/schematic/sheetEdit';
import { createBlankProject, createDemoProject } from '../../src/examples/demoProject';
import { KiCadExporter } from '../../src/features/manufacturing/kicadExporter';
import { libraryRegistry } from '../../src/services/libraries/libraryRegistry';
import { validationSheet } from '../../tests/schematic/validationSheet';

const run = promisify(execFile);
const GRID = 1.27;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'floz-kicad-'));
const list = (nets: string[][]) => nets.map((pins) => pins.filter((p) => !p.startsWith('#')).sort().join(' ')).filter(Boolean).sort();
const own = (p: ApexProject) => list(Object.values(NetConnectivitySolver.solveProject(p.schematic).netGraph.nets).map((n) => n.pins.map((x) => `${x.symbolRef}.${x.pinNumber}`)));

async function kicad(p: ApexProject, name: string): Promise<string[]> {
  const dir = path.join(folder, name);
  fs.mkdirSync(dir);
  const files = KiCadExporter.exportSchematicFiles(p);
  files.forEach((f) => fs.writeFileSync(path.join(dir, f.name), f.content));
  const out = path.join(dir, 'netlist.net');
  await run('kicad-cli', ['sch', 'export', 'netlist', '-o', out, path.join(dir, files[0].name)]);
  const text = fs.readFileSync(out, 'utf8');
  return list(text.slice(text.indexOf('(nets')).split('(net ').slice(1).map((n) => [...n.matchAll(/\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)/g)].map((m) => `${m[1]}.${m[2]}`)));
}

let seed = 77;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const int = (n: number) => Math.floor(random() * n);

function randomSheet(): SchematicSheet {
  let s = emptySheet('sheet_main', 'Random', 1);
  ['device_r', 'device_c', 'trans_npn', 'ic_ne555', 'conn_header_1x4', 'device_r', 'reg_ap2112k_3v3'].forEach((id, i) => {
    const at = { x: (30 + (i % 4) * 30 + int(4)) * GRID, y: (30 + Math.floor(i / 4) * 36 + int(4)) * GRID };
    s = tidyWires({ ...s, symbols: [...s.symbols, createSymbol(libraryRegistry.getSymbolById(id)!, at, s.symbols, { rotation: (int(4) * 90) as 0 | 90 | 180 | 270, mirrorX: random() < 0.5 })] });
  });
  const pins = s.symbols.flatMap((x) => x.pins.map((p) => SchematicHelper.getSymbolPinWorldPosition(x, p)));
  for (let i = 0; i < 7; i++) s = addWirePath(s, elbowPath(pins[int(pins.length)], pins[int(pins.length)], random() < 0.5));
  for (let i = 0; i < 4; i++) {
    const item = [{ kind: 'symbol' as const, id: s.symbols[int(s.symbols.length)].id }];
    const kind = int(4);
    s = kind === 0 ? moveItems(s, item, (int(9) - 4) * GRID, (int(9) - 4) * GRID) : [rotateItems, mirrorItems, flipItems][kind - 1](s, item);
  }
  // Join the first plain crossing
  for (const a of s.wires) {
    const b = s.wires.find((w) => nearestCrossing({ ...s, wires: [a, w] }, { x: w.x1, y: a.y1 }, 0.1));
    const joined = b && addJunction(s, { x: b.x1, y: a.y1 });
    if (joined && joined !== s) return joined;
  }
  return s;
}

const onSheet = (sheet: SchematicSheet): ApexProject => ({ ...createBlankProject('Check'), schematic: { activeSheetId: sheet.id, sheets: [sheet] } });
const jobs: Array<[string, ApexProject]> = [['validation', onSheet(validationSheet())], ['reference-design', createDemoProject()]];
const count = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 60);
for (let i = 1; i <= count; i++) jobs.push([`random-${i}`, onSheet(randomSheet())]);

let next = 0;
let failed = 0;
await Promise.all(
  Array.from({ length: Math.min(4, os.cpus().length) }, async () => {
    while (next < jobs.length) {
      const [name, project] = jobs[next++];
      const [a, b] = [own(project), await kicad(project, name)];
      if (a.join('\n') === b.join('\n')) continue;
      failed++;
      console.error(`${name} differs\n  only here: ${a.filter((x) => !b.includes(x)).join(' | ')}\n  only in KiCad: ${b.filter((x) => !a.includes(x)).join(' | ')}`);
    }
  })
);
fs.rmSync(folder, { recursive: true, force: true });
console.log(`${jobs.length - failed} of ${jobs.length} netlists are the same as KiCad's`);
process.exit(failed > 0 ? 1 : 0);
