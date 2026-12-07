// The Store interface on Firestore. The Firestore functions are passed in (the module from
// `firebase/firestore`, loaded lazily by ./adapter.ts), so this file imports nothing from the
// `firebase` package at run time and unit tests can hand it a recording stand-in.
//
// Results match the local store (src/data/core/query.ts) and `runStoreContract`:
// - a where or orderBy drops documents that lack the field (Firestore does this itself);
// - with orderBy, ties go by document id in the same direction (Firestore's implicit __name__ order);
//   `after` is `startAfter(value)` on the orderBy field;
// - without orderBy, rows come in document id order and `after` is a cursor on the id. Firestore orders an
//   inequality query by the inequality field and a collection group by full path, so those two cases are
//   sorted, cut and limited here, on the client.

import type * as FS from 'firebase/firestore';
import { compare } from '../core/query';
import { isColPath, isDocPath, StoreError, type Query, type ReadOptions, type Store, type WhereOp, type WriteOptions } from '../core/store';

export type FirestoreApi = Pick<
  typeof FS,
  | 'doc'
  | 'collection'
  | 'collectionGroup'
  | 'query'
  | 'where'
  | 'orderBy'
  | 'limit'
  | 'startAfter'
  | 'documentId'
  | 'getDoc'
  | 'getDocs'
  | 'getDocFromServer'
  | 'getDocsFromServer'
  | 'getDocsFromCache'
  | 'getCountFromServer'
  | 'setDoc'
  | 'updateDoc'
  | 'deleteDoc'
  | 'deleteField'
  | 'onSnapshot'
  | 'Bytes'
>;

export type FirestoreStoreOptions = {
  /** The signed-in uid; listGroup adds `where('by', '==', uid)` when the query has no `by` filter. */
  uid?: () => string | null;
  /** False when the phone is offline: writes then resolve once queued locally instead of waiting for the server. */
  online?: () => boolean;
  /**
   * How long a write waits for the server while the phone says it is online (default 10 s). After that it
   * resolves as queued: the write stays in Firestore's queue and lands when the connection improves.
   */
  confirmWaitMs?: number;
};

/** How long a write waits for the server before it resolves as queued (phone-4). */
export const CONFIRM_WAIT_MS = 10_000;

/** One step of a Firestore query, before it is turned into a Firestore constraint. */
export type Step =
  | { kind: 'where'; field: string; op: WhereOp; value: unknown }
  | { kind: 'orderBy'; field: string | { id: true }; dir: 'asc' | 'desc' }
  | { kind: 'startAfter'; value: unknown }
  | { kind: 'limit'; n: number };

/** The server part of a query and, when needed, the part done on the client (sort by id, after, limit). */
export type Plan = { steps: Step[]; client: null | { after?: unknown; limit?: number } };

const INEQUALITY: WhereOp[] = ['>=', '<='];

/** Turns a store Query into Firestore steps. `group`: a collection group query. */
export function planQuery(q: Query | undefined, group = false): Plan {
  const steps: Step[] = (q?.where ?? []).map(([field, op, value]) => ({ kind: 'where', field, op, value }) as Step);
  if (q?.orderBy) {
    const [field, dir] = q.orderBy;
    steps.push({ kind: 'orderBy', field, dir });
    if (q.after !== undefined) steps.push({ kind: 'startAfter', value: q.after });
    if (q.limit !== undefined) steps.push({ kind: 'limit', n: Math.max(0, q.limit) });
    return { steps, client: null };
  }
  const inequality = (q?.where ?? []).some(([, op]) => INEQUALITY.includes(op));
  if (group || inequality) {
    const client: { after?: unknown; limit?: number } = {};
    if (q?.after !== undefined) client.after = q.after;
    if (q?.limit !== undefined) client.limit = q.limit;
    return { steps, client };
  }
  if (q?.after !== undefined) {
    steps.push({ kind: 'orderBy', field: { id: true }, dir: 'asc' });
    steps.push({ kind: 'startAfter', value: q.after });
  }
  if (q?.limit !== undefined) steps.push({ kind: 'limit', n: Math.max(0, q.limit) });
  return { steps, client: null };
}

type Row<T = Record<string, unknown>> = { id: string; path: string; doc: T };

/** The client part of a plan: id order, then the cursor, then the limit. */
export function finishRows<R extends { id: string }>(rows: R[], plan: Plan): R[] {
  if (!plan.client) return rows;
  let out = [...rows].sort((a, b) => compare(a.id, b.id));
  const { after, limit } = plan.client;
  if (after !== undefined) out = out.filter((r) => compare(r.id, after) > 0);
  if (limit !== undefined) out = out.slice(0, Math.max(0, limit));
  return out;
}

function isBytesView(v: unknown): v is ArrayBufferView {
  return typeof v === 'object' && v !== null && ArrayBuffer.isView(v) && !(v instanceof DataView);
}

/** Store values to Firestore values: Uint8Array to Bytes; undefined fields are left out, as the local store does. */
export function encodeValue(fs: Pick<FirestoreApi, 'Bytes'>, v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (isBytesView(v)) {
    const view = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return fs.Bytes.fromUint8Array(new Uint8Array(view));
  }
  if (v instanceof fs.Bytes) return v;
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : encodeValue(fs, x)));
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (x !== undefined) out[k] = encodeValue(fs, x);
  }
  return out;
}

/** Firestore values to store values: Bytes to Uint8Array. */
export function decodeValue(fs: Pick<FirestoreApi, 'Bytes'>, v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof fs.Bytes) return v.toUint8Array();
  if (Array.isArray(v)) return v.map((x) => decodeValue(fs, x));
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = decodeValue(fs, x);
  return out;
}

const MAPPED = new Set(['permission-denied', 'not-found', 'invalid-argument', 'unavailable']);

/** Firestore errors with a code the app checks become StoreErrors with the same code. */
export function mapError(e: unknown): unknown {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && MAPPED.has(code)) {
    return new StoreError(code as 'permission-denied' | 'not-found' | 'invalid-argument' | 'unavailable', (e as { message?: string }).message);
  }
  return e;
}

function codeOf(e: unknown): unknown {
  return typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
}

function checkDoc(path: string): void {
  if (!isDocPath(path)) throw new StoreError('invalid-argument', `Not a document path: ${path}`);
}

function checkCol(path: string): void {
  if (!isColPath(path)) throw new StoreError('invalid-argument', `Not a collection path: ${path}`);
}

function defaultOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function createFirestoreStore(fs: FirestoreApi, db: FS.Firestore, opts: FirestoreStoreOptions = {}): Store & {
  watchDoc<T>(docPath: string, cb: (doc: T | null) => void): () => void;
  pendingWrites(): number;
} {
  const online = opts.online ?? defaultOnline;
  const waitMs = opts.confirmWaitMs ?? CONFIRM_WAIT_MS;
  /** Writes the server has not confirmed yet (queued offline, or still waiting on a weak connection). */
  let pending = 0;

  function build(base: FS.Query, plan: Plan): FS.Query {
    const cs: FS.QueryConstraint[] = plan.steps.map((s) => {
      switch (s.kind) {
        case 'where':
          return fs.where(s.field, s.op, encodeValue(fs, s.value));
        case 'orderBy':
          return typeof s.field === 'string' ? fs.orderBy(s.field, s.dir) : fs.orderBy(fs.documentId(), s.dir);
        case 'startAfter':
          return fs.startAfter(encodeValue(fs, s.value));
        case 'limit':
          return fs.limit(s.n);
      }
    });
    return cs.length ? fs.query(base, ...cs) : base;
  }

  function rowsOf(snap: FS.QuerySnapshot): Row[] {
    return snap.docs.map((d) => ({ id: d.id, path: d.ref.path, doc: decodeValue(fs, d.data()) as Record<string, unknown> }));
  }

  /**
   * Waits for the server, at most `waitMs` while online. Offline the write is queued and resolves at once;
   * on a weak connection it resolves as queued after `waitMs`. Either way the write stays in Firestore's
   * queue, counts in `pendingWrites()` until the server answers, and a later refusal is logged.
   */
  async function settle(write: () => Promise<void>, path: string): Promise<void> {
    const offline = !online();
    let settled = false;
    let late = offline;
    pending++;
    const p = attempt(write).finally(() => {
      settled = true;
      pending--;
    });
    p.catch((e: unknown) => {
      if (late) console.warn(`Firestore write at ${path} failed later:`, codeOf(e) ?? e);
    });
    if (offline) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<'queued'>((resolve) => {
      timer = setTimeout(() => resolve('queued'), waitMs);
    });
    try {
      const r = await Promise.race([p.then(() => 'done' as const), waited]);
      if (r === 'queued' && !settled) late = true;
    } catch (e) {
      throw mapError(e);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Runs a write; one that throws at once becomes a rejected promise. */
  function attempt(write: () => Promise<void>): Promise<void> {
    try {
      return write();
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /**
   * A write that must reach the server before it counts (photos). Offline it is refused before anything
   * is queued; online it waits for the server's answer with no time limit.
   */
  async function confirmed(write: () => Promise<void>): Promise<void> {
    if (!online()) throw new StoreError('unavailable', 'This needs a connection');
    pending++;
    try {
      await write();
    } catch (e) {
      throw mapError(e);
    } finally {
      pending--;
    }
  }

  function writeWith(o: WriteOptions | undefined, write: () => Promise<void>, path: string): Promise<void> {
    return o?.confirm === 'server' ? confirmed(write) : settle(write, path);
  }

  async function read<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      throw mapError(e);
    }
  }

  /** A server read that answered from the cache all the same is treated as unreachable. */
  function fromServer<S>(snap: S): S {
    const meta = (snap as { metadata?: { fromCache?: boolean } }).metadata;
    if (meta?.fromCache) throw new StoreError('unavailable', 'The server could not be reached');
    return snap;
  }

  const server = (o: ReadOptions | undefined) => o?.source === 'server';

  function getDocs(q: FS.Query, o: ReadOptions | undefined): Promise<FS.QuerySnapshot> {
    return read(async () => (server(o) ? fromServer(await fs.getDocsFromServer(q)) : fs.getDocs(q)));
  }

  function groupQuery(q: Query | undefined): Query | undefined {
    const uid = opts.uid?.() ?? null;
    if (!uid || (q?.where ?? []).some(([f]) => f === 'by')) return q;
    return { ...q, where: [['by', '==', uid], ...(q?.where ?? [])] };
  }

  const store = {
    async get<T>(docPath: string, o?: ReadOptions): Promise<T | null> {
      checkDoc(docPath);
      const ref = fs.doc(db, docPath);
      const snap = await read(async () => (server(o) ? fromServer(await fs.getDocFromServer(ref)) : fs.getDoc(ref)));
      return snap.exists() ? (decodeValue(fs, snap.data()) as T) : null;
    },

    async list<T>(colPath: string, q?: Query, o?: ReadOptions): Promise<T[]> {
      checkCol(colPath);
      const plan = planQuery(q);
      const snap = await getDocs(build(fs.collection(db, colPath), plan), o);
      return finishRows(rowsOf(snap), plan).map((r) => r.doc as T);
    },

    watch<T>(colPath: string, q: Query | undefined, cb: (rows: T[]) => void): () => void {
      checkCol(colPath);
      const plan = planQuery(q);
      let live = true;
      const off = fs.onSnapshot(
        build(fs.collection(db, colPath), plan),
        (snap) => {
          if (live) cb(finishRows(rowsOf(snap), plan).map((r) => r.doc as T));
        },
        (e) => {
          console.warn(`Firestore watch on ${colPath} stopped:`, e.code);
          // Refused by the rules (a signed-in non-member): answer with no rows so screens and the
          // services stop waiting.
          if (live && e.code === 'permission-denied') cb([]);
        },
      );
      return () => {
        live = false;
        off();
      };
    },

    watchDoc<T>(docPath: string, cb: (doc: T | null) => void): () => void {
      checkDoc(docPath);
      let live = true;
      const off = fs.onSnapshot(
        fs.doc(db, docPath),
        (snap) => {
          if (live) cb(snap.exists() ? (decodeValue(fs, snap.data()) as T) : null);
        },
        (e) => {
          console.warn(`Firestore watch on ${docPath} stopped:`, e.code);
          // Refused by the rules (a signed-in non-member's users/{uid}): answer null so
          // ServicesProvider becomes ready and the gate can show the invite step.
          if (live && e.code === 'permission-denied') cb(null);
        },
      );
      return () => {
        live = false;
        off();
      };
    },

    async put<T extends { id: string }>(colPath: string, doc: T, o?: WriteOptions): Promise<void> {
      checkCol(colPath);
      if (typeof doc.id !== 'string' || doc.id === '' || doc.id.includes('/')) {
        throw new StoreError('invalid-argument', 'put needs a document with an id');
      }
      const path = `${colPath}/${doc.id}`;
      const data = encodeValue(fs, doc) as FS.DocumentData;
      await writeWith(o, () => fs.setDoc(fs.doc(db, path), data), path);
    },

    async set(docPath: string, doc: object): Promise<void> {
      checkDoc(docPath);
      const data = encodeValue(fs, doc) as FS.DocumentData;
      await settle(() => fs.setDoc(fs.doc(db, docPath), data), docPath);
    },

    async patch(docPath: string, fields: Record<string, unknown>): Promise<void> {
      checkDoc(docPath);
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) data[k] = v === undefined ? fs.deleteField() : encodeValue(fs, v);
      await settle(() => fs.updateDoc(fs.doc(db, docPath), data as FS.UpdateData<FS.DocumentData>), docPath);
    },

    async remove(docPath: string, o?: WriteOptions): Promise<void> {
      checkDoc(docPath);
      await writeWith(o, () => fs.deleteDoc(fs.doc(db, docPath)), docPath);
    },

    async count(colPath: string, q?: Query, o?: ReadOptions): Promise<number> {
      checkCol(colPath);
      const plan = planQuery(q);
      if (plan.client) return (await store.list(colPath, q, o)).length;
      const fq = build(fs.collection(db, colPath), plan);
      try {
        const snap = await fs.getCountFromServer(fq);
        return snap.data().count;
      } catch (e) {
        // Offline: count what this phone has cached, unless the caller needs the server's answer.
        if (codeOf(e) === 'unavailable' && !server(o)) return read(async () => (await fs.getDocsFromCache(fq)).size);
        throw mapError(e);
      }
    },

    async listGroup<T>(group: 'likes' | 'comments', q?: Query, o?: ReadOptions): Promise<(T & { _path: string })[]> {
      const plan = planQuery(groupQuery(q), true);
      const snap = await getDocs(build(fs.collectionGroup(db, group), plan), o);
      return finishRows(rowsOf(snap), plan).map((r) => ({ ...(r.doc as T), _path: r.path }));
    },

    pendingWrites(): number {
      return pending;
    },
  };

  return store;
}
