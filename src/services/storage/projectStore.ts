/**
 * FLOZ ECA - Projects kept on this device
 * Every project is stored whole in the browser's database (IndexedDB), which has room for large
 * boards. Where the browser offers no database, projects are kept in memory only and the user is
 * told so through `persistent`.
 */

import { ApexProject } from '@core/types';
import { boardCopperLayers } from '@core/pcb/boardItems';
import { ProjectSerializer } from '@core/models/serialization';
import { libraryRegistry } from '@services/libraries/libraryRegistry';
import { ProjectMigrationAdapter } from './migrationAdapter';

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  layers: number;
  parts: number;
  nets: number;
  tracks: number;
  updatedAt: string;
}

export interface StoredProject {
  project: ApexProject;
  filePath?: string;
  fileName?: string;
  /** True when the project had changes that were not in its file */
  modified: boolean;
}

interface Backend {
  put(id: string, summary: ProjectSummary, record: StoredProject): Promise<void>;
  get(id: string): Promise<StoredProject | undefined>;
  list(): Promise<ProjectSummary[]>;
  remove(id: string): Promise<void>;
}

const DB_NAME = 'floz-eca';
const LAST_PROJECT_KEY = 'floz_last_project_id';

export function summarize(project: ApexProject): ProjectSummary {
  return {
    id: project.metadata.id,
    name: project.metadata.name,
    description: project.metadata.description || '',
    layers: boardCopperLayers(project.pcb).length,
    parts: project.pcb.footprints.length || project.schematic.sheets.reduce((n, s) => n + s.symbols.length, 0),
    nets: Object.keys(project.netGraph.nets).length,
    tracks: project.pcb.tracks.length,
    updatedAt: project.metadata.updatedAt,
  };
}

class MemoryBackend implements Backend {
  private items = new Map<string, { summary: ProjectSummary; record: StoredProject }>();
  async put(id: string, summary: ProjectSummary, record: StoredProject) {
    this.items.set(id, { summary, record });
  }
  async get(id: string) {
    return this.items.get(id)?.record;
  }
  async list() {
    return Array.from(this.items.values(), (i) => i.summary);
  }
  async remove(id: string) {
    this.items.delete(id);
  }
}

class DatabaseBackend implements Backend {
  constructor(private db: IDBDatabase) {}

  static open(): Promise<DatabaseBackend> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects');
        request.result.createObjectStore('summaries');
      };
      request.onsuccess = () => {
        // Let a newer version of the program in another tab upgrade the database
        request.result.onversionchange = () => request.result.close();
        resolve(new DatabaseBackend(request.result));
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('The project database is in use by another window.'));
    });
  }

  private run<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['projects', 'summaries'], mode);
      const request = work(tx);
      tx.oncomplete = () => resolve(request ? request.result : (undefined as T));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('The database refused the write.'));
    });
  }

  put(id: string, summary: ProjectSummary, record: StoredProject) {
    return this.run<void>('readwrite', (tx) => {
      tx.objectStore('projects').put(record, id);
      tx.objectStore('summaries').put(summary, id);
    });
  }
  get(id: string) {
    return this.run<StoredProject | undefined>('readonly', (tx) => tx.objectStore('projects').get(id));
  }
  list() {
    return this.run<ProjectSummary[]>('readonly', (tx) => tx.objectStore('summaries').getAll());
  }
  remove(id: string) {
    return this.run<void>('readwrite', (tx) => {
      tx.objectStore('projects').delete(id);
      tx.objectStore('summaries').delete(id);
    });
  }
}

export class ProjectStore {
  /** False when projects are lost once the page is closed */
  public persistent = false;
  private backend: Promise<Backend> | null = null;

  private connect(): Promise<Backend> {
    if (!this.backend) {
      this.backend = (async () => {
        if (typeof indexedDB === 'undefined') return new MemoryBackend();
        try {
          const db = await DatabaseBackend.open();
          this.persistent = true;
          return db;
        } catch (err) {
          console.warn('Projects cannot be kept on this device:', err);
          return new MemoryBackend();
        }
      })();
    }
    return this.backend;
  }

  public async save(record: StoredProject): Promise<void> {
    const backend = await this.connect();
    await backend.put(record.project.metadata.id, summarize(record.project), { ...record, project: libraryRegistry.withProjectLibrary(record.project) });
    if (typeof localStorage !== 'undefined') localStorage.setItem(LAST_PROJECT_KEY, record.project.metadata.id);
  }

  public async load(id: string): Promise<StoredProject | null> {
    const record = await (await this.connect()).get(id);
    if (!record) return null;
    return { ...record, project: ProjectMigrationAdapter.migrate(record.project) };
  }

  /** The project that was open last, or null if there is none */
  public async loadLast(): Promise<StoredProject | null> {
    const id = typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_PROJECT_KEY) : null;
    return id ? this.load(id) : null;
  }

  /** All projects, most recently changed first */
  public async list(): Promise<ProjectSummary[]> {
    const all = await (await this.connect()).list();
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async remove(id: string): Promise<void> {
    await (await this.connect()).remove(id);
    if (typeof localStorage !== 'undefined' && localStorage.getItem(LAST_PROJECT_KEY) === id) localStorage.removeItem(LAST_PROJECT_KEY);
  }

  /**
   * Takes over projects that earlier versions kept in local storage. An old copy is deleted only once
   * the project is in the database; one that cannot be read is left where it is.
   */
  public async importLegacy(): Promise<string[]> {
    if (typeof localStorage === 'undefined') return [];
    await this.connect();
    if (!this.persistent) return [];
    const problems: string[] = [];
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('apex_eda_backup_'));
    // The latest autosave goes last, so that it wins over an older backup and is the one reopened
    if (localStorage.getItem('apex_eda_autosave_latest')) keys.push('apex_eda_autosave_latest');
    for (const key of keys) {
      try {
        const project = ProjectSerializer.deserialize(localStorage.getItem(key) || '');
        await this.save({ project, modified: true });
        localStorage.removeItem(key);
      } catch (err) {
        problems.push(`A project saved by an earlier version could not be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return problems;
  }
}

export const projectStore = new ProjectStore();
