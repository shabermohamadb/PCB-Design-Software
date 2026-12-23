/**
 * FLOZ ECA - Brings the board in line with the schematic
 *
 * Works on the solved netlist of all sheets and never changes its input. Placement of parts that
 * already exist is kept; new parts are returned separately so that the caller can place them.
 */

import {
  ApexProject,
  FootprintDefinition,
  NetGraph,
  PCBData,
  PCBFootprintInstance,
  PCBPad,
  SchematicPin,
  SchematicSymbolInstance,
} from '../types';
import { NetConnectivitySolver, netIdFor } from '../schematic/connectivity';
import { resolveFootprintAlias } from '@services/kicad/kicadLibraryManager';
import { flipFootprint, normalizeNet } from './boardItems';
import { FootprintSynthesizer } from './footprintSynthesizer';
import { padNets } from './pinMapping';

export interface BoardChange {
  type: 'ADD_FOOTPRINT' | 'REMOVE_FOOTPRINT' | 'CHANGE_FOOTPRINT' | 'CHANGE_VALUE' | 'UPDATE_NETS';
  reference: string;
  details: string;
  symbolId?: string;
  footprintId?: string;
}

export interface BoardSyncResult {
  project: ApexProject;
  changes: BoardChange[];
  /** Pins without a pad, parts without an assigned footprint */
  warnings: string[];
  /** Ids of footprints that were added and still need a position */
  addedIds: string[];
}

/** One physical part: all units of a symbol that share a reference */
interface Part {
  reference: string;
  value: string;
  symbol: SchematicSymbolInstance;
  pins: SchematicPin[];
}

/** True for symbols that stand for a real part, as opposed to power symbols and simulation sources */
export function isBoardPart(symbol: Pick<SchematicSymbolInstance, 'reference' | 'symbolDefId'>): boolean {
  return !!symbol.reference && !symbol.reference.startsWith('#') && !symbol.symbolDefId.startsWith('sim_');
}

export function schematicParts(project: ApexProject): Part[] {
  const parts = new Map<string, Part>();
  project.schematic.sheets.forEach((sheet) =>
    sheet.symbols.forEach((symbol) => {
      if (!isBoardPart(symbol)) return;
      const part = parts.get(symbol.reference);
      if (!part) {
        parts.set(symbol.reference, { reference: symbol.reference, value: symbol.value, symbol, pins: [...symbol.pins] });
        return;
      }
      if (!part.symbol.footprint && symbol.footprint) part.symbol = symbol;
      const known = new Set(part.pins.map((p) => p.number));
      part.pins.push(...symbol.pins.filter((p) => !known.has(p.number)));
    })
  );
  return [...parts.values()];
}

const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/** Pads, graphics and model of a library footprint in the place of a board footprint */
function withDefinition(fp: PCBFootprintInstance, def: FootprintDefinition): PCBFootprintInstance {
  const front: PCBFootprintInstance = {
    ...fp,
    footprintDefId: def.id,
    pads: clone(def.pads),
    shapes: clone(def.shapes),
    courtyard: { ...def.courtyard },
    model3D: def.model3D ? { ...def.model3D } : undefined,
  };
  if (fp.layer !== 'B.Cu') return front;
  return { ...flipFootprint({ ...front, layer: 'F.Cu' }), rotation: fp.rotation };
}

function sameGeometry(fp: PCBFootprintInstance, def: FootprintDefinition): boolean {
  const reference = fp.layer === 'B.Cu' ? withDefinition(fp, def) : def;
  if (fp.pads.length !== reference.pads.length) return false;
  const close = (a = 0, b = 0) => Math.abs(a - b) < 0.01;
  return reference.pads.every((pad: PCBPad, i: number) => {
    const own = fp.pads[i];
    return own.number === pad.number && close(own.x, pad.x) && close(own.y, pad.y) && close(own.width, pad.width) && close(own.height, pad.height);
  });
}

export function syncBoard(project: ApexProject): BoardSyncResult {
  const changes: BoardChange[] = [];
  const warnings: string[] = [];
  const addedIds: string[] = [];
  const parts = schematicParts(project);
  const partByRef = new Map(parts.map((p) => [p.reference, p]));
  const existingByRef = new Map<string, PCBFootprintInstance>();
  project.pcb.footprints.forEach((fp) => {
    if (!fp.boardOnly && !existingByRef.has(fp.reference)) existingByRef.set(fp.reference, fp);
  });

  const solved = NetConnectivitySolver.solveProject(project.schematic);
  const netOfPin = new Map<string, string>();
  Object.values(solved.netGraph.nets).forEach((net) => net.pins.forEach((p) => netOfPin.set(`${p.symbolRef}:${p.pinNumber}`, net.name)));

  const usedIds = new Set(project.pcb.footprints.map((fp) => fp.id));
  const newId = (reference: string) => {
    const base = `fp_${reference.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}_${n}`;
    usedIds.add(id);
    return id;
  };

  // ----- Parts -----
  const footprints: PCBFootprintInstance[] = [];
  project.pcb.footprints.forEach((fp) => {
    const part = partByRef.get(fp.reference);
    if (part && existingByRef.get(fp.reference) === fp) return;
    if (fp.boardOnly) {
      footprints.push(fp);
      return;
    }
    changes.push({
      type: 'REMOVE_FOOTPRINT',
      reference: fp.reference,
      details: part ? `Remove duplicate footprint ${fp.reference}` : `Remove ${fp.reference}, which is no longer in the schematic`,
      footprintId: fp.id,
    });
  });

  parts.forEach((part) => {
    const def = FootprintSynthesizer.resolveOrSynthesizeFootprint({ ...part.symbol, pins: part.pins });
    if (!part.symbol.footprint) warnings.push(`${part.reference} has no footprint assigned; ${def.name} is used.`);
    else if (resolveFootprintAlias(part.symbol.footprint).toLowerCase() !== def.id.toLowerCase() && !def.id.toLowerCase().endsWith(`:${part.symbol.footprint.toLowerCase()}`)) {
      warnings.push(`Footprint '${part.symbol.footprint}' of ${part.reference} is not in the library; ${def.name} is used instead.`);
    }
    const missing = FootprintSynthesizer.unmatchedPins(part.pins, def);
    if (missing.length > 0) {
      warnings.push(`${part.reference}: ${def.name} has no pad for pin ${missing.map((p) => (p.name && p.name !== p.number ? `${p.number} (${p.name})` : p.number)).join(', ')}.`);
    }

    const current = existingByRef.get(part.reference);
    let fp: PCBFootprintInstance;
    if (!current) {
      fp = withDefinition(
        { id: newId(part.reference), footprintDefId: def.id, reference: part.reference, value: part.value, layer: 'F.Cu', x: 0, y: 0, rotation: 0, pads: [], shapes: [], courtyard: def.courtyard },
        def
      );
      addedIds.push(fp.id);
      changes.push({ type: 'ADD_FOOTPRINT', reference: part.reference, details: `Add ${part.reference} (${part.value}) with footprint ${def.name}`, symbolId: part.symbol.id, footprintId: fp.id });
    } else {
      fp = { ...current, value: part.value };
      if (!sameGeometry(current, def)) {
        const renamed = resolveFootprintAlias(current.footprintDefId).toLowerCase() !== def.id.toLowerCase();
        fp = withDefinition(fp, def);
        changes.push({
          type: 'CHANGE_FOOTPRINT',
          reference: part.reference,
          details: renamed ? `Change footprint of ${part.reference} from ${current.footprintDefId} to ${def.id}` : `Update pads of ${part.reference} to the library version of ${def.name}`,
          symbolId: part.symbol.id,
          footprintId: fp.id,
        });
      }
      if (current.value !== part.value) {
        changes.push({ type: 'CHANGE_VALUE', reference: part.reference, details: `Change value of ${part.reference} from '${current.value}' to '${part.value}'`, symbolId: part.symbol.id, footprintId: fp.id });
      }
    }

    const nets = padNets(part.pins.map((p) => ({ ...p, netName: netOfPin.get(`${part.reference}:${p.number}`) || '' })), def.id, def.pads);
    fp.pads = fp.pads.map((pad) => {
      const { netId: _id, netName: _name, ...rest } = pad;
      const netName = nets.get(pad.number);
      return netName ? { ...rest, netName, netId: solved.netGraph.nets[netName]?.id || netIdFor(netName) } : rest;
    });
    footprints.push(fp);
  });

  // ----- Nets: copper follows a net that was renamed as a whole -----
  const renamed = new Map<string, Set<string>>();
  footprints.forEach((fp) => {
    const before = existingByRef.get(fp.reference);
    if (!before) return;
    const oldNet = new Map(before.pads.map((p) => [p.number, normalizeNet(p.netName)]));
    let padsChanged = 0;
    new Map(fp.pads.map((p) => [p.number, normalizeNet(p.netName)])).forEach((now, number) => {
      const was = oldNet.get(number);
      if (was === undefined || was === now) return;
      padsChanged++;
      if (was) renamed.set(was, (renamed.get(was) || new Set()).add(now));
    });
    if (padsChanged > 0) {
      changes.push({ type: 'UPDATE_NETS', reference: fp.reference, details: `Update the net of ${padsChanged} pad${padsChanged === 1 ? '' : 's'} on ${fp.reference}`, footprintId: fp.id });
    }
  });
  const rename = new Map<string, string>();
  renamed.forEach((targets, old) => {
    const target = [...targets][0];
    if (targets.size === 1 && target && !solved.netGraph.nets[old]) rename.set(old, target);
  });
  const renameNet = <T extends { netName: string; netId: string }>(item: T): T => {
    const target = rename.get(normalizeNet(item.netName));
    return target ? { ...item, netName: target, netId: solved.netGraph.nets[target]?.id || netIdFor(target) } : item;
  };

  const oldNets = project.netGraph?.nets || {};
  const oldNameOf = new Map([...rename].map(([from, to]) => [to, from]));
  const netGraph: NetGraph = { nets: {} };
  Object.entries(solved.netGraph.nets).forEach(([name, net]) => {
    const previous = oldNets[name] || oldNets[oldNameOf.get(name) || ''];
    netGraph.nets[name] = {
      ...net,
      netClass: previous?.netClass || net.netClass,
      pads: footprints.flatMap((fp) => fp.pads.filter((p) => p.netName === name).map((p) => ({ footprintId: fp.id, footprintRef: fp.reference, padNumber: p.number }))),
    };
  });

  const pcb: PCBData = {
    ...project.pcb,
    footprints,
    tracks: project.pcb.tracks.map(renameNet),
    vias: project.pcb.vias.map(renameNet),
    zones: project.pcb.zones.map(renameNet),
  };
  return { project: { ...project, pcb, netGraph }, changes, warnings, addedIds };
}
