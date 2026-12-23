/**
 * FLOZ ECA - Import of KiCad libraries
 * Reads the chosen files, shows what is in them and which names are taken, and adds the chosen
 * parts to the imported libraries.
 */

import { SymbolDefinition, FootprintDefinition } from '@core/types';
import { KiCadSymbolParser, KiCadFootprintParser } from '../kicad/kicadParser';
import { libraryRegistry } from './libraryRegistry';

export type ImportItemType = 'symbol' | 'footprint' | 'model3d' | 'unsupported';
export type ImportItemStatus = 'valid' | 'warning' | 'error';
/** What happens to a part whose name is taken. 'keep_both' gives the new one another name. */
export type ConflictResolutionAction = 'skip' | 'replace' | 'keep_both';

export interface ImportItem {
  id: string;
  name: string;
  type: ImportItemType;
  sourceFilename: string;
  sourceLibraryName: string;
  status: ImportItemStatus;
  isDuplicate: boolean;
  /** The part that has the name already */
  existingId?: string;
  duplicateLocation?: string;
  conflictAction?: ConflictResolutionAction;
  message?: string;
  parsedSymbol?: SymbolDefinition;
  parsedFootprint?: FootprintDefinition;
  selected: boolean;
}

export interface ImportAnalysisSummary {
  items: ImportItem[];
  symbolCount: number;
  footprintCount: number;
  modelCount: number;
  unsupportedCount: number;
  duplicateCount: number;
  errorCount: number;
  warningCount: number;
  totalCount: number;
}

export interface ImportResult {
  importedCount: number;
  skippedCount: number;
  libNames: string[];
  /** Why the parts are gone after closing the program, if they could not be stored */
  storageError?: string;
}

const LOOSE_FOOTPRINTS = 'Imported_Footprints';
const cleanName = (name: string) => name.replace(/[^a-zA-Z0-9_.-]/g, '_');

/** A .kicad_mod file holds one footprint; its library is the .pretty folder it is in */
function libraryNameOf(file: File): string {
  const base = file.name.replace(/\.[^.]+$/, '');
  if (!/\.kicad_mod$/i.test(file.name)) return cleanName(base);
  const folder = /([^/\\]+)\.pretty[/\\][^/\\]+$/i.exec(file.webkitRelativePath || '')?.[1];
  return folder ? cleanName(folder) : LOOSE_FOOTPRINTS;
}

export class LibraryImportAnalyzer {
  public static async analyzeFiles(files: File[]): Promise<ImportAnalysisSummary> {
    const items: ImportItem[] = [];
    let nextId = 1;
    const symbols = new Map(libraryRegistry.getAllSymbols().map((s) => [s.name, s]));

    for (const file of files) {
      const lower = file.name.toLowerCase();
      const libName = libraryNameOf(file);
      const add = (item: Pick<ImportItem, 'name' | 'type' | 'status'> & Partial<ImportItem>) =>
        items.push({
          id: `item_${nextId++}`,
          sourceFilename: file.name,
          sourceLibraryName: libName,
          isDuplicate: false,
          selected: item.status !== 'error',
          ...item,
        });
      const found = (part: SymbolDefinition | FootprintDefinition, warnings: string[], taken?: SymbolDefinition | FootprintDefinition): Omit<ImportItem, 'id' | 'type' | 'sourceFilename' | 'sourceLibraryName' | 'selected'> => ({
        name: part.name,
        status: warnings.length > 0 ? 'warning' : 'valid',
        isDuplicate: Boolean(taken),
        existingId: taken?.id,
        duplicateLocation: taken?.library,
        conflictAction: taken ? 'keep_both' : undefined,
        message: warnings.join('; ') || undefined,
      });

      if (lower.endsWith('.kicad_sym') || lower.endsWith('.kicad_mod')) {
        const type = lower.endsWith('.kicad_sym') ? 'symbol' : 'footprint';
        try {
          const text = await file.text();
          const result = type === 'symbol' ? KiCadSymbolParser.parse(text, libName) : KiCadFootprintParser.parse(text, libName);
          const parts = 'symbols' in result ? result.symbols : result.footprints;
          if (parts.length === 0) {
            add({ name: file.name, type, status: 'error', message: result.errors.join('; ') || `There is no ${type} in this file.` });
          }
          if ('symbols' in result) result.symbols.forEach((s) => add({ ...found(s, result.warnings, symbols.get(s.name)), type, parsedSymbol: s }));
          else result.footprints.forEach((f) => add({ ...found(f, result.warnings, libraryRegistry.getFootprintById(f.name)), type, parsedFootprint: f }));
        } catch (err) {
          add({ name: file.name, type, status: 'error', message: `The file could not be read: ${err instanceof Error ? err.message : String(err)}` });
        }
      } else if (/\.(step|stp|wrl|glb|gltf)$/.test(lower)) {
        add({ name: file.name, type: 'model3d', status: 'error', message: '3D models cannot be imported. Parts use the KiCad models that ship with the program.' });
      } else {
        add({
          name: file.name,
          type: 'unsupported',
          status: 'error',
          message: `Unsupported file format '${file.name.split('.').pop()}'. Symbols come from .kicad_sym files and footprints from .kicad_mod files.`,
        });
      }
    }

    const count = (test: (i: ImportItem) => boolean) => items.filter(test).length;
    return {
      items,
      symbolCount: count((i) => i.type === 'symbol'),
      footprintCount: count((i) => i.type === 'footprint'),
      modelCount: count((i) => i.type === 'model3d'),
      unsupportedCount: count((i) => i.type === 'unsupported'),
      duplicateCount: count((i) => i.isDuplicate),
      errorCount: count((i) => i.status === 'error'),
      warningCount: count((i) => i.status === 'warning'),
      totalCount: items.length,
    };
  }

  /** Adds the selected parts to their libraries and stores those on this device */
  public static async importItems(items: ImportItem[]): Promise<ImportResult> {
    const libraries = new Map<string, { name: string; file: string; symbols: SymbolDefinition[]; footprints: FootprintDefinition[] }>();
    // Names given out during this import
    const symbolNames = new Set(libraryRegistry.getAllSymbols().map((s) => s.name));
    const footprintNames = new Set<string>();
    let importedCount = 0;
    let skippedCount = 0;

    for (const item of items) {
      const part = item.parsedSymbol ?? item.parsedFootprint;
      if (!item.selected || item.status === 'error' || !part) continue;
      if (item.isDuplicate && item.conflictAction === 'skip') {
        skippedCount++;
        continue;
      }
      const names = item.parsedSymbol ? symbolNames : footprintNames;
      const isTaken = (n: string) => names.has(n) || (!item.parsedSymbol && libraryRegistry.getFootprintById(n) !== undefined);
      let { id, name } = part;
      if (item.isDuplicate && item.conflictAction === 'replace' && item.existingId) id = item.existingId;
      else if (isTaken(name)) {
        const base = `${name}_imported`;
        name = base;
        for (let n = 2; isTaken(name); n++) name = `${base}_${n}`;
        id = `${part.library}:${name}`;
      }
      names.add(name);

      const libId = `imported_${item.sourceLibraryName.toLowerCase()}`;
      const lib = libraries.get(libId) ?? { name: item.sourceLibraryName, file: item.sourceFilename, symbols: [], footprints: [] };
      libraries.set(libId, lib);
      if (item.parsedSymbol) lib.symbols.push({ ...item.parsedSymbol, id, name });
      else lib.footprints.push({ ...item.parsedFootprint!, id, name });
      importedCount++;
    }

    libraries.forEach((lib, id) => {
      if (!libraryRegistry.getLibrary(id)) {
        libraryRegistry.addLibrary({
          id,
          name: lib.name,
          category: 'Imported',
          description: `Imported from ${lib.file}`,
          importDate: new Date().toISOString(),
          sourceFilename: lib.file,
          symbols: [],
          footprints: [],
        });
      }
      libraryRegistry.addToLibrary(id, lib.symbols, lib.footprints);
    });

    let storageError: string | undefined;
    try {
      for (const id of libraries.keys()) await libraryRegistry.persist(id);
    } catch (err) {
      storageError = err instanceof Error ? err.message : String(err);
    }
    return { importedCount, skippedCount, libNames: [...libraries.values()].map((l) => l.name), storageError };
  }
}

/** One line for the user about a finished import */
export function describeImport(result: ImportResult): string {
  const skipped = result.skippedCount > 0 ? `, ${result.skippedCount} skipped` : '';
  const stored = result.storageError ? ` They could not be stored and are gone after closing the program: ${result.storageError}` : '';
  return `Imported ${result.importedCount} part${result.importedCount === 1 ? '' : 's'}${skipped}.${stored}`;
}
