/**
 * FLOZ ECA - Changes to a part that concern the schematic and the board at once
 *
 * The board finds its parts by reference. Renaming a symbol alone would make the next update of the
 * board drop the placed part and add a new one, so both sides are always changed together.
 */

import { ApexProject, SchematicSymbolInstance } from '../types';

function mapSymbols(project: ApexProject, reference: string, change: (s: SchematicSymbolInstance) => SchematicSymbolInstance): ApexProject {
  if (!project.schematic.sheets.some((s) => s.symbols.some((sym) => sym.reference === reference))) return project;
  return {
    ...project,
    schematic: {
      ...project.schematic,
      sheets: project.schematic.sheets.map((s) =>
        s.symbols.some((sym) => sym.reference === reference) ? { ...s, symbols: s.symbols.map((sym) => (sym.reference === reference ? change(sym) : sym)) } : s
      ),
    },
  };
}

/** Why a part cannot get this reference, or null when it can */
export function referenceProblem(project: ApexProject, from: string, to: string): string | null {
  if (!to.trim()) return 'A part needs a reference.';
  if (/\s/.test(to)) return 'A reference has no spaces.';
  if (to === from) return null;
  const used = project.schematic.sheets.some((s) => s.symbols.some((sym) => sym.reference === to)) || project.pcb.footprints.some((fp) => fp.reference === to);
  return used ? `${to} is already in use.` : null;
}

/** Renames a part with all its units, and its footprint on the board */
export function renamePart(project: ApexProject, from: string, to: string): ApexProject {
  if (from === to || referenceProblem(project, from, to)) return project;
  const next = mapSymbols(project, from, (s) => ({ ...s, reference: to }));
  if (!next.pcb.footprints.some((fp) => fp.reference === from)) return next;
  return { ...next, pcb: { ...next.pcb, footprints: next.pcb.footprints.map((fp) => (fp.reference === from ? { ...fp, reference: to } : fp)) } };
}

export function setPartValue(project: ApexProject, reference: string, value: string): ApexProject {
  const next = mapSymbols(project, reference, (s) => ({ ...s, value }));
  if (!next.pcb.footprints.some((fp) => fp.reference === reference && fp.value !== value)) return next;
  return { ...next, pcb: { ...next.pcb, footprints: next.pcb.footprints.map((fp) => (fp.reference === reference ? { ...fp, value } : fp)) } };
}

/** The value of a field such as the manufacturer's part number, on every unit of the part */
export function setPartField(project: ApexProject, reference: string, name: string, value: string): ApexProject {
  return mapSymbols(project, reference, (s) => {
    const fields = { ...s.fields };
    if (value.trim()) fields[name] = value;
    else delete fields[name];
    return { ...s, fields };
  });
}
