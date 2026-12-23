/**
 * FLOZ ECA - Official KiCad libraries that ship with the program
 *
 * The program packs a selection of the KiCad symbols, footprints and 3D models and works without a
 * network. This file says what is packed, checks that it can be read, and marks new projects with a
 * fingerprint of the libraries they were made with.
 */

import { ApexProject } from '../../core/types';
import { BUILTIN_SYMBOLS } from '../libraries/database';
import footprintBundle from './generated/footprintBundle.json';
import modelIndex from './generated/modelIndex.json';
import { KICAD_FOOTPRINT_INDEX } from './kicadFootprintIndex';
import { kicadLibraryManager } from './kicadLibraryManager';

export type KiCadRepositoryType =
  | 'symbol'
  | 'footprint'
  | 'packages3d'
  | 'packages3d-source'
  | 'template'
  | 'worksheet'
  | 'other';

/** offline_available: parts of it are packed; remote_only: only known by its address */
export type RepositorySyncStatus = 'offline_available' | 'remote_only';

export interface KiCadRepositoryDefinition {
  id: string; // e.g. 'kicad-symbols'
  name: string;
  repoUrl: string;
  webUrl: string;
  type: KiCadRepositoryType;
  /** Fingerprint of the packed content; undefined when nothing is packed */
  contentHash?: string;
  status: RepositorySyncStatus;
  readOnly: boolean; // Always true for official KiCad libraries
  /** Number of parts packed with the program */
  assetCount: number;
}

export interface LibraryCheck {
  symbols: number;
  footprints: number;
  models: number;
  /** Footprints that are packed but cannot be read */
  damaged: string[];
  message: string;
}

/** 32-bit FNV-1a, enough to tell two library states apart */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

function repository(id: string, name: string, type: KiCadRepositoryType, assetCount = 0, content?: unknown): KiCadRepositoryDefinition {
  const webUrl = `https://gitlab.com/kicad/libraries/${id}`;
  return {
    id,
    name,
    repoUrl: `${webUrl}.git`,
    webUrl,
    type,
    contentHash: content === undefined ? undefined : fingerprint(JSON.stringify(content)),
    status: assetCount > 0 ? 'offline_available' : 'remote_only',
    readOnly: true,
    assetCount,
  };
}

const officialRepositories = (): KiCadRepositoryDefinition[] => [
  repository('kicad-symbols', 'KiCad symbols', 'symbol', BUILTIN_SYMBOLS.length, BUILTIN_SYMBOLS),
  repository('kicad-footprints', 'KiCad footprints', 'footprint', KICAD_FOOTPRINT_INDEX.length, footprintBundle.footprints),
  repository('kicad-packages3D', 'KiCad 3D models', 'packages3d', Object.keys(modelIndex.models).length, modelIndex.models),
  repository('kicad-packages3D-source', 'KiCad 3D model sources', 'packages3d-source'),
  repository('kicad-templates', 'KiCad project templates', 'template'),
  repository('kicad-worksheets', 'KiCad drawing sheets', 'worksheet'),
];

export class KiCadEcosystemManager {
  private static instance: KiCadEcosystemManager | null = null;
  private repositories: Map<string, KiCadRepositoryDefinition> | null = null;

  public static getInstance(): KiCadEcosystemManager {
    return (this.instance ??= new KiCadEcosystemManager());
  }

  /** Made on first use, since the fingerprints read all packed libraries */
  private all(): Map<string, KiCadRepositoryDefinition> {
    return (this.repositories ??= new Map(officialRepositories().map((r) => [r.id.toLowerCase(), { ...r, id: r.id.toLowerCase() }])));
  }

  public getAllRepositories(): KiCadRepositoryDefinition[] {
    return [...this.all().values()];
  }

  public getRepository(id: string): KiCadRepositoryDefinition | undefined {
    return this.all().get((id || '').toLowerCase().trim());
  }

  public registerRepository(repo: KiCadRepositoryDefinition): void {
    if (!repo?.id) return;
    const id = repo.id.toLowerCase().trim();
    this.all().set(id, { ...repo, id, readOnly: true });
  }

  /** Reads every packed part and reports what cannot be used */
  public checkLibraries(): LibraryCheck {
    const damaged = KICAD_FOOTPRINT_INDEX.filter((e) => !kicadLibraryManager.getFootprint(e.id)?.pads.length && e.padCount > 0).map((e) => e.id);
    const counts = { symbols: BUILTIN_SYMBOLS.length, footprints: KICAD_FOOTPRINT_INDEX.length, models: Object.keys(modelIndex.models).length };
    const list = `${counts.symbols} symbols, ${counts.footprints} footprints and ${counts.models} 3D models are packed with this version`;
    return {
      ...counts,
      damaged,
      message: damaged.length === 0 ? `${list}, and all footprints can be read.` : `${list}. These footprints cannot be read: ${damaged.join(', ')}.`,
    };
  }

  /** Notes in a project which library content it was made with */
  public tagProjectWithLibraryVersions(project: ApexProject): void {
    if (!project?.metadata) return;
    project.metadata.kicadLibraryVersions = Object.fromEntries(
      this.getAllRepositories().flatMap((r) => (r.contentHash ? [[r.id, r.contentHash]] : []))
    );
  }

  /** Compares the libraries a project was made with to the packed ones */
  public checkProjectLibraryCompatibility(project: ApexProject): { reproducible: boolean; lockedVersions?: Record<string, string>; notes: string[] } {
    const lockedVersions = project.metadata?.kicadLibraryVersions;
    if (!lockedVersions) return { reproducible: false, notes: ['The project does not say which libraries it was made with.'] };
    const notes = Object.entries(lockedVersions).flatMap(([id, hash]) => {
      const repo = this.getRepository(id);
      return repo && repo.contentHash !== hash ? [`${repo.name} changed since the project was made.`] : [];
    });
    return { reproducible: notes.length === 0, lockedVersions, notes };
  }

  /** True when the program has parts of this repository packed */
  public isAssetOfflineAvailable(repoId: string): boolean {
    return this.getRepository(repoId)?.status === 'offline_available';
  }
}

export const kicadEcosystemManager = KiCadEcosystemManager.getInstance();
