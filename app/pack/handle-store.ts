// Remembers the picked folder between visits: the directory handle only, nothing else, in IndexedDB.

const DB_NAME = 'beltaria-studio';
const STORE = 'pack-folder';
const KEY = 'handle';
const MARKER_KEY = 'beltaria-studio.pack-folder';

export interface HandleStore {
  load(): Promise<FileSystemDirectoryHandle | undefined>;
  /** Remembers `handle`. The last call of save/forget wins, whatever order their promises resolve in. */
  save(handle: FileSystemDirectoryHandle): Promise<void>;
  forget(): Promise<void>;
}

/** The stored record: the handle, and the token of the call that wrote it. */
export interface StoredFolder {
  readonly handle: FileSystemDirectoryHandle;
  readonly token: string;
}

/** The asynchronous record (IndexedDB in the application). */
export interface FolderRecords {
  read(): Promise<StoredFolder | undefined>;
  /**
   * Applies `decide` to the record as it is when the write lands, atomically with the write: the
   * returned record replaces it, `null` deletes it, `'keep'` leaves it.
   */
  update(decide: (current: StoredFolder | undefined) => StoredFolder | null | 'keep'): Promise<void>;
}

/** The synchronous intent marker (localStorage in the application): the token of the last call. */
export interface IntentMarker {
  get(): string | null;
  set(token: string): void;
}

const newToken = (kind: 'save' | 'forget'): string => `${kind}:${crypto.randomUUID()}`;

/**
 * Synchronization story. Writers of the remembered folder: the pack controller of this tab (pick,
 * change, restore, retry, close; see controller.ts) and the same code in any other tab of the Studio on
 * this origin. Each call first writes a fresh token to the synchronous marker: that write is the commit
 * point, so the last call wins even when the page is unloaded before the database write lands. Each
 * database write then applies only if its token is still the marker's when it lands (read and write in
 * one read-write transaction, no await in between), so an older write landing late changes nothing.
 * `load` returns a record only if its token is the marker's: a lost or stale write reads as "nothing
 * remembered", never as an older folder.
 */
export function createHandleStore(records: FolderRecords, marker: IntentMarker): HandleStore {
  const write = async (token: string, next: StoredFolder | null): Promise<void> => {
    marker.set(token);
    await records.update(() => (marker.get() === token ? next : 'keep'));
  };
  return {
    load: async () => {
      const record = await records.read();
      return record !== undefined && record.token === marker.get() ? record.handle : undefined;
    },
    save: (handle) => {
      const token = newToken('save');
      return write(token, { handle, token });
    },
    forget: () => write(newToken('forget'), null),
  };
}

const isStoredFolder = (value: unknown): value is StoredFolder =>
  typeof value === 'object' &&
  value !== null &&
  (value as { handle?: unknown }).handle instanceof FileSystemDirectoryHandle &&
  typeof (value as { token?: unknown }).token === 'string';

/** IndexedDB records: one connection, opened once; each update is one read-write transaction. */
function indexedDbRecords(): FolderRecords {
  let db: Promise<IDBDatabase> | undefined;
  const open = (): Promise<IDBDatabase> => {
    db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
      request.onsuccess = () => { resolve(request.result); };
      request.onerror = () => { reject(request.error ?? new Error(`Cannot open IndexedDB "${DB_NAME}"`)); };
    });
    return db;
  };
  const transact = async (mode: IDBTransactionMode, act: (store: IDBObjectStore) => void): Promise<void> => {
    const tx = (await open()).transaction(STORE, mode);
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => { resolve(); };
      tx.onabort = () => { reject(tx.error ?? new Error('IndexedDB transaction aborted')); };
    });
    act(tx.objectStore(STORE));
    return finished;
  };

  return {
    read: async () => {
      let value: unknown;
      await transact('readonly', (store) => {
        const get = store.get(KEY);
        get.onsuccess = () => { value = get.result; };
      });
      return isStoredFolder(value) ? value : undefined;
    },
    update: (decide) =>
      transact('readwrite', (store) => {
        const get = store.get(KEY);
        get.onsuccess = () => {
          const next = decide(isStoredFolder(get.result) ? get.result : undefined);
          if (next === null) store.delete(KEY);
          else if (next !== 'keep') store.put(next, KEY);
        };
      }),
  };
}

const localStorageMarker: IntentMarker = {
  get: () => localStorage.getItem(MARKER_KEY),
  set: (token) => { localStorage.setItem(MARKER_KEY, token); },
};

export const indexedDbHandleStore = (): HandleStore => createHandleStore(indexedDbRecords(), localStorageMarker);
