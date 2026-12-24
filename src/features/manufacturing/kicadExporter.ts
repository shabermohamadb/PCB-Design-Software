/**
 * FLOZ ECA - KiCad export
 *
 * Writes the design as a KiCad project in the KiCad 7 file format, which later versions open as
 * well. KiCad angles run counter-clockwise, ours clockwise, and the Y axis of KiCad library
 * symbols points up, so both are converted here.
 */

import {
  ApexProject, FootprintGraphicShape, HierarchicalSheet, PCBFootprintInstance, PCBLayerId, Point2D, SchematicPin, SchematicSheet,
  SchematicSymbolInstance, SymbolDefinition, SymbolGraphicShape,
} from '@core/types';
import { TOUCH } from '@core/schematic/wiring';
import { SchematicHelper } from '@core/schematic/helper';
import { childSheetOf, powerPortName, sheetPinPosition } from '@core/schematic/connectivity';
import { pointToSegmentDistance } from '@core/geometry/shapes';
import { boardCopperLayers } from '@core/pcb/boardItems';
import { isBoardPart } from '@core/pcb/boardSync';
import { canonicalLayer, isFilledPolygon, MASK_EXPANSION_MM } from '@core/pcb/layerPlot';
import { shapeStrokes, strokeSegments } from '@core/pcb/graphics';
import { uprightAngle } from '@core/pcb/strokeText';
import { stableUuid } from '@core/util/uuid';
import { APP_NAME, APP_VERSION } from '@core/appInfo';
import { libraryRegistry } from '@services/libraries/libraryRegistry';
import { withFreshZones } from './gerberGenerator';

export interface ExportedFile {
  name: string;
  content: string;
}

const q = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n')}"`;
const n = (v: number): string => String(Math.round((v + Number.EPSILON) * 1e4) / 1e4 || 0);
const xy = (p: Point2D): string => `${n(p.x)} ${n(p.y)}`;
const ccw = (degrees: number): number => (((-degrees % 360) + 360) % 360) || 0;
const FONT = '(effects (font (size 1.27 1.27)))';
const HIDDEN = '(effects (font (size 1.27 1.27)) hide)';

const LAYER_NAMES: Partial<Record<PCBLayerId, string>> = {
  'F.Silkscreen': 'F.SilkS', 'B.Silkscreen': 'B.SilkS', 'F.Courtyard': 'F.CrtYd', 'B.Courtyard': 'B.CrtYd', 'F.Adhesive': 'F.Adhes', 'B.Adhesive': 'B.Adhes',
  'User.Drawings': 'Dwgs.User', 'User.Comments': 'Cmts.User', 'User.Eco1': 'Eco1.User', 'User.Eco2': 'Eco2.User',
  'F.Coverlay': 'User.1', 'B.Coverlay': 'User.2', 'Stiffener.FR4': 'User.3', 'Stiffener.PI': 'User.3', 'Stiffener.Alu': 'User.3', 'Bend.Lines': 'User.4',
};
const kicadLayer = (layer: PCBLayerId): string => LAYER_NAMES[canonicalLayer(layer)] ?? layer;

const fileBase = (project: ApexProject): string => project.metadata.name.trim().replace(/[^\w.-]+/g, '_') || 'project';

export class KiCadExporter {
  /** Project file, schematic sheets and board */
  public static exportProject(project: ApexProject): ExportedFile[] {
    const base = fileBase(project);
    return [
      { name: `${base}.kicad_pro`, content: this.exportProjectSettings(project) },
      ...this.exportSchematicFiles(project),
      { name: `${base}.kicad_pcb`, content: this.exportPCB(project) },
    ];
  }

  private static exportProjectSettings(project: ApexProject): string {
    const r = project.designRules;
    const netClass = (c: typeof r.defaultNetClass) => ({
      name: c.name, clearance: c.clearance, track_width: c.trackWidth, via_diameter: c.viaDiameter, via_drill: c.viaDrill,
      diff_pair_width: c.diffPairWidth ?? c.trackWidth, diff_pair_gap: c.diffPairGap ?? c.clearance, diff_pair_via_gap: 0.25, microvia_diameter: 0.3, microvia_drill: 0.1,
      wire_width: 6, bus_width: 12, line_style: 0, pcb_color: 'rgba(0, 0, 0, 0.000)', schematic_color: 'rgba(0, 0, 0, 0.000)',
    });
    return JSON.stringify(
      {
        board: {
          design_settings: {
            rules: {
              min_clearance: r.minClearance, min_track_width: r.minTrackWidth, min_via_diameter: r.minViaDiameter, min_through_hole_diameter: r.minDrillDiameter,
            },
          },
        },
        meta: { filename: `${fileBase(project)}.kicad_pro`, version: 1 },
        net_settings: { classes: [{ ...netClass(r.defaultNetClass), name: 'Default' }, ...Object.values(r.customNetClasses || {}).filter((c) => c.name !== 'Default').map(netClass)], meta: { version: 3 } },
        sheets: [],
        text_variables: {},
      },
      null,
      2
    );
  }

  // -------------------------------------------------------------------------
  // Schematic
  // -------------------------------------------------------------------------

  /** The root schematic sheet */
  public static exportSchematic(project: ApexProject): string {
    return this.exportSchematicFiles(project)[0].content;
  }

  /** One file per sheet, the root sheet first */
  public static exportSchematicFiles(project: ApexProject): ExportedFile[] {
    const base = fileBase(project);
    const sheets = project.schematic.sheets;
    const childOf = (block: HierarchicalSheet) => childSheetOf(block, sheets);
    const parents = new Map<string, { sheet: SchematicSheet; block: HierarchicalSheet }>();
    sheets.forEach((sheet) =>
      (sheet.hierarchicalSheets || []).forEach((block) => {
        const child = childOf(block);
        if (child && child !== sheets[0] && !parents.has(child.id)) parents.set(child.id, { sheet, block });
      })
    );
    // KiCad reaches every sheet through a block. Sheets that stand alone here get one on the root sheet.
    const added = sheets.slice(1).filter((s) => !parents.has(s.id)).map((sheet, i): HierarchicalSheet => {
      const block: HierarchicalSheet = { id: sheet.id, name: sheet.title, filename: '', x: 20 + i * 45, y: 10, width: 35, height: 12, pins: [] };
      parents.set(sheet.id, { sheet: sheets[0], block });
      return block;
    });
    const uuidOf = (sheet: SchematicSheet) => stableUuid(`${project.metadata.id}/sheet/${sheet.id}`);
    const nameOf = (sheet: SchematicSheet, i: number) => (i === 0 ? `${base}.kicad_sch` : `${base}-${i + 1}-${sheet.title.replace(/[^\w.-]+/g, '_')}.kicad_sch`);
    const pathOf = (sheet: SchematicSheet): string => {
      const parent = parents.get(sheet.id);
      return parent && sheet !== sheets[0] ? `${pathOf(parent.sheet)}/${uuidOf(sheet)}` : `/${uuidOf(sheets[0])}`;
    };
    return sheets.map((sheet, i) => ({
      name: nameOf(sheet, i),
      content: this.sheet(project, sheet, {
        root: i === 0,
        uuid: uuidOf(sheet),
        path: pathOf(sheet),
        blocks: [...(sheet.hierarchicalSheets || []), ...(i === 0 ? added : [])].map((block) => {
          const child = childOf(block);
          return { block, uuid: child ? uuidOf(child) : stableUuid(block.id), file: child ? nameOf(child, sheets.indexOf(child)) : block.filename, page: child ? sheets.indexOf(child) + 1 : 0 };
        }),
      }),
    }));
  }

  private static sheet(
    project: ApexProject,
    sheet: SchematicSheet,
    place: { root: boolean; uuid: string; path: string; blocks: Array<{ block: HierarchicalSheet; uuid: string; file: string; page: number }> }
  ): string {
    const id = (kind: string, key: string) => stableUuid(`${place.uuid}/${kind}/${key}`);
    const library = new Map<string, string>();
    const symbols = sheet.symbols.map((sym, i) => this.symbol(project, sym, id('symbol', sym.id || String(i)), place.path, library));
    (sheet.powerSymbols || []).forEach((p, i) => {
      const pin: SchematicPin = { id: 'p1', number: '1', name: p.netName, electricalType: 'power_in', x: 0, y: 0, length: 0, orientation: 270, visible: false };
      const sym: SchematicSymbolInstance = { id: p.id, symbolDefId: 'power_port', reference: `#PWR9${i}`, value: p.netName, footprint: '', x: p.x, y: p.y, rotation: 0, mirrorX: false, unit: 1, fields: {}, pins: [pin] };
      symbols.push(this.symbol(project, sym, id('power', p.id), place.path, library));
    });

    const { wires, junctions } = this.connections(sheet, place.blocks.map((b) => b.block));
    const out: string[] = [
      '(kicad_sch (version 20230121) (generator eeschema)',
      `  (uuid ${place.uuid})`,
      '  (paper "A2")',
      `  (title_block (title ${q(sheet.title && !place.root ? `${project.metadata.name} - ${sheet.title}` : project.metadata.name)}) (rev ${q(project.metadata.version || '')}) (comment 1 ${q(`Exported by ${APP_NAME} ${APP_VERSION}`)}))`,
      '  (lib_symbols',
      ...library.values(),
      '  )',
      ...junctions.map((p, i) => `  (junction (at ${xy(p)}) (diameter 0) (color 0 0 0 0) (uuid ${id('junction', String(i))}))`),
      ...(sheet.noConnects || []).map((c) => `  (no_connect (at ${xy(c)}) (uuid ${id('nc', c.id)}))`),
      ...wires.map(([a, b], i) => `  (wire (pts (xy ${xy(a)}) (xy ${xy(b)})) (stroke (width 0) (type default)) (uuid ${id('wire', String(i))}))`),
      ...(sheet.buses || []).map((b) => `  (bus (pts (xy ${n(b.x1)} ${n(b.y1)}) (xy ${n(b.x2)} ${n(b.y2)})) (stroke (width 0) (type default)) (uuid ${id('bus', b.id)}))`),
      ...(sheet.texts || []).map((t) => `  (text ${q(t.text)} (at ${n(t.x)} ${n(t.y)} 0) (effects (font (size ${n(t.fontSize || 1.27)} ${n(t.fontSize || 1.27)})) (justify left bottom)) (uuid ${id('text', t.id)}))`),
      ...(sheet.labels || []).map((l) => {
        const kind = l.type === 'global' ? 'global_label' : l.type === 'hierarchical' ? 'hierarchical_label' : 'label';
        const shape = kind === 'label' ? '' : ' (shape input)';
        const angle = ccw(l.orientation || 0);
        return `  (${kind} ${q(l.text)}${shape} (at ${xy(l)} ${angle}) (effects (font (size 1.27 1.27)) (justify ${angle === 180 || angle === 270 ? 'right' : 'left'}${kind === 'label' ? ' bottom' : ''})) (uuid ${id('label', l.id)}))`;
      }),
      ...symbols,
      ...place.blocks.map(({ block, uuid, file, page }) =>
        [
          `  (sheet (at ${xy(block)}) (size ${n(block.width)} ${n(block.height)}) (stroke (width 0) (type solid)) (fill (color 0 0 0 0.0000)) (uuid ${uuid})`,
          `    (property "Sheetname" ${q(block.name)} (at ${n(block.x)} ${n(block.y - 0.7)} 0) (effects (font (size 1.27 1.27)) (justify left bottom)))`,
          `    (property "Sheetfile" ${q(file)} (at ${n(block.x)} ${n(block.y + block.height + 0.6)} 0) (effects (font (size 1.27 1.27)) (justify left top)))`,
          ...block.pins.map((p) => {
            const angle = { right: 0, top: 90, left: 180, bottom: 270 }[p.side];
            return `    (pin ${q(p.name)} ${p.type} (at ${xy(sheetPinPosition(block, p))} ${angle}) ${FONT} (uuid ${id('sheetpin', `${block.id}/${p.id}`)}))`;
          }),
          `    (instances (project ${q(fileBase(project))} (path ${q(place.path)} (page ${q(String(page))}))))`,
          '  )',
        ].join('\n')
      ),
    ];
    if (place.root) out.push('  (sheet_instances (path "/" (page "1")))');
    out.push(')', '');
    return out.join('\n');
  }

  /**
   * Wires and junctions with ends moved exactly onto what they touch. This app allows for rounding
   * and joins wire ends that meet the middle of another wire; KiCad needs equal coordinates and a
   * junction there.
   */
  private static connections(sheet: SchematicSheet, blocks: HierarchicalSheet[]): { wires: Array<[Point2D, Point2D]>; junctions: Point2D[] } {
    const pins = [
      ...sheet.symbols.flatMap((s) => s.pins.map((p) => SchematicHelper.getSymbolPinWorldPosition(s, p))),
      ...(sheet.powerSymbols || []).map((p) => ({ x: p.x, y: p.y })),
      ...blocks.flatMap((b) => b.pins.map((p) => sheetPinPosition(b, p))),
    ];
    const near = (list: Point2D[], p: Point2D) => list.find((c) => Math.hypot(c.x - p.x, c.y - p.y) <= TOUCH);
    const wires = (sheet.wires || []).map((w): [Point2D, Point2D] => {
      const snap = (p: Point2D) => near(pins, p) ?? p;
      return [snap({ x: w.x1, y: w.y1 }), snap({ x: w.x2, y: w.y2 })];
    });
    const inside = (p: Point2D, [a, b]: [Point2D, Point2D]) => Math.hypot(p.x - a.x, p.y - a.y) > TOUCH && Math.hypot(p.x - b.x, p.y - b.y) > TOUCH && pointToSegmentDistance(p, a, b) <= TOUCH;
    const junctions: Point2D[] = [];
    const joint = (p: Point2D) => {
      if (!near(junctions, p)) junctions.push({ x: p.x, y: p.y });
    };
    (sheet.junctions || []).forEach(joint);
    [...pins, ...wires.flat()].forEach((p) => {
      if (wires.some((w) => inside(p, w))) joint(p);
    });
    // KiCad attaches a junction to a wire only when the wire is split there
    const split = wires.flatMap((w) => {
      const [a, b] = w;
      const cuts = junctions.filter((j) => inside(j, w)).sort((p, r) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(r.x - a.x, r.y - a.y));
      const path = [a, ...cuts, b];
      return path.slice(1).map((p, i): [Point2D, Point2D] => [path[i], p]);
    });
    return { wires: split, junctions };
  }

  private static symbol(project: ApexProject, sym: SchematicSymbolInstance, uuid: string, path: string, library: Map<string, string>): string {
    const power = powerPortName(sym);
    const libId = this.librarySymbol(sym, power, library);
    const value = power ?? sym.value;
    const part = isBoardPart(sym);
    const fields = Object.entries(sym.fields || {}).filter(([k, v]) => v && !['Reference', 'Value', 'Footprint', 'Datasheet'].includes(k));
    // KiCad mirrors after turning, this app before, which reverses the direction of the turn
    const angle = sym.mirrorX ? (sym.rotation || 0) % 360 : ccw(sym.rotation || 0);
    // Texts go above and below everything the symbol draws
    const tips = sym.pins.map((p) => SchematicHelper.getSymbolPinWorldPosition(sym, p).y - sym.y);
    const corners = (libraryRegistry.getSymbolById(sym.symbolDefId)?.shapes ?? []).flatMap((s) => (s.type === 'rectangle' ? [(s.height || 0) / 2, (s.width || 0) / 2] : s.radius ? [s.radius] : []));
    const reach = Math.max(3, ...(sym.pins.length > 3 ? tips.map(Math.abs) : []), ...corners) + 1.5;
    const at = (side: number) => `(at ${n(sym.x)} ${n(sym.y + side * reach)} 0)`;
    return [
      `  (symbol (lib_id ${q(libId)}) (at ${xy(sym)} ${angle})${sym.mirrorX ? ' (mirror y)' : ''} (unit ${sym.unit || 1})`,
      `    (in_bom ${part ? 'yes' : 'no'}) (on_board ${part ? 'yes' : 'no'}) (dnp no) (uuid ${uuid})`,
      `    (property "Reference" ${q(sym.reference)} ${at(-1)} ${sym.reference.startsWith('#') ? HIDDEN : FONT})`,
      `    (property "Value" ${q(value)} ${at(1)} ${FONT})`,
      `    (property "Footprint" ${q(sym.footprint || '')} ${at(0)} ${HIDDEN})`,
      `    (property "Datasheet" ${q(sym.fields?.Datasheet || '')} ${at(0)} ${HIDDEN})`,
      ...fields.map(([k, v]) => `    (property ${q(k)} ${q(String(v))} ${at(0)} ${HIDDEN})`),
      ...sym.pins.map((p) => `    (pin ${q(p.number)} (uuid ${stableUuid(`${uuid}/${p.number}`)}))`),
      `    (instances (project ${q(fileBase(project))} (path ${q(path)} (reference ${q(sym.reference)}) (unit ${sym.unit || 1}))))`,
      '  )',
    ].join('\n');
  }

  /** Adds the library symbol for an instance, if it is not there yet, and returns its library id */
  private static librarySymbol(sym: SchematicSymbolInstance, power: string | null, library: Map<string, string>): string {
    const def = libraryRegistry.getSymbolById(sym.symbolDefId);
    const name = (power ? `PWR_${power}` : sym.symbolDefId.split(':').pop() || 'symbol').replace(/[^\w+.-]/g, '_');
    const units = def?.units?.length ? def.units : null;
    let shared: { pins: SchematicPin[]; shapes: SymbolGraphicShape[] } = { pins: [], shapes: [] };
    let own: Array<{ unit: number; pins: SchematicPin[]; shapes: SymbolGraphicShape[] }>;
    if (units) {
      own = units.filter((u) => u.unit > 0).map((u) => (u.unit === (sym.unit || 1) ? { ...u, pins: sym.pins } : u));
      const zero = units.find((u) => u.unit === 0);
      if (zero) shared = { pins: [], shapes: zero.shapes };
    } else {
      own = [{ unit: 1, pins: sym.pins, shapes: def?.shapes ?? this.bodyFor(sym.pins) }];
    }
    if (power) own = own.map((u) => ({ ...u, pins: u.pins.map((p) => ({ ...p, name: power, electricalType: 'power_in' as const, visible: false })) }));

    const body = (item: string) => this.librarySymbolText(item, sym, def, power, shared, own);
    // Instances whose pins were edited get their own library symbol
    for (let variant = 1; ; variant++) {
      const item = variant === 1 ? name : `${name}_${variant}`;
      const text = body(item);
      const existing = library.get(item);
      if (existing === undefined) library.set(item, text);
      if (existing === undefined || existing === text) return `FLOZ:${item}`;
    }
  }

  private static librarySymbolText(
    item: string, sym: SchematicSymbolInstance, def: SymbolDefinition | undefined, power: string | null,
    shared: { shapes: SymbolGraphicShape[] }, units: Array<{ unit: number; pins: SchematicPin[]; shapes: SymbolGraphicShape[] }>
  ): string {
    const prefix = sym.reference.replace(/[\d?]+$/, '') || 'U';
    const part = isBoardPart(sym) ? 'yes' : 'no';
    const type = (p: SchematicPin) => ({ not_connected: 'no_connect' } as Record<string, string>)[p.electricalType] ?? p.electricalType;
    const styles: Record<string, string> = { inverted: 'inverted', clock: 'clock', inverted_clock: 'inverted_clock' };
    const pin = (p: SchematicPin) => {
      const length = p.length ?? 2.54;
      const rad = (p.orientation * Math.PI) / 180;
      const tip = { x: p.x + Math.cos(rad) * length, y: -(p.y + Math.sin(rad) * length) };
      return `        (pin ${type(p)} ${styles[p.graphicStyle as string] ?? 'line'} (at ${xy(tip)} ${(540 - p.orientation) % 360}) (length ${n(length)})${p.visible === false ? ' hide' : ''} (name ${q(p.name || '~')} ${FONT}) (number ${q(p.number)} ${FONT}))`;
    };
    return [
      `    (symbol ${q(`FLOZ:${item}`)}${power ? ' (power)' : ''} (in_bom ${part}) (on_board ${part})`,
      `      (property "Reference" ${q(prefix)} (at 0 5 0) ${FONT})`,
      `      (property "Value" ${q(power ?? def?.name ?? item)} (at 0 -5 0) ${FONT})`,
      `      (property "Footprint" ${q(def?.defaultFootprint ?? '')} (at 0 0 0) ${HIDDEN})`,
      `      (property "Datasheet" ${q(def?.datasheet ?? '')} (at 0 0 0) ${HIDDEN})`,
      ...(shared.shapes.length ? [`      (symbol ${q(`${item}_0_1`)}`, ...shared.shapes.flatMap((s) => this.symbolShape(s)), '      )'] : []),
      ...units.flatMap((u) => [`      (symbol ${q(`${item}_${u.unit}_1`)}`, ...u.shapes.flatMap((s) => this.symbolShape(s)), ...u.pins.map(pin), '      )']),
      '    )',
    ].join('\n');
  }

  private static bodyFor(pins: SchematicPin[]): SymbolGraphicShape[] {
    const xs = pins.map((p) => p.x);
    const ys = pins.map((p) => p.y);
    if (pins.length === 0) return [];
    const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return [{ type: 'rectangle', x: (x1 + x2) / 2, y: (y1 + y2) / 2, width: Math.max(x2 - x1, 4), height: y2 - y1 + 4 }];
  }

  private static symbolShape(s: SymbolGraphicShape): string[] {
    const style = `(stroke (width ${n(s.strokeWidth ?? 0.25)}) (type default)) (fill (type ${s.filled ? 'background' : 'none'}))`;
    const p = (x: number, y: number) => `${n(x)} ${n(-y)}`;
    const line = (points: Point2D[], closed = false) => {
      const path = closed ? [...points, points[0]] : points;
      return points.length < 2 ? [] : [`        (polyline (pts ${path.map((c) => `(xy ${p(c.x, c.y)})`).join(' ')}) ${style})`];
    };
    const [x, y] = [s.x || 0, s.y || 0];
    switch (s.type) {
      case 'rectangle':
        // Positioned by the centre
        return [`        (rectangle (start ${p(x - (s.width || 0) / 2, y - (s.height || 0) / 2)}) (end ${p(x + (s.width || 0) / 2, y + (s.height || 0) / 2)}) ${style})`];
      case 'circle':
        return [`        (circle (center ${p(x, y)}) (radius ${n(s.radius || 0)}) ${style})`];
      case 'arc': {
        if (s.points && s.points.length >= 2) return line(s.points);
        const [from, to] = s.counterclockwise ? [s.endAngle ?? 360, s.startAngle ?? 0] : [s.startAngle ?? 0, s.endAngle ?? 360];
        const strokes = shapeStrokes({ type: 'arc', layer: 'F.Fab', x, y, radius: s.radius, startAngle: from, endAngle: to });
        return strokes.flatMap((k) => line(k.points));
      }
      case 'text':
        return s.text ? [`        (text ${q(s.text)} (at ${p(x, y)} ${ccw(s.rotation || 0) * 10}) (effects (font (size ${n(s.fontSize || 1.27)} ${n(s.fontSize || 1.27)}))))`] : [];
      default:
        return line(s.points || [], s.type === 'polygon');
    }
  }

  // -------------------------------------------------------------------------
  // Board
  // -------------------------------------------------------------------------

  public static exportPCB(source: ApexProject): string {
    const project = withFreshZones(source);
    const pcb = project.pcb;
    const id = (kind: string, key: string) => stableUuid(`${project.metadata.id}/pcb/${kind}/${key}`);
    const copper = boardCopperLayers(pcb);

    const names = new Set<string>();
    [...pcb.tracks, ...pcb.vias, ...pcb.zones, ...pcb.footprints.flatMap((fp) => fp.pads)].forEach((item) => item.netName && names.add(item.netName));
    const nets = new Map([...names].sort().map((name, i) => [name, i + 1]));
    const net = (name?: string) => (name && nets.get(name)) || 0;

    const layers = [
      ...copper.map((l, i) => `    (${i === 0 ? 0 : i === copper.length - 1 ? 31 : i} "${l}" signal)`),
      ...[[32, 'B.Adhes', 'B.Adhesive'], [33, 'F.Adhes', 'F.Adhesive'], [34, 'B.Paste'], [35, 'F.Paste'], [36, 'B.SilkS', 'B.Silkscreen'], [37, 'F.SilkS', 'F.Silkscreen'], [38, 'B.Mask'], [39, 'F.Mask'],
        [40, 'Dwgs.User', 'User.Drawings'], [41, 'Cmts.User', 'User.Comments'], [42, 'Eco1.User', 'User.Eco1'], [43, 'Eco2.User', 'User.Eco2'], [44, 'Edge.Cuts'], [45, 'Margin'],
        [46, 'B.CrtYd', 'B.Courtyard'], [47, 'F.CrtYd', 'F.Courtyard'], [48, 'B.Fab'], [49, 'F.Fab'], [50, 'User.1'], [51, 'User.2'], [52, 'User.3'], [53, 'User.4']]
        .map(([num, name, alias]) => `    (${num} "${name}" user${alias ? ` "${alias}"` : ''})`),
    ];

    const out: string[] = [
      '(kicad_pcb (version 20221018) (generator pcbnew)',
      `  (general (thickness ${n(pcb.boardThickness || 1.6)}))`,
      '  (paper "A4")',
      `  (title_block (title ${q(project.metadata.name)}) (rev ${q(project.metadata.version || '')}) (comment 1 ${q(`Exported by ${APP_NAME} ${APP_VERSION}`)}))`,
      '  (layers',
      ...layers,
      '  )',
      `  (setup (pad_to_mask_clearance ${MASK_EXPANSION_MM}) (aux_axis_origin 0 0))`,
      '  (net 0 "")',
      ...[...nets].map(([name, num]) => `  (net ${num} ${q(name)})`),
      ...pcb.footprints.map((fp) => this.footprint(fp, net, id('footprint', fp.id))),
      ...pcb.tracks.map((t) => `  (segment (start ${n(t.x1)} ${n(t.y1)}) (end ${n(t.x2)} ${n(t.y2)}) (width ${n(t.width)})${t.locked ? ' locked' : ''} (layer "${t.layer}") (net ${net(t.netName)}) (tstamp ${id('track', t.id)}))`),
      ...pcb.vias.map((v) => {
        const type = v.type === 'microvia' ? ' micro' : v.type === 'through' ? '' : ' blind';
        const span = v.type === 'through' ? ['F.Cu', 'B.Cu'] : [v.startLayer, v.endLayer];
        return `  (via${type}${v.locked ? ' locked' : ''} (at ${xy(v)}) (size ${n(v.diameter)}) (drill ${n(v.drillDiameter)}) (layers "${span[0]}" "${span[1]}") (net ${net(v.netName)}) (tstamp ${id('via', v.id)}))`;
      }),
      ...pcb.zones.filter((z) => z.points.length >= 3).map((z) => {
        const width = Math.max(z.minWidth || 0.25, 0.01);
        return [
          `  (zone (net ${net(z.netName)}) (net_name ${q(z.netName || '')}) (layer "${z.layer}") (tstamp ${id('zone', z.id)}) (hatch edge 0.5) (priority ${Math.max(0, Math.round(z.priority || 0))})`,
          `    (connect_pads (clearance ${n(z.clearance)})) (min_thickness ${n(width)}) (filled_areas_thickness no)`,
          `    (fill yes (thermal_gap ${n(z.thermalReliefGap || 0.3)}) (thermal_bridge_width ${n(Math.max(z.thermalReliefWidth || 0.3, width))})${z.keepIslands ? ' (island_removal_mode 1)' : ''})`,
          `    (polygon (pts ${z.points.map((p) => `(xy ${xy(p)})`).join(' ')}))`,
          ...(z.filledPolygons || []).map((poly) => `    (filled_polygon (layer "${z.layer}") (pts ${poly.map((p) => `(xy ${xy(p)})`).join(' ')}))`),
          '  )',
        ].join('\n');
      }),
      ...(pcb.keepouts || []).filter((k) => k.points.length >= 3).map((k) => {
        const allowed = (no: boolean) => (no ? 'not_allowed' : 'allowed');
        return `  (zone (net 0) (net_name "") (${k.layer === 'All' ? 'layers "*.Cu"' : `layer "${k.layer}"`}) (tstamp ${id('keepout', k.id)}) (hatch full 0.5) (connect_pads (clearance 0)) (min_thickness 0.25)` +
          ` (keepout (tracks ${allowed(k.noTracks)}) (vias ${allowed(k.noVias)}) (pads allowed) (copperpour ${allowed(k.noCopperPour)}) (footprints ${allowed(k.noComponents)})) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon (pts ${k.points.map((p) => `(xy ${xy(p)})`).join(' ')})))`;
      }),
      ...(pcb.boardOutline.length >= 3
        ? pcb.boardOutline.map((p, i) => `  (gr_line (start ${xy(p)}) (end ${xy(pcb.boardOutline[(i + 1) % pcb.boardOutline.length])}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts") (tstamp ${id('outline', String(i))}))`)
        : []),
      ...(pcb.graphics || []).flatMap((g, i) => this.graphic('gr', g, (part) => id('graphic', `${i}/${part}`))),
      ...(pcb.texts || []).map((t) => {
        const mirror = t.mirror || t.layer.startsWith('B.');
        return `  (gr_text ${q(t.text)} (at ${xy(t)} ${ccw(t.rotation || 0)}) (layer "${kicadLayer(t.layer)}") (tstamp ${id('text', t.id)}) (effects (font (size ${n(t.fontSize || 1)} ${n(t.fontSize || 1)}) (thickness ${n(t.strokeWidth || 0.15)}))${mirror ? ' (justify mirror)' : ''}))`;
      }),
      ')',
      '',
    ];
    return out.join('\n');
  }

  private static graphic(kind: 'gr' | 'fp', g: FootprintGraphicShape, id: (part: string) => string): string[] {
    const layer = `(layer "${kicadLayer(g.layer)}")`;
    const style = `(stroke (width ${n(g.strokeWidth || 0.12)}) (type solid))`;
    if (g.type === 'text') {
      const size = n(g.fontSize || 1);
      return g.text ? [`  (${kind}_text ${kind === 'fp' ? 'user ' : ''}${q(g.text)} (at ${n(g.x || 0)} ${n(g.y || 0)}) ${layer} (effects (font (size ${size} ${size}) (thickness ${n(g.strokeWidth || 0.15)}))${g.layer.startsWith('B.') ? ' (justify mirror)' : ''}) (tstamp ${id('0')}))`] : [];
    }
    if (g.type === 'circle') {
      const [x, y] = [g.x || 0, g.y || 0];
      return [`  (${kind}_circle (center ${n(x)} ${n(y)}) (end ${n(x + (g.radius || 0))} ${n(y)}) ${style} (fill none) ${layer} (tstamp ${id('0')}))`];
    }
    if (g.type === 'polygon' && g.points && g.points.length >= 3 && g.layer !== 'Edge.Cuts') {
      return [`  (${kind}_poly (pts ${g.points.map((p) => `(xy ${xy(p)})`).join(' ')}) ${style} (fill ${isFilledPolygon(g) ? 'solid' : 'none'}) ${layer} (tstamp ${id('0')}))`];
    }
    return shapeStrokes(g).flatMap(strokeSegments).map(([a, b], i) => `  (${kind}_line (start ${xy(a)}) (end ${xy(b)}) ${style} ${layer} (tstamp ${id(String(i))}))`);
  }

  private static footprint(fp: PCBFootprintInstance, net: (name?: string) => number, uuid: string): string {
    // Bottom parts are stored mirrored left to right here and top to bottom in KiCad, which
    // differs by half a turn of everything inside the footprint
    const back = fp.layer === 'B.Cu';
    const turn = (p: Point2D): Point2D => (back ? { x: -p.x, y: -p.y } : p);
    const angle = ccw((fp.rotation || 0) + (back ? 180 : 0));
    const upright = ccw(uprightAngle(fp.rotation || 0));
    const id = (kind: string) => stableUuid(`${uuid}/${kind}`);
    const side = back ? 'B' : 'F';

    const turned = fp.shapes.map((s): FootprintGraphicShape =>
      !back ? s : {
        ...s,
        ...(s.x !== undefined || s.y !== undefined ? turn({ x: s.x || 0, y: s.y || 0 }) : {}),
        ...(s.points ? { points: s.points.map(turn) } : {}),
        ...(s.type === 'arc' && !s.points ? { startAngle: (s.startAngle || 0) + 180, endAngle: (s.endAngle ?? 360) + 180 } : {}),
      }
    );
    const silk: PCBLayerId = back ? 'B.Silkscreen' : 'F.Silkscreen';
    const isReference = (s: FootprintGraphicShape) => s.type === 'text' && s.layer === silk && /\$\{REFERENCE\}|REF\*\*/.test(s.text || '');
    const isValue = (s: FootprintGraphicShape) => s.type === 'text' && /\$\{VALUE\}/.test(s.text || '');
    const reference = turned.find(isReference);
    const value = turned.find(isValue);
    const label = (kind: string, text: string, s: FootprintGraphicShape | undefined) => {
      const size = n(s?.fontSize || 1);
      return `    (fp_text ${kind} ${q(text)} (at ${n(s?.x || 0)} ${n(s?.y || 0)} ${upright}) (layer "${s ? kicadLayer(s.layer) : `${side}.Fab`}")${s ? '' : ' hide'} (effects (font (size ${size} ${size}) (thickness ${n(s?.strokeWidth || 0.15)}))${back ? ' (justify mirror)' : ''}) (tstamp ${id(kind)}))`;
    };
    const through = fp.pads.some((p) => p.type === 'through_hole');

    return [
      `  (footprint ${q(fp.footprintDefId)}${fp.locked ? ' locked' : ''} (layer "${fp.layer}") (tstamp ${uuid}) (at ${xy(fp)} ${angle})`,
      `    (attr ${through ? 'through_hole' : 'smd'})`,
      label('reference', fp.reference, reference),
      label('value', fp.value, value),
      ...turned.filter((s) => s !== reference && s !== value).flatMap((s, i) => this.graphic('fp', s, (part) => id(`shape/${i}/${part}`))).map((line) => `  ${line}`),
      ...fp.pads.map((pad, i) => {
        const type = { through_hole: 'thru_hole', npth: 'np_thru_hole', smd: 'smd' }[pad.type] ?? 'smd';
        const shape = pad.shape === 'circle' || pad.shape === 'oval' || pad.shape === 'rect' ? pad.shape : 'roundrect';
        const drill = pad.type === 'smd' ? '' : pad.drillSlot ? ` (drill oval ${n(pad.drillSlot.width)} ${n(pad.drillSlot.height)})` : ` (drill ${n(pad.drillDiameter || 0)})`;
        const own = (pad.layers || []).map((l) => `"${LAYER_NAMES[l] ?? l}"`);
        const padLayers = pad.type === 'smd' ? own : [...new Set(['"*.Cu"', ...own.filter((l) => !l.endsWith('.Cu"'))])];
        const num = net(pad.netName);
        return `    (pad ${q(pad.number)} ${type} ${shape} (at ${xy(turn(pad))} ${ccw((fp.rotation || 0) + (pad.rotation || 0))}) (size ${n(pad.width)} ${n(pad.height)})${drill} (layers ${padLayers.join(' ')})` +
          `${shape === 'roundrect' ? ` (roundrect_rratio ${n(pad.roundRadiusRatio ?? 0.25)})` : ''}${num ? ` (net ${num} ${q(pad.netName!)})` : ''} (tstamp ${id(`pad/${i}`)}))`;
      }),
      ...(fp.model3D?.modelPath
        ? [`    (model ${q(fp.model3D.modelPath)} (offset (xyz ${n(fp.model3D.offsetX)} ${n(fp.model3D.offsetY)} ${n(fp.model3D.offsetZ)})) (scale (xyz ${n(fp.model3D.scaleX)} ${n(fp.model3D.scaleY)} ${n(fp.model3D.scaleZ)})) (rotate (xyz ${n(fp.model3D.rotationX)} ${n(fp.model3D.rotationY)} ${n(fp.model3D.rotationZ)})))`]
        : []),
      '  )',
    ].join('\n');
  }
}
