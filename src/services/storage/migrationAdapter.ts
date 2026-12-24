/**
 * FLOZ ECA - Reading of project data from any source
 * Upgrades older projects, fills in missing sections and rejects data that is not a project. Damaged
 * items are left out and reported, so that a broken coordinate can never reach the engines.
 */

import { ApexProject, PCBFootprintInstance, PCBLayerId, PCBPad, SchematicSheet, StackupLayer } from '@core/types';
import { PROJECT_FORMAT, emptySheet, projectDefaults } from '@core/models/projectDefaults';
import { upgradeWires } from '@core/schematic/sheetEdit';
import { LayerManagerUtils } from '@core/pcb/layers';
import { repairFlippedFootprint } from '@core/pcb/boardItems';

export interface MigrationReport {
  project: ApexProject;
  /** What had to be repaired or left out, in words for the user */
  warnings: string[];
}

type Raw = Record<string, any>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPoint = (v: unknown) => isObject(v) && isNumber(v.x) && isNumber(v.y);

/** Keeps the default for every setting that is missing or has the wrong type */
function withDefaults<T extends object>(defaults: T, value: unknown): T {
  const out: Raw = { ...(isObject(value) ? value : {}) };
  Object.entries(defaults).forEach(([key, fallback]) => {
    const v = out[key];
    if (isObject(fallback)) out[key] = isObject(v) ? v : fallback;
    else if (Array.isArray(fallback)) out[key] = Array.isArray(v) ? v : fallback;
    else if (typeof fallback === 'number') out[key] = isNumber(v) ? v : fallback;
    else if (typeof v !== typeof fallback) out[key] = fallback;
  });
  return out as T;
}

export class ProjectMigrationAdapter {
  public static readonly CURRENT_SCHEMA_VERSION = PROJECT_FORMAT;

  /** Reads project data of this or an older version */
  public static migrate(data: unknown): ApexProject {
    return this.migrateWithReport(data).project;
  }

  public static migrateWithReport(data: unknown): MigrationReport {
    if (!isObject(data)) throw new Error('This is not a project: the file holds no project data.');
    if (!isObject(data.metadata) && !isObject(data.schematic) && !isObject(data.pcb)) {
      throw new Error('This is not a project: it has neither a schematic nor a board.');
    }
    const schema = parseFloat(String(data.metadata?.schemaVersion ?? '1'));
    if (schema >= 3) {
      throw new Error(`This project was saved by a newer version (format ${data.metadata.schemaVersion}). Update the program to open it.`);
    }

    const source: Raw = JSON.parse(JSON.stringify(data));
    const warnings: string[] = [];
    const defaults = projectDefaults();

    const list = (value: unknown, label: string, valid: (item: Raw) => boolean): any[] => {
      if (value === undefined || value === null) return [];
      if (!Array.isArray(value)) {
        warnings.push(`The list of ${label} was unreadable and has been left out.`);
        return [];
      }
      const kept = value.filter((item) => isObject(item) && valid(item));
      const lost = value.length - kept.length;
      if (lost > 0) warnings.push(`${lost} damaged ${label} left out.`);
      return kept;
    };
    const segment = (i: Raw) => isNumber(i.x1) && isNumber(i.y1) && isNumber(i.x2) && isNumber(i.y2);
    const polygon = (i: Raw) => Array.isArray(i.points) && i.points.every(isPoint);
    const shape = (i: Raw) =>
      typeof i.type === 'string' &&
      (i.points === undefined || polygon(i)) &&
      ['x', 'y', 'width', 'height', 'radius', 'startAngle', 'endAngle'].every((k) => i[k] === undefined || i[k] === null || isNumber(i[k]));

    // Items without an id cannot be selected or edited; two items with one id would change together
    const ids = new Set<string>();
    let nextId = 1;
    const identify = <T extends Raw>(items: T[], prefix: string): T[] =>
      items.map((item) => {
        let id = item.id === undefined || item.id === null ? '' : String(item.id);
        if (!id || ids.has(`${prefix}:${id}`)) {
          do id = `${prefix}_restored_${nextId++}`;
          while (ids.has(`${prefix}:${id}`));
        }
        ids.add(`${prefix}:${id}`);
        return item.id === id ? item : { ...item, id };
      });

    const now = new Date().toISOString();
    const metadata = withDefaults(
      {
        id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: 'Untitled Project',
        version: '1.0.0',
        author: '',
        description: '',
        createdAt: now,
        updatedAt: now,
        units: 'mm' as const,
      },
      source.metadata
    );
    if (!['mm', 'mil', 'inch'].includes(metadata.units)) metadata.units = 'mm';

    // ----- Schematic -----
    const rawSheets = isObject(source.schematic) ? list(source.schematic.sheets, 'schematic sheets', () => true) : [];
    const sheets: SchematicSheet[] = identify(rawSheets, 'sheet').map((raw, index) => {
      const base = emptySheet(raw.id, `Sheet ${index + 1}`, index + 1);
      const symbols = list(raw.symbols, 'symbols', (i) => isPoint(i) && typeof i.symbolDefId === 'string').map((s) => ({
        ...s,
        reference: String(s.reference ?? ''),
        value: String(s.value ?? ''),
        footprint: String(s.footprint ?? ''),
        rotation: isNumber(s.rotation) ? (((Math.round(s.rotation / 90) * 90) % 360) + 360) % 360 : 0,
        mirrorX: s.mirrorX === true,
        unit: isNumber(s.unit) && s.unit >= 1 ? s.unit : 1,
        fields: isObject(s.fields) ? s.fields : {},
        pins: list(s.pins, 'symbol pins', isPoint).map((p) => ({ ...p, number: String(p.number ?? ''), name: String(p.name ?? '') })),
      }));
      const sheet: SchematicSheet = {
        ...base,
        ...raw,
        title: typeof raw.title === 'string' && raw.title ? raw.title : base.title,
        sheetNumber: isNumber(raw.sheetNumber) ? raw.sheetNumber : base.sheetNumber,
        symbols: identify(symbols, 'sym'),
        wires: identify(list(raw.wires, 'wires', segment), 'wire'),
        junctions: identify(list(raw.junctions, 'junctions', isPoint), 'junc'),
        labels: identify(list(raw.labels, 'labels', (i) => isPoint(i) && typeof i.text === 'string'), 'lbl'),
        powerSymbols: identify(list(raw.powerSymbols, 'power symbols', (i) => isPoint(i) && typeof i.netName === 'string'), 'pwr'),
        noConnects: identify(list(raw.noConnects, 'no-connect marks', isPoint), 'nc'),
        busEntries: identify(list(raw.busEntries, 'bus entries', isPoint), 'be'),
        buses: identify(list(raw.buses, 'buses', segment), 'bus'),
        texts: identify(list(raw.texts, 'schematic texts', (i) => isPoint(i) && typeof i.text === 'string'), 'txt'),
        hierarchicalSheets: identify(
          list(raw.hierarchicalSheets, 'sheet symbols', (i) => isPoint(i) && isNumber(i.width) && isNumber(i.height)).map((h) => ({
            ...h,
            pins: list(h.pins, 'sheet pins', (p) => isNumber(p.offset)),
          })),
          'hs'
        ),
      };
      return schema < 2.1 ? upgradeWires(sheet) : sheet;
    });
    if (sheets.length === 0) sheets.push(emptySheet('sheet_1', 'Sheet 1', 1));
    const wanted = source.schematic?.activeSheetId;
    const activeSheetId = sheets.some((s) => s.id === wanted) ? wanted : sheets[0].id;

    // ----- Board -----
    const board: Raw = isObject(source.pcb) ? source.pcb : {};
    const pcb: ApexProject['pcb'] = {
      ...board,
      boardOutline: list(board.boardOutline, 'board outline points', isPoint) as any,
      stackup: list(board.stackup, 'stackup layers', (i) => typeof i.name === 'string' && typeof i.type === 'string').map((l) => ({
        ...l,
        thicknessMm: isNumber(l.thicknessMm) && l.thicknessMm >= 0 ? l.thicknessMm : 0,
      })) as any,
      footprints: identify(
        list(board.footprints, 'footprints', (i) => isPoint(i)).map((f) => this.readFootprint(f, list, shape)),
        'fp'
      ),
      tracks: identify(list(board.tracks, 'tracks', (i) => segment(i) && isNumber(i.width) && i.width > 0 && typeof i.layer === 'string'), 'trk') as any,
      vias: identify(
        list(board.vias, 'vias', (i) => isPoint(i) && isNumber(i.diameter) && i.diameter > 0 && isNumber(i.drillDiameter) && i.drillDiameter > 0).map((v) => ({
          ...v,
          type: ['through', 'blind', 'buried', 'microvia'].includes(v.type) ? v.type : 'through',
          startLayer: v.startLayer || 'F.Cu',
          endLayer: v.endLayer || 'B.Cu',
        })),
        'via'
      ) as any,
      zones: identify(list(board.zones, 'copper zones', polygon), 'zone').map((z: any) => ({
        ...z,
        priority: isNumber(z.priority) ? z.priority : 0,
        clearance: isNumber(z.clearance) ? z.clearance : defaults.designRules.defaultNetClass.clearance,
        minWidth: isNumber(z.minWidth) && z.minWidth > 0 ? z.minWidth : 0.25,
        thermalReliefGap: isNumber(z.thermalReliefGap) ? z.thermalReliefGap : 0.3,
        thermalReliefWidth: isNumber(z.thermalReliefWidth) ? z.thermalReliefWidth : 0.3,
        filledPolygons: Array.isArray(z.filledPolygons)
          ? z.filledPolygons.filter((ring: unknown) => Array.isArray(ring) && ring.every(isPoint))
          : undefined,
      })) as any,
      keepouts: identify(list(board.keepouts, 'keepouts', polygon), 'ko') as any,
      graphics: list(board.graphics, 'board graphics', shape) as any,
      texts: identify(list(board.texts, 'board texts', (i) => isPoint(i) && typeof i.text === 'string'), 'text').map((t: any) => ({
        ...t,
        fontSize: isNumber(t.fontSize) && t.fontSize > 0 ? t.fontSize : 1,
        strokeWidth: isNumber(t.strokeWidth) && t.strokeWidth > 0 ? t.strokeWidth : 0.15,
        rotation: isNumber(t.rotation) ? t.rotation : 0,
      })) as any,
      dimensions: identify(list(board.dimensions, 'dimensions', segment), 'dim') as any,
      boardThickness: isNumber(board.boardThickness) && board.boardThickness > 0 ? board.boardThickness : 1.6,
      solderMaskColor: typeof board.solderMaskColor === 'string' ? board.solderMaskColor : '#15803d',
      silkscreenColor: typeof board.silkscreenColor === 'string' ? board.silkscreenColor : '#ffffff',
    };
    if (!pcb.stackup.some((l) => l.type === 'copper')) pcb.stackup = this.createDefaultStackup(2);

    // ----- Nets -----
    const nets: ApexProject['netGraph']['nets'] = {};
    if (isObject(source.netGraph) && isObject(source.netGraph.nets)) {
      Object.entries(source.netGraph.nets).forEach(([key, net]) => {
        if (!isObject(net)) return;
        nets[key] = {
          ...net,
          id: String(net.id ?? key),
          name: String(net.name ?? key),
          isPower: net.isPower === true,
          pins: Array.isArray(net.pins) ? net.pins.filter(isObject) : [],
          pads: Array.isArray(net.pads) ? net.pads.filter(isObject) : [],
          netClass: typeof net.netClass === 'string' ? net.netClass : 'Default',
        } as any;
      });
    }

    const designRules = withDefaults(defaults.designRules, source.designRules);
    designRules.defaultNetClass = withDefaults(defaults.designRules.defaultNetClass, designRules.defaultNetClass);
    Object.entries(designRules.customNetClasses).forEach(([name, netClass]) => {
      designRules.customNetClasses[name] = withDefaults({ ...designRules.defaultNetClass, name, description: '' }, netClass);
    });

    const bounds = (b: unknown) => isObject(b) && ['minX', 'minY', 'maxX', 'maxY'].every((k) => isNumber(b[k]));
    const named = (i: Raw) => typeof i.id === 'string' && typeof i.name === 'string';
    const own: Raw = isObject(source.library) ? source.library : {};
    const library = {
      symbols: list(own.symbols, 'library symbols', (i) => named(i) && Array.isArray(i.pins) && i.pins.every(isPoint) && Array.isArray(i.shapes) && i.shapes.every(shape)),
      footprints: list(own.footprints, 'library footprints', (i) => named(i) && Array.isArray(i.pads) && i.pads.every(isPoint) && Array.isArray(i.shapes) && i.shapes.every(shape) && bounds(i.courtyard)),
    };

    const settings = withDefaults(defaults.settings, source.settings);
    // The former default, on which no pin of the library lies
    if (schema < 2.1 && settings.gridSpacingSchematic === 1) settings.gridSpacingSchematic = defaults.settings.gridSpacingSchematic;

    const project = {
      ...source,
      library: library.symbols.length + library.footprints.length > 0 ? library : undefined,
      metadata: { ...metadata, schemaVersion: this.CURRENT_SCHEMA_VERSION },
      schematic: { ...(isObject(source.schematic) ? source.schematic : {}), sheets, activeSheetId },
      pcb,
      netGraph: { nets },
      designRules,
      ercConfig: withDefaults(defaults.ercConfig, source.ercConfig),
      drcConfig: withDefaults(defaults.drcConfig, source.drcConfig),
      simConfig: withDefaults(defaults.simConfig, source.simConfig),
      mfgConfig: withDefaults(defaults.mfgConfig, source.mfgConfig),
      settings,
    } as ApexProject;
    return { project, warnings: Array.from(new Set(warnings)) };
  }

  private static readFootprint(
    raw: Raw,
    list: (value: unknown, label: string, valid: (item: Raw) => boolean) => any[],
    shape: (i: Raw) => boolean
  ): PCBFootprintInstance {
    const pads: PCBPad[] = list(raw.pads, 'pads', (p) => isPoint(p) && isNumber(p.width) && isNumber(p.height)).map((p, i) => {
      let layers: PCBLayerId[] = Array.isArray(p.layers) ? p.layers.filter((l: unknown) => typeof l === 'string') : [];
      // Older files listed only the copper of a drilled pad, which would leave it covered by solder mask
      if (p.type === 'through_hole' && !layers.some((l) => l.endsWith('.Mask'))) layers = [...layers, 'F.Mask', 'B.Mask'];
      return { ...p, id: String(p.id ?? `pad_${i + 1}`), number: String(p.number ?? ''), name: String(p.name ?? p.number ?? ''), layers } as PCBPad;
    });
    const c = raw.courtyard;
    const courtyard =
      isObject(c) && isNumber(c.minX) && isNumber(c.minY) && isNumber(c.maxX) && isNumber(c.maxY)
        ? c
        : {
            minX: Math.min(-0.5, ...pads.map((p) => p.x - Math.max(p.width, p.height) / 2)) - 0.25,
            minY: Math.min(-0.5, ...pads.map((p) => p.y - Math.max(p.width, p.height) / 2)) - 0.25,
            maxX: Math.max(0.5, ...pads.map((p) => p.x + Math.max(p.width, p.height) / 2)) + 0.25,
            maxY: Math.max(0.5, ...pads.map((p) => p.y + Math.max(p.width, p.height) / 2)) + 0.25,
          };
    return repairFlippedFootprint({
      ...raw,
      reference: String(raw.reference ?? ''),
      value: String(raw.value ?? ''),
      footprintDefId: String(raw.footprintDefId ?? ''),
      layer: raw.layer === 'B.Cu' ? 'B.Cu' : 'F.Cu',
      rotation: isNumber(raw.rotation) ? raw.rotation : 0,
      pads,
      shapes: list(raw.shapes, 'footprint graphics', shape),
      courtyard,
    } as PCBFootprintInstance);
  }

  /** A symmetric stackup of about 1.6 mm (0.2 mm for flex) with this many copper layers */
  public static createDefaultStackup(layerCount: 1 | 2 | 4 | 6 | 8 = 2, isFlex = false): StackupLayer[] {
    const mask = isFlex ? '#f59e0b' : '#15803d';
    const copper = (name: string): StackupLayer => ({
      id: `layer_${name.toLowerCase().replace('.', '_')}`,
      name,
      type: 'copper',
      thicknessMm: 0.035,
      color: LayerManagerUtils.getLayerColor(name),
    });
    const core = (n: number, thicknessMm: number): StackupLayer => ({
      id: `core_${n}`,
      name: isFlex ? 'Polyimide Flex Core' : 'FR-4 Core',
      type: 'core',
      thicknessMm,
      dielectricConstant: isFlex ? 3.4 : 4.5,
      lossTangent: isFlex ? 0.005 : 0.02,
    });
    const prepreg = (n: number, thicknessMm: number): StackupLayer => ({
      id: `prepreg_${n}`,
      name: 'Prepreg',
      type: 'prepreg',
      thicknessMm,
      dielectricConstant: 4.2,
      lossTangent: 0.02,
    });
    const inner: Record<number, StackupLayer[]> = {
      1: [copper('F.Cu'), core(1, isFlex ? 0.1 : 1.5)],
      2: [copper('F.Cu'), core(1, isFlex ? 0.1 : 1.5), copper('B.Cu')],
      4: [copper('F.Cu'), prepreg(1, 0.2), copper('In1.Cu'), core(1, 1.065), copper('In2.Cu'), prepreg(2, 0.2), copper('B.Cu')],
      6: [
        copper('F.Cu'),
        prepreg(1, 0.2),
        copper('In1.Cu'),
        core(1, 0.4),
        copper('In2.Cu'),
        prepreg(2, 0.2),
        copper('In3.Cu'),
        core(2, 0.4),
        copper('In4.Cu'),
        prepreg(3, 0.2),
        copper('B.Cu'),
      ],
      8: [
        copper('F.Cu'),
        prepreg(1, 0.12),
        copper('In1.Cu'),
        core(1, 0.25),
        copper('In2.Cu'),
        prepreg(2, 0.12),
        copper('In3.Cu'),
        core(2, 0.3),
        copper('In4.Cu'),
        prepreg(3, 0.12),
        copper('In5.Cu'),
        core(3, 0.25),
        copper('In6.Cu'),
        prepreg(4, 0.12),
        copper('B.Cu'),
      ],
    };
    return [
      { id: 'top_silkscreen', name: 'F.Silkscreen', type: 'silkscreen', thicknessMm: 0.01, color: '#f8fafc' },
      { id: 'top_soldermask', name: 'F.Mask', type: 'soldermask', thicknessMm: 0.02, color: mask },
      ...inner[layerCount],
      { id: 'bot_soldermask', name: 'B.Mask', type: 'soldermask', thicknessMm: 0.02, color: mask },
      { id: 'bot_silkscreen', name: 'B.Silkscreen', type: 'silkscreen', thicknessMm: 0.01, color: '#f8fafc' },
    ];
  }
}
