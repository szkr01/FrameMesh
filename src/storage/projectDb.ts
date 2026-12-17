import type { ProjectMeta, ProjectRecord } from '../types/domain';

const DB_NAME = 'FrameMeshProjects';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

async function readStore<T>(storeName: string, key?: string): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = key === undefined ? store.getAll() : store.get(key);
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

async function runWriteTransaction(
  work: (projectsStore: IDBObjectStore, metaStore: IDBObjectStore) => void,
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_META], 'readwrite');
    work(tx.objectStore(STORE_PROJECTS), tx.objectStore(STORE_META));
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export function listProjectMetas(): Promise<ProjectMeta[]> {
  return readStore<ProjectMeta[]>(STORE_META);
}

export function readProjectRecord(id: string): Promise<ProjectRecord | undefined> {
  return readStore<ProjectRecord | undefined>(STORE_PROJECTS, id);
}

export function saveProjectRecord(record: ProjectRecord, meta: ProjectMeta): Promise<void> {
  return runWriteTransaction((projects, metas) => {
    projects.put(record);
    metas.put(meta);
  });
}

export function saveProjectMeta(meta: ProjectMeta): Promise<void> {
  return runWriteTransaction((_projects, metas) => {
    metas.put(meta);
  });
}

export function deleteProjectRecord(id: string): Promise<void> {
  return runWriteTransaction((projects, metas) => {
    projects.delete(id);
    metas.delete(id);
  });
}
