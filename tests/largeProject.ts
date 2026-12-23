import type { ApexProject, NetNode } from '../src/core/types';

/**
 * A large project for speed tests: copies of a project side by side on one board, each with a sheet
 * of its own. Ground and supplies are shared, every other net belongs to its copy.
 */
export function repeatProject(source: ApexProject, columns: number, rows: number): ApexProject {
  const xs = source.pcb.boardOutline.map((p) => p.x);
  const ys = source.pcb.boardOutline.map((p) => p.y);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
  const result: ApexProject = structuredClone(source);
  const { pcb, schematic, netGraph } = result;
  const sheet = schematic.sheets[0];
  const board = structuredClone(pcb);
  Object.assign(pcb, { footprints: [], tracks: [], vias: [], zones: [], graphics: [], texts: [] });
  schematic.sheets = [];
  const shared = (net: string) => netGraph.nets[net]?.isPower ?? true;
  const nets: Record<string, NetNode> = {};

  for (let k = 0; k < columns * rows; k++) {
    const dx = (k % columns) * w;
    const dy = Math.floor(k / columns) * h;
    const id = (text: string) => `${text}_${k}`;
    const reference = (text: string) => text.replace(/\d+$/, (n) => String(Number(n) + k * 100));
    const net = (name: string | undefined) => (!name || shared(name) ? name : `${name}_${k}`);
    const onNet = <T extends { netId?: string; netName?: string }>(o: T): T => ({ ...o, netName: net(o.netName), netId: o.netName && !shared(o.netName) ? id(o.netId ?? '') : o.netId });
    const move = <T extends { x: number; y: number }>(o: T): T => ({ ...o, x: o.x + dx, y: o.y + dy });

    pcb.footprints.push(...board.footprints.map((f) => move({ ...f, id: id(f.id), reference: reference(f.reference), pads: f.pads.map(onNet) })));
    pcb.tracks.push(...board.tracks.map((t) => onNet({ ...t, id: id(t.id), x1: t.x1 + dx, y1: t.y1 + dy, x2: t.x2 + dx, y2: t.y2 + dy })));
    pcb.vias.push(...board.vias.map((v) => onNet(move({ ...v, id: id(v.id) }))));
    pcb.zones.push(...board.zones.map((z) => ({ ...z, id: id(z.id), points: z.points.map(move), filledPolygons: z.filledPolygons?.map((p) => p.map(move)) })));
    pcb.graphics.push(...board.graphics.map((g) => (g.x === undefined || g.y === undefined ? g : { ...g, x: g.x + dx, y: g.y + dy })));

    const copy = structuredClone(sheet);
    const renamed = <T extends { id: string }>(list: T[] = []) => list.map((o) => ({ ...o, id: id(o.id) }));
    schematic.sheets.push({
      ...copy,
      id: id(copy.id),
      title: `Part ${k + 1}`,
      sheetNumber: k + 1,
      symbols: copy.symbols.map((s) => ({ ...s, id: id(s.id), reference: reference(s.reference) })),
      labels: renamed(copy.labels).map((l) => ({ ...l, text: net(l.text)! })),
      wires: renamed(copy.wires),
      junctions: renamed(copy.junctions),
      noConnects: renamed(copy.noConnects),
      texts: renamed(copy.texts),
    });
    for (const [name, node] of Object.entries(netGraph.nets)) {
      const target = (nets[net(name)!] ??= { ...node, id: shared(name) ? node.id : id(node.id), name: net(name)!, pins: [] });
      target.pins.push(...node.pins.map((p) => ({ ...p, symbolId: id(p.symbolId), symbolRef: reference(p.symbolRef) })));
    }
  }
  netGraph.nets = nets;
  schematic.activeSheetId = schematic.sheets[0].id;
  pcb.boardOutline = [{ x: x0, y: y0 }, { x: x0 + w * columns, y: y0 }, { x: x0 + w * columns, y: y0 + h * rows }, { x: x0, y: y0 + h * rows }];
  result.metadata = { ...result.metadata, id: 'large-project', name: 'Large Project' };
  return result;
}
