/**
 * Builds the board of the reference design from its schematic with the application's own placer,
 * autorouter and zone filler, and refuses to write a board that fails the design rule check.
 *
 * Run with `npm run build:demo` after changing src/examples/demoSchematic.ts.
 */
import fs from 'node:fs';
import { createBlankProject } from '../../src/examples/demoProject';
import { createDemoSheet } from '../../src/examples/demoSchematic';
import { ZoneGenerator } from '../../src/core/pcb/zoneGenerator';
import { AutoRouter } from '../../src/core/routing/autoRouter';
import { DRCEngine } from '../../src/features/drc/drcEngine';
import { ERCEngine } from '../../src/features/erc/ercEngine';
import { ECOEngine } from '../../src/sync/ecoEngine';

const WIDTH = 75;
const HEIGHT = 55;
const target = 'src/examples/demoBoard.json';

const project = createBlankProject('FloZ MCU Reference Board');
project.schematic.sheets = [createDemoSheet()];
project.pcb.boardOutline = [
  { x: 0, y: 0 },
  { x: WIDTH, y: 0 },
  { x: WIDTH, y: HEIGHT },
  { x: 0, y: HEIGHT },
];
project.pcb.graphics = [4, WIDTH - 4].flatMap((x) => [4, HEIGHT - 4].map((y) => ({ type: 'circle' as const, layer: 'Edge.Cuts' as const, x, y, radius: 1.6, strokeWidth: 0.1 })));
project.pcb.texts = [
  { id: 'txt_title', text: 'FLOZ IOT SENSOR NODE', layer: 'F.Silkscreen', x: WIDTH / 2, y: HEIGHT - 4.5, fontSize: 1.5, strokeWidth: 0.2, rotation: 0, mirror: false },
  { id: 'txt_rev', text: 'REV 1.0', layer: 'F.Silkscreen', x: WIDTH / 2, y: HEIGHT - 2.2, fontSize: 1, strokeWidth: 0.15, rotation: 0, mirror: false },
];
project.pcb.dimensions = [
  { id: 'dim_w', layer: 'Dwgs.User', x1: 0, y1: HEIGHT, x2: WIDTH, y2: HEIGHT, offset: 4, value: WIDTH, units: 'mm' },
  { id: 'dim_h', layer: 'Dwgs.User', x1: WIDTH, y1: 0, x2: WIDTH, y2: HEIGHT, offset: 4, value: HEIGHT, units: 'mm' },
];

const placed = ZoneGenerator.createGroundPlanes(ECOEngine.applySync(project), ['F.Cu', 'B.Cu']);
const { project: routed, report } = AutoRouter.route(placed);
console.log(`Routed ${report.routed} of ${report.requested} connections, ${report.viasAdded} vias, ${report.elapsedMs} ms`);

const problems = [...ERCEngine.run(routed), ...DRCEngine.run(routed)].filter((v) => v.severity !== 'info');
problems.forEach((v) => console.log(`${v.severity} ${v.code} ${v.title}: ${v.description}`));
if (problems.length > 0) {
  console.error('The board was not written because it has rule violations.');
  process.exit(1);
}

const number = new Map<string, string>();
const stableId = (id: string) => {
  const prefix = id.split('_')[0];
  if (!number.has(id)) number.set(id, `${prefix}_${[...number.keys()].filter((k) => k.startsWith(prefix)).length + 1}`);
  return number.get(id)!;
};
const pcb = {
  ...routed.pcb,
  tracks: routed.pcb.tracks.map((t) => ({ ...t, id: stableId(t.id) })),
  vias: routed.pcb.vias.map((v) => ({ ...v, id: stableId(v.id) })),
  // Fills are recomputed when the project is created
  zones: routed.pcb.zones.map((z) => ({ ...z, id: `zone_gnd_${z.layer.toLowerCase().replace('.', '')}`, filledPolygons: [] })),
};
fs.writeFileSync(target, `${JSON.stringify({ pcb, netGraph: routed.netGraph })}\n`);
console.log(`Wrote ${target}, ${(fs.statSync(target).size / 1024).toFixed(0)} kB`);
