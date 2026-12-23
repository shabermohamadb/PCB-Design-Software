import { createBlankProject } from '../../src/examples/demoProject';
import { ApexProject, PCBFootprintInstance, PCBPad, PCBTrackSegment, PCBVia, SchematicSymbolInstance } from '../../src/core/types';
import { BUILTIN_SYMBOLS } from '../../src/services/libraries/database';

export function pad(number: string, x: number, y: number, netName: string, extra: Partial<PCBPad> = {}): PCBPad {
  return { id: `p${number}`, number, name: number, type: 'smd', shape: 'rect', x, y, width: 1, height: 1, layers: ['F.Cu', 'F.Mask', 'F.Paste'], netName, ...extra };
}

export function footprint(reference: string, x: number, y: number, pads: PCBPad[], extra: Partial<PCBFootprintInstance> = {}): PCBFootprintInstance {
  return {
    id: `fp_${reference}`, footprintDefId: 'Test:Test', reference, value: '', layer: 'F.Cu', x, y, rotation: 0, pads, shapes: [],
    courtyard: { minX: -2, minY: -1, maxX: 2, maxY: 1 }, ...extra,
  };
}

let n = 0;
export function track(netName: string, x1: number, y1: number, x2: number, y2: number, extra: Partial<PCBTrackSegment> = {}): PCBTrackSegment {
  return { id: `t${++n}`, netId: netName, netName, layer: 'F.Cu', x1, y1, x2, y2, width: 0.25, ...extra };
}

export function via(netName: string, x: number, y: number, extra: Partial<PCBVia> = {}): PCBVia {
  return { id: `v${++n}`, netId: netName, netName, x, y, diameter: 0.8, drillDiameter: 0.4, startLayer: 'F.Cu', endLayer: 'B.Cu', type: 'through', ...extra };
}

export function board(patch: Partial<ApexProject['pcb']> = {}): ApexProject {
  const project = createBlankProject('Test');
  return { ...project, pcb: { ...project.pcb, ...patch } };
}

export function symbol(defId: string, reference: string, x: number, y: number, extra: Partial<SchematicSymbolInstance> = {}): SchematicSymbolInstance {
  const def = BUILTIN_SYMBOLS.find((s) => s.id === defId)!;
  return {
    id: `sym_${reference}_${++n}`, symbolDefId: defId, reference, value: def.name, footprint: def.defaultFootprint, x, y, rotation: 0, mirrorX: false,
    unit: 1, fields: {}, pins: def.pins.map((p) => ({ ...p })), ...extra,
  };
}

export const wire = (x1: number, y1: number, x2: number, y2: number) => ({ id: `w${++n}`, x1, y1, x2, y2 });
export const label = (text: string, x: number, y: number, type: 'local' | 'global' = 'local') => ({ id: `l${++n}`, text, x, y, type, orientation: 0 as const });
