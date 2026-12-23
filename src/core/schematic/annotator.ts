/**
 * FLOZ ECA - Schematic annotation
 * Numbers reference designators (R1, R2, C1, U1 ...) uniquely across every sheet of a project.
 */

import { SchematicData, SchematicSheet, SchematicSymbolInstance } from '@core/types';

export interface AnnotationOptions {
  /** Renumber every part instead of only those without a number */
  resetExisting: boolean;
  sortOrder: 'left_to_right' | 'top_to_bottom';
}

const DEFAULTS: AnnotationOptions = { resetExisting: false, sortOrder: 'left_to_right' };

/** Splits 'R12' or 'R?' into prefix and number. A reference without a number has number null. */
export function splitReference(reference: string): { prefix: string; number: number | null } {
  const m = /^(.*?)(\d+)?\??$/.exec(reference.trim());
  return { prefix: m?.[1]?.replace(/\?+$/, '') || 'U', number: m?.[2] ? parseInt(m[2], 10) : null };
}

export class SchematicAnnotator {
  public static annotateProject(schematic: SchematicData, options: AnnotationOptions = DEFAULTS): SchematicData {
    const used = new Set<string>();
    const counters = new Map<string, number>();
    const next = (prefix: string): string => {
      let n = counters.get(prefix) || 0;
      do n++;
      while (used.has(`${prefix}${n}`));
      counters.set(prefix, n);
      used.add(`${prefix}${n}`);
      return `${prefix}${n}`;
    };

    if (!options.resetExisting) {
      schematic.sheets.forEach((sheet) =>
        sheet.symbols.forEach((s) => {
          if (splitReference(s.reference).number !== null) used.add(s.reference);
        })
      );
      used.forEach((ref) => {
        const { prefix, number } = splitReference(ref);
        counters.set(prefix, Math.max(counters.get(prefix) || 0, number || 0));
      });
    }

    // Units of one device share a number and must keep doing so
    const renamed = new Map<string, string>();
    const assigned = new Map<SchematicSymbolInstance, string>();
    const byPosition = (a: SchematicSymbolInstance, b: SchematicSymbolInstance) =>
      options.sortOrder === 'left_to_right' ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x;
    schematic.sheets.forEach((sheet) =>
      [...sheet.symbols].sort(byPosition).forEach((sym) => {
        if (sym.reference.startsWith('#')) return;
        const { prefix, number } = splitReference(sym.reference);
        if (number !== null && !options.resetExisting) return;
        if (number === null) {
          assigned.set(sym, next(prefix));
          return;
        }
        if (!renamed.has(sym.reference)) renamed.set(sym.reference, next(prefix));
        assigned.set(sym, renamed.get(sym.reference)!);
      })
    );

    return {
      ...schematic,
      sheets: schematic.sheets.map((sheet) => ({
        ...sheet,
        symbols: sheet.symbols.map((s) => (assigned.has(s) ? { ...s, reference: assigned.get(s)! } : s)),
      })),
    };
  }

  /** Annotates one sheet on its own */
  public static annotate(sheet: SchematicSheet, options: AnnotationOptions = DEFAULTS): SchematicSheet {
    return this.annotateProject({ sheets: [sheet], activeSheetId: sheet.id }, options).sheets[0];
  }

  public static resetAnnotation(sheet: SchematicSheet): SchematicSheet {
    return {
      ...sheet,
      symbols: sheet.symbols.map((s) => {
        if (s.reference.startsWith('#')) return s;
        const { prefix, number } = splitReference(s.reference);
        return number === null ? s : { ...s, reference: `${prefix}?` };
      }),
    };
  }
}
