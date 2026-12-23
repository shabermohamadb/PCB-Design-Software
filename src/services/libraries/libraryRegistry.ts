/**
 * FLOZ ECA - Unified Component Library Registry
 * Manages system, project-specific, imported, and custom component libraries with persistent storage.
 */

import { ApexProject, SymbolDefinition, FootprintDefinition } from '@core/types';
import { BUILTIN_SYMBOLS } from './database';
import { BUILTIN_FOOTPRINTS } from './footprintLibrary';
import { kicadLibraryManager } from '../kicad/kicadLibraryManager';
import { KICAD_FOOTPRINT_INDEX, OFFICIAL_KICAD_LIBRARIES } from '../kicad/kicadFootprintIndex';
import { libraryStore } from './libraryStore';

export type LibraryCategory = 'System' | 'Project' | 'Imported' | 'Custom';

export interface LibraryPackage {
  id: string;
  name: string;
  category: LibraryCategory;
  description: string;
  sourceFilename?: string;
  importDate: string;
  symbols: SymbolDefinition[];
  footprints: FootprintDefinition[];
  version?: string;
}

class ComponentLibraryRegistry {
  private libraries: Map<string, LibraryPackage> = new Map();
  private listeners: Set<() => void> = new Set();
  private notifyTimeout: any = null;

  // Memoized cache for lightning-fast queries
  private _cachedSymbols: SymbolDefinition[] | null = null;
  private _cachedFootprints: FootprintDefinition[] | null = null;

  /** Parts of removed libraries: a project that is open may still use them */
  private retired: { symbols: SymbolDefinition[]; footprints: FootprintDefinition[] } = { symbols: [], footprints: [] };

  constructor() {
    this.initSystemLibraries();
  }

  private initSystemLibraries(): void {
    // 1. Group built-in authoritative symbols by library name
    const symsByLib: Map<string, SymbolDefinition[]> = new Map();
    BUILTIN_SYMBOLS.forEach((sym) => {
      const lib = sym.library || 'Device';
      if (!symsByLib.has(lib)) symsByLib.set(lib, []);
      symsByLib.get(lib)!.push(sym);
    });

    symsByLib.forEach((syms, libName) => {
      const libId = `system_sym_${libName.toLowerCase()}`;
      this.libraries.set(libId, {
        id: libId,
        name: libName,
        category: 'System',
        description: `FLOZ ECA Standard System Symbol Library (${libName})`,
        importDate: 'System Built-in',
        symbols: syms,
        footprints: [],
      });
    });

    // 2. The packed KiCad footprint libraries, read when they are first looked at
    const names = new Map(OFFICIAL_KICAD_LIBRARIES.map((l) => [l.name, l.description]));
    const byLibrary = new Map<string, string[]>();
    KICAD_FOOTPRINT_INDEX.forEach((e) => byLibrary.set(e.library, [...(byLibrary.get(e.library) ?? []), e.id]));
    byLibrary.forEach((ids, libName) => {
      let loaded: FootprintDefinition[] | null = null;
      const libId = `kicad_fp_${libName.toLowerCase()}`;
      this.libraries.set(libId, {
        id: libId,
        name: libName,
        category: 'System',
        description: names.get(libName) ?? `KiCad footprint library ${libName}`,
        importDate: 'Packed with the application',
        symbols: [],
        get footprints() {
          return (loaded ??= ids.flatMap((id) => kicadLibraryManager.getFootprint(id) ?? []));
        },
      });
    });
  }

  /** Reads the imported libraries. Large ones do not fit into local storage, so they are in the database. */
  public async load(): Promise<void> {
    const stored = await libraryStore.load();
    stored.forEach((lib) => this.libraries.set(lib.id, lib));
    this.changed();
  }

  /** Writes an imported library to this device, or deletes it there once it is removed. Throws when that fails. */
  public async persist(id: string): Promise<void> {
    const lib = this.libraries.get(id);
    await (lib ? libraryStore.save(lib) : libraryStore.remove(id));
  }

  private changed(): void {
    this._cachedSymbols = null;
    this._cachedFootprints = null;
    kicadLibraryManager.setUserFootprints([...this.retired.footprints, ...this.ownLibraries().flatMap((l) => l.footprints)]);
    this.notifyListeners();
  }

  /** Libraries that do not ship with the application; the later ones win */
  private ownLibraries(): LibraryPackage[] {
    return this.getLibraries()
      .filter((l) => l.category !== 'System')
      .sort((a, b) => Number(b.category === 'Project') - Number(a.category === 'Project'));
  }

  // ----- Parts that travel with a project -----

  /** Makes the parts known that came with the project which is now open */
  public useProjectLibrary(project: ApexProject): void {
    const id = 'project_library';
    const before = this.libraries.delete(id);
    const { symbols = [], footprints = [] } = project.library ?? {};
    if (symbols.length + footprints.length > 0) {
      this.libraries.set(id, {
        id,
        name: 'This project',
        category: 'Project',
        description: 'Imported parts that are saved with the open project',
        importDate: project.metadata.updatedAt,
        symbols,
        footprints,
      });
    } else if (!before) return;
    this.changed();
  }

  /** The project with every part it uses that does not ship with the application */
  public withProjectLibrary(project: ApexProject): ApexProject {
    const symbols = new Map<string, SymbolDefinition>();
    const footprints = new Map<string, FootprintDefinition>();
    const own = new Set([...this.ownLibraries().flatMap((l) => l.footprints), ...this.retired.footprints]);
    const addFootprint = (id?: string) => {
      const fp = id ? kicadLibraryManager.getFootprint(id) : undefined;
      if (fp && own.has(fp)) footprints.set(fp.id, fp);
    };
    project.schematic.sheets.forEach((sheet) =>
      sheet.symbols.forEach((s) => {
        const def = this.getSymbolById(s.symbolDefId);
        if (def && !this.isSystemSymbol(def)) symbols.set(def.id, def);
        addFootprint(s.footprint);
      })
    );
    project.pcb.footprints.forEach((f) => addFootprint(f.footprintDefId));
    const library = symbols.size + footprints.size > 0 ? { symbols: [...symbols.values()], footprints: [...footprints.values()] } : undefined;
    if (!library && !project.library) return project;
    const { library: _old, ...rest } = project;
    return library ? { ...rest, library } : rest;
  }

  private isSystemSymbol(def: SymbolDefinition): boolean {
    return BUILTIN_SYMBOLS.includes(def);
  }

  public subscribe(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  private notifyListeners(): void {
    if (this.notifyTimeout) clearTimeout(this.notifyTimeout);
    this.notifyTimeout = setTimeout(() => {
      this.listeners.forEach((cb) => {
        try {
          cb();
        } catch (err) {
          console.error('Error in library registry listener:', err);
        }
      });
    }, 16);
  }

  // Queries
  public getLibraries(): LibraryPackage[] {
    return Array.from(this.libraries.values());
  }

  public getLibrary(id: string): LibraryPackage | undefined {
    return this.libraries.get(id);
  }

  /** All symbols. An imported one hides a packed one that it replaces. */
  public getAllSymbols(): SymbolDefinition[] {
    return (this._cachedSymbols ??= this.withOwnParts(BUILTIN_SYMBOLS, (l) => l.symbols));
  }

  /** The usual footprints and the imported ones. `searchFootprints` also finds the rest of the packed ones. */
  public getAllFootprints(): FootprintDefinition[] {
    return (this._cachedFootprints ??= this.withOwnParts(BUILTIN_FOOTPRINTS, (l) => l.footprints));
  }

  private withOwnParts<T extends { id: string }>(packed: T[], of: (lib: LibraryPackage) => T[]): T[] {
    const byId = new Map(packed.map((item) => [item.id, item]));
    this.ownLibraries().forEach((lib) => of(lib).forEach((item) => byId.set(item.id, item)));
    return [...byId.values()];
  }

  public getSymbolById(id: string): SymbolDefinition | undefined {
    const all = this.getAllSymbols();
    return all.find((s) => s.id === id) ?? all.find((s) => s.name === id) ?? this.retired.symbols.find((s) => s.id === id);
  }

  public getFootprintById(id: string): FootprintDefinition | undefined {
    return kicadLibraryManager.getFootprint(id);
  }

  public getAllLibraries(): LibraryPackage[] {
    return this.getLibraries();
  }

  public unregisterLibrary(id: string): boolean {
    return this.removeLibrary(id);
  }

  public searchSymbols(query: string = '', category: string = 'All'): SymbolDefinition[] {
    const q = query.toLowerCase().trim();
    return this.getAllSymbols().filter((sym) => {
      const matchCat = category === 'All' || sym.category === category || sym.library === category;
      if (!matchCat) return false;
      if (!q) return true;
      return (
        sym.name.toLowerCase().includes(q) ||
        sym.description.toLowerCase().includes(q) ||
        sym.defaultPrefix.toLowerCase().includes(q) ||
        sym.keywords?.some((k) => k.toLowerCase().includes(q))
      );
    });
  }

  public searchFootprints(query: string = '', category: string = 'All'): FootprintDefinition[] {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const packed = new Set(kicadLibraryManager.searchFootprints(query, category).map((e) => e.id));
    const first = this.getAllFootprints().filter((fp) => {
      if (packed.delete(fp.id)) return true;
      if (category !== 'All' && fp.category !== category && fp.library !== category) return false;
      const text = `${fp.id} ${fp.description} ${(fp.keywords ?? []).join(' ')}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    return [...first, ...[...packed].flatMap((id) => kicadLibraryManager.getFootprint(id) ?? [])];
  }

  // Modifications
  public addLibrary(lib: LibraryPackage): void {
    this.libraries.set(lib.id, lib);
    this.changed();
  }

  public removeLibrary(id: string): boolean {
    const lib = this.libraries.get(id);
    if (!lib || lib.category === 'System' || lib.category === 'Project') return false;
    this.libraries.delete(id);
    this.retired = { symbols: [...lib.symbols, ...this.retired.symbols], footprints: [...lib.footprints, ...this.retired.footprints] };
    this.changed();
    return true;
  }

  public renameLibrary(id: string, newName: string): boolean {
    const lib = this.libraries.get(id);
    if (!lib || lib.category === 'System') return false;
    lib.name = newName;
    this.changed();
    return true;
  }

  /** Adds parts to an imported library; one with the same id takes the place of the old one */
  public addToLibrary(libraryId: string, symbols: SymbolDefinition[], footprints: FootprintDefinition[]): void {
    const lib = this.libraries.get(libraryId);
    if (!lib || lib.category === 'System') throw new Error(`There is no library '${libraryId}' that can be changed.`);
    const merge = <T extends { id: string }>(old: T[], added: T[]) => [...new Map([...old, ...added].map((item) => [item.id, item])).values()];
    this.libraries.set(libraryId, { ...lib, symbols: merge(lib.symbols, symbols), footprints: merge(lib.footprints, footprints) });
    this.changed();
  }
}

export type ApexLibrary = LibraryPackage;
export type ApexSymbolDef = SymbolDefinition;
export type ApexFootprintDef = FootprintDefinition;

export const libraryRegistry = new ComponentLibraryRegistry();
