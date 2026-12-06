// The local adapter: documents in a Map keyed by path, queries evaluated in memory.
// Under vitest it is memory only. In a browser it persists to IndexedDB, database `mal-e-local`,
// or `mal-e-demo` in demo mode so the demo seed and Reset demo never touch a real local garden.
// One object store, key = path; photo bytes are stored as they are.

import { idOf, parentOf } from './paths';
import { runQuery, type Row } from './query';
import { isColPath, isDocPath, StoreError, type Query, type Store } from './store';

export const LOCAL_DB = 'mal-e-local';
export const DEMO_DB = 'mal-e-demo';
const OBJECT_STORE = 'docs';

export type RefuseFn = (op: 'read' | 'write', path: string, doc?: object) => boolean;

export type LocalStoreOptions = {
  /** Stands in for the security rules in tests: return true to refuse with code 'permission-denied'. */
  refuse?: RefuseFn;
  /** Use the demo database. */
  demo?: boolean;
  /** Persist to IndexedDB. Default: on in a browser, off under vitest. */
  persist?: boolean;
  /** The IndexedDB factory to use (tests pass fake-indexeddb). Default: the global one. */
  idb?: IDBFactory;
};

export interface LocalStore extends Store {
  /** The IndexedDB database behind the store: `mal-e-local` or `mal-e-demo` (also when only in memory). */
  readonly dbName: string;
  /** True when writes go to IndexedDB. */
  readonly persistent: boolean;
  /** Resolves once the saved documents are loaded. */
  readonly ready: Promise<void>;
  watchDoc<T>(docPath: string, cb: (doc: T | null) => void): () => void;
  /** Number of documents held. */
  size(): Promise<number>;
  /** Deletes every document (Reset demo). */
  clear(): Promise<void>;
}

type Doc = Record<string, unknown>;

/** A deep copy that keeps Uint8Array bytes and works across realms (jsdom and node). */
function clone<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v)) {
    const view = v as unknown as Uint8Array;
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)) as unknown as T;
  }
  if (Array.isArray(v)) return v.map((x) => clone(x)) as unknown as T;
  const out: Doc = {};
  for (const [k, x] of Object.entries(v as Doc)) {
    if (x !== undefined) out[k] = clone(x);
  }
  return out as T;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function openDb(idb: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = idb.open(name, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(OBJECT_STORE)) r.result.createObjectStore(OBJECT_STORE);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function defaultPersist(): boolean {
  return import.meta.env.MODE !== 'test' && typeof indexedDB !== 'undefined';
}

/** Sets a dotted field ('contact.phone') inside a document copy. */
function setField(doc: Doc, field: string, value: unknown): void {
  const parts = field.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    const next = cur[k];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) cur[k] = {};
    cur = cur[k] as Doc;
  }
  const last = parts[parts.length - 1]!;
  if (value === undefined) delete cur[last];
  else cur[last] = clone(value);
}

export function createLocalStore(opts: LocalStoreOptions = {}): LocalStore {
  const dbName = opts.demo ? DEMO_DB : LOCAL_DB;
  const persistent = opts.persist ?? defaultPersist();
  const idb = opts.idb ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);
  const docs = new Map<string, Doc>();
  const colWatchers = new Map<string, Set<() => void>>();
  const docWatchers = new Map<string, Set<() => void>>();
  let db: IDBDatabase | null = null;

  const ready: Promise<void> = (async () => {
    if (!persistent) return;
    if (!idb) throw new Error('IndexedDB is not available');
    db = await openDb(idb, dbName);
    const tx = db.transaction(OBJECT_STORE, 'readonly');
    const os = tx.objectStore(OBJECT_STORE);
    const [keys, values] = await Promise.all([req(os.getAllKeys()), req(os.getAll())]);
    keys.forEach((k, i) => docs.set(String(k), values[i] as Doc));
  })();

  async function persistPut(path: string, doc: Doc): Promise<void> {
    if (!db) return;
    const tx = db.transaction(OBJECT_STORE, 'readwrite');
    tx.objectStore(OBJECT_STORE).put(doc, path);
    await txDone(tx);
  }

  async function persistDelete(path: string | null): Promise<void> {
    if (!db) return;
    const tx = db.transaction(OBJECT_STORE, 'readwrite');
    const os = tx.objectStore(OBJECT_STORE);
    if (path === null) os.clear();
    else os.delete(path);
    await txDone(tx);
  }

  function notify(docPath: string): void {
    for (const fn of [...(colWatchers.get(parentOf(docPath)) ?? [])]) fn();
    for (const fn of [...(docWatchers.get(docPath) ?? [])]) fn();
  }

  function denied(op: 'read' | 'write', path: string, doc?: object): void {
    if (opts.refuse?.(op, path, doc)) throw new StoreError('permission-denied', `Refused ${op} at ${path}`);
  }

  function checkDoc(path: string): void {
    if (!isDocPath(path)) throw new StoreError('invalid-argument', `Not a document path: ${path}`);
  }

  function checkCol(path: string): void {
    if (!isColPath(path)) throw new StoreError('invalid-argument', `Not a collection path: ${path}`);
  }

  function rowsOf(colPath: string): Row[] {
    const rows: Row[] = [];
    const prefix = colPath + '/';
    for (const [path, doc] of docs) {
      if (path.startsWith(prefix) && path.indexOf('/', prefix.length) < 0) rows.push({ id: idOf(path), doc });
    }
    return rows;
  }

  function query<T>(colPath: string, q: Query | undefined): T[] {
    return runQuery(rowsOf(colPath), q).map((r) => clone(r.doc) as T);
  }

  async function write(docPath: string, doc: Doc): Promise<void> {
    docs.set(docPath, doc);
    await persistPut(docPath, doc);
    notify(docPath);
  }

  function subscribe(map: Map<string, Set<() => void>>, key: string, fn: () => void): () => void {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) map.delete(key);
    };
  }

  const store: LocalStore = {
    dbName,
    persistent,
    ready,

    async get<T>(docPath: string): Promise<T | null> {
      await ready;
      checkDoc(docPath);
      denied('read', docPath);
      const doc = docs.get(docPath);
      return doc ? (clone(doc) as T) : null;
    },

    async list<T>(colPath: string, q?: Query): Promise<T[]> {
      await ready;
      checkCol(colPath);
      denied('read', colPath);
      return query<T>(colPath, q);
    },

    watch<T>(colPath: string, q: Query | undefined, cb: (rows: T[]) => void): () => void {
      checkCol(colPath);
      let live = true;
      const emit = () => {
        if (!live || opts.refuse?.('read', colPath)) return;
        cb(query<T>(colPath, q));
      };
      const off = subscribe(colWatchers, colPath, emit);
      void ready.then(emit, () => undefined);
      return () => {
        live = false;
        off();
      };
    },

    watchDoc<T>(docPath: string, cb: (doc: T | null) => void): () => void {
      checkDoc(docPath);
      let live = true;
      const emit = () => {
        if (!live || opts.refuse?.('read', docPath)) return;
        const doc = docs.get(docPath);
        cb(doc ? (clone(doc) as T) : null);
      };
      const off = subscribe(docWatchers, docPath, emit);
      void ready.then(emit, () => undefined);
      return () => {
        live = false;
        off();
      };
    },

    async put<T extends { id: string }>(colPath: string, doc: T): Promise<void> {
      await ready;
      checkCol(colPath);
      if (typeof doc.id !== 'string' || doc.id === '' || doc.id.includes('/')) {
        throw new StoreError('invalid-argument', 'put needs a document with an id');
      }
      const path = `${colPath}/${doc.id}`;
      denied('write', path, doc);
      await write(path, clone(doc) as unknown as Doc);
    },

    async set(docPath: string, doc: object): Promise<void> {
      await ready;
      checkDoc(docPath);
      denied('write', docPath, doc);
      await write(docPath, clone(doc) as Doc);
    },

    async patch(docPath: string, fields: Record<string, unknown>): Promise<void> {
      await ready;
      checkDoc(docPath);
      denied('write', docPath, fields);
      const cur = docs.get(docPath);
      if (!cur) throw new StoreError('not-found', `No document at ${docPath}`);
      const next = clone(cur);
      for (const [k, v] of Object.entries(fields)) setField(next, k, v);
      await write(docPath, next);
    },

    async remove(docPath: string): Promise<void> {
      await ready;
      checkDoc(docPath);
      denied('write', docPath);
      if (!docs.has(docPath)) return;
      docs.delete(docPath);
      await persistDelete(docPath);
      notify(docPath);
    },

    async count(colPath: string, q?: Query): Promise<number> {
      await ready;
      checkCol(colPath);
      denied('read', colPath);
      return runQuery(rowsOf(colPath), q).length;
    },

    async listGroup<T>(group: 'likes' | 'comments', q?: Query): Promise<(T & { _path: string })[]> {
      await ready;
      denied('read', group);
      const rows: (Row & { path: string })[] = [];
      for (const [path, doc] of docs) {
        const parts = path.split('/');
        if (parts.length >= 2 && parts[parts.length - 2] === group) rows.push({ id: idOf(path), doc, path });
      }
      return runQuery(rows, q).map((r) => ({ ...(clone(r.doc) as T), _path: r.path }));
    },

    async size(): Promise<number> {
      await ready;
      return docs.size;
    },

    async clear(): Promise<void> {
      await ready;
      const all = [...docs.keys()];
      docs.clear();
      await persistDelete(null);
      for (const p of all) notify(p);
    },
  };

  return store;
}
