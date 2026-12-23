/**
 * FLOZ ECA - Official KiCad Footprint Library Manager
 * High-performance library manager providing lazy loading, LRU/Map caching,
 * instant indexed search, and seamless interoperability between official KiCad .kicad_mod files
 * and client-side PCB layout workflows.
 */

import { FootprintDefinition } from '../../core/types';
import {
  KiCadFootprintIndexEntry,
  KiCadLibraryMeta,
  OFFICIAL_KICAD_LIBRARIES,
  KICAD_FOOTPRINT_INDEX,
} from './kicadFootprintIndex';
import { KiCadFootprintParser } from './kicadParser';
import footprintBundle from './generated/footprintBundle.json';

const BUNDLED_FOOTPRINTS = footprintBundle.footprints as Record<string, string>;

/** Names used by older project files for footprints that KiCad publishes under another name */
const FOOTPRINT_ALIASES: Record<string, string> = {
  'Connector_USB:USB_C_Receptacle_TYPE-C-31-M-12': 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12',
  'Connector_USB:USB_Micro-B_Molex-47346-0001': 'Connector_USB:USB_Micro-B_Molex_47346-0001',
  'Package_DFN_QFN:Sensirion_DFN-8-1EP_2.5x2.5mm_P0.5mm': 'Sensor_Humidity:Sensirion_DFN-8-1EP_2.5x2.5mm_P0.5mm_EP1.1x1.7mm',
  'Package_SO:SOIC-14_3.9x8.65mm_P1.27mm': 'Package_SO:SOIC-14_3.9x8.7mm_P1.27mm',
  'Package_SO:SOIC-20_7.5x12.8mm_P1.27mm': 'Package_SO:SOIC-20W_7.5x12.8mm_P1.27mm',
  'Button_Switch_SMD:SW_Push_SPST_NO_6x6mm_H5mm': 'Button_Switch_SMD:SW_Push_1TS009xxxx-xxxx-xxxx_6x6x5mm',
  'Fuse:Fuse_ThroughHole_5x20mm': 'Fuse:Fuseholder_Clip-5x20mm_Littelfuse_111_Inline_P20.00x5.00mm_D1.05mm_Horizontal',
};
const ALIAS_LOOKUP = new Map<string, string>();
Object.entries(FOOTPRINT_ALIASES).forEach(([old, current]) => {
  ALIAS_LOOKUP.set(old.toLowerCase(), current);
  ALIAS_LOOKUP.set(old.split(':')[1].toLowerCase(), current);
});

/** The current library id for a footprint id or name saved by an older version */
export function resolveFootprintAlias(idOrName: string): string {
  return ALIAS_LOOKUP.get(idOrName.toLowerCase()) || idOrName;
}

export class KiCadLibraryManager {
  private static instance: KiCadLibraryManager | null = null;

  private memoryCache: Map<string, FootprintDefinition> = new Map();
  /** Imported footprints and those that came with the open project, by library id and by name */
  private userById: Map<string, FootprintDefinition> = new Map();
  private userByName: Map<string, FootprintDefinition> = new Map();
  private indexMap: Map<string, KiCadFootprintIndexEntry> = new Map();
  private libraries: KiCadLibraryMeta[] = OFFICIAL_KICAD_LIBRARIES;

  private constructor() {
    this.buildIndexLookup();
  }

  public static getInstance(): KiCadLibraryManager {
    if (!KiCadLibraryManager.instance) {
      KiCadLibraryManager.instance = new KiCadLibraryManager();
    }
    return KiCadLibraryManager.instance;
  }

  private buildIndexLookup(): void {
    [...KICAD_FOOTPRINT_INDEX].reverse().forEach((entry) => {
      this.indexMap.set(entry.id.toLowerCase(), entry);
      this.indexMap.set(entry.name.toLowerCase(), entry);
      const parts = entry.id.split(':');
      if (parts.length > 1) {
        this.indexMap.set(parts[1].toLowerCase(), entry);
      }
    });
  }

  /**
   * Search indexed KiCad footprints with sub-millisecond responsiveness
   */
  public searchFootprints(query: string = '', category: string = 'All'): KiCadFootprintIndexEntry[] {
    const q = query.toLowerCase().trim();
    const cat = category.toLowerCase().trim();

    return KICAD_FOOTPRINT_INDEX.filter((entry) => {
      // Category / Library Filter
      if (cat !== 'all') {
        const matchesLib = entry.library.toLowerCase() === cat;
        const libMeta = this.libraries.find((l) => l.name.toLowerCase() === entry.library.toLowerCase());
        const matchesCategory = libMeta && libMeta.category.toLowerCase() === cat;
        if (!matchesLib && !matchesCategory) {
          return false;
        }
      }

      if (!q) return true;

      // Multi-token search matching ID, name, library, package, keywords, description
      const tokens = q.split(/\s+/);
      const targetText = `${entry.id} ${entry.name} ${entry.library} ${entry.packageType} ${entry.description} ${entry.keywords.join(' ')}`.toLowerCase();

      return tokens.every((token) => targetText.includes(token));
    });
  }

  /**
   * Retrieve a footprint definition by exact ID or package name
   */
  public getFootprint(idOrName?: string): FootprintDefinition | undefined {
    if (!idOrName) return undefined;
    const cleanKey = resolveFootprintAlias(idOrName.trim()).toLowerCase();

    // An imported footprint with exactly this id goes before a packed one
    const own = this.userById.get(idOrName.trim().toLowerCase());
    if (own) return own;

    // 1. Check memory cache
    if (this.memoryCache.has(cleanKey)) {
      return this.memoryCache.get(cleanKey);
    }

    // 2. Check if present in pre-indexed catalog
    const entry = this.indexMap.get(cleanKey);
    if (entry) {
      const footprint = this.loadEntry(entry);
      if (footprint) {
        this.cacheFootprint(footprint);
        return footprint;
      }
    }

    return this.userByName.get(cleanKey);
  }

  /** Sets the footprints that do not ship with the application; later ones win */
  public setUserFootprints(footprints: FootprintDefinition[]): void {
    this.userById = new Map(footprints.map((fp) => [fp.id.toLowerCase(), fp]));
    this.userByName = new Map(footprints.map((fp) => [fp.name.toLowerCase(), fp]));
  }

  /**
   * Asynchronously load footprint
   */
  public async getFootprintAsync(idOrName?: string): Promise<FootprintDefinition | undefined> {
    return this.getFootprint(idOrName);
  }

  /** Reads the real KiCad footprint that is packed into the application */
  private loadEntry(entry: KiCadFootprintIndexEntry): FootprintDefinition | undefined {
    const text = entry.path && BUNDLED_FOOTPRINTS[entry.path.replace(/\.pretty\//, ':').replace(/\.kicad_mod$/, '')];
    if (!text) return undefined;
    const parsed = KiCadFootprintParser.parse(text, entry.library).footprints[0];
    if (!parsed) return undefined;
    return {
      ...parsed,
      id: entry.id,
      library: entry.library,
      category: entry.library,
      model3D: parsed.model3D ? { ...parsed.model3D, packageType: entry.packageType } : undefined,
    };
  }

  /**
   * Cache a parsed footprint in memory
   */
  public cacheFootprint(fp: FootprintDefinition): void {
    this.memoryCache.set(fp.id.toLowerCase(), fp);
    this.memoryCache.set(fp.name.toLowerCase(), fp);
    const parts = fp.id.split(':');
    if (parts.length > 1) {
      this.memoryCache.set(parts[1].toLowerCase(), fp);
    }
  }

  /**
   * Parses and registers footprints from raw KiCad .kicad_mod text content
   */
  public loadFootprintFromFile(content: string, defaultLibName = 'Imported_Footprints'): FootprintDefinition[] {
    const res = KiCadFootprintParser.parse(content, defaultLibName);
    res.footprints.forEach((fp) => {
      this.cacheFootprint(fp);
    });
    return res.footprints;
  }

  /**
   * Returns list of all authoritative KiCad libraries
   */
  public getLibraries(): KiCadLibraryMeta[] {
    return this.libraries;
  }

  /**
   * Returns list of all unique categories
   */
  public getCategoryList(): string[] {
    const set = new Set<string>();
    this.libraries.forEach((lib) => set.add(lib.category));
    return ['All', ...Array.from(set).sort()];
  }

  /**
   * Clear cache
   */
  public clearCache(): void {
    this.memoryCache.clear();
  }
}

export const kicadLibraryManager = KiCadLibraryManager.getInstance();
