/**
 * FLOZ ECA - Imported libraries kept on this device
 * They are in the browser's database, because a KiCad library is easily larger than local storage.
 */

import type { LibraryPackage } from './libraryRegistry';

const DB_NAME = 'floz-eca-libraries';
const STORE = 'libraries';
/** Where earlier versions kept them */
const LEGACY_KEY = 'floz_eca_imported_libraries_v1';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The library database is in use by another window.'));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : (undefined as T));
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('The database refused the write.'));
    });
  } finally {
    db.close();
  }
}

const isLibrary = (lib: any): lib is LibraryPackage =>
  Boolean(lib && lib.id && Array.isArray(lib.symbols) && Array.isArray(lib.footprints) && (lib.category === 'Custom' || lib.category === 'Imported'));

export const libraryStore = {
  async load(): Promise<LibraryPackage[]> {
    if (typeof indexedDB === 'undefined') return [];
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const old = (JSON.parse(legacy) as unknown[]).filter(isLibrary);
      await run('readwrite', (store) => old.forEach((lib) => store.put(lib, lib.id)));
      localStorage.removeItem(LEGACY_KEY);
    }
    return (await run<unknown[]>('readonly', (store) => store.getAll())).filter(isLibrary);
  },

  async save(library: LibraryPackage): Promise<void> {
    if (typeof indexedDB !== 'undefined') await run('readwrite', (store) => store.put(library, library.id));
  },

  async remove(id: string): Promise<void> {
    if (typeof indexedDB !== 'undefined') await run('readwrite', (store) => store.delete(id));
  },
};
