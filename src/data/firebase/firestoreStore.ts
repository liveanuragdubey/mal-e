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
import { isColPath, isDocPath, StoreError, type Query, type Store, type WhereOp } from '../core/store';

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
};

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

const MAPPED = new Set(['permission-denied', 'not-found', 'invalid-argument']);

/** Firestore errors with a code the app checks become StoreErrors with the same code. */
export function mapError(e: unknown): unknown {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && MAPPED.has(code)) {
    return new StoreError(code as 'permission-denied' | 'not-found' | 'invalid-argument', (e as { message?: string }).message);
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
} {
  const online = opts.online ?? defaultOnline;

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

  /** Waits for the server unless the phone is offline, where the write is queued and resolves at once. */
  async function settle(p: Promise<void>, path: string): Promise<void> {
    if (!online()) {
      p.catch((e: unknown) => console.warn(`Firestore write at ${path} failed later:`, codeOf(e) ?? e));
      return;
    }
    try {
      await p;
    } catch (e) {
      throw mapError(e);
    }
  }

  async function read<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      throw mapError(e);
    }
  }

  function groupQuery(q: Query | undefined): Query | undefined {
    const uid = opts.uid?.() ?? null;
    if (!uid || (q?.where ?? []).some(([f]) => f === 'by')) return q;
    return { ...q, where: [['by', '==', uid], ...(q?.where ?? [])] };
  }

  const store = {
    async get<T>(docPath: string): Promise<T | null> {
      checkDoc(docPath);
      const snap = await read(() => fs.getDoc(fs.doc(db, docPath)));
      return snap.exists() ? (decodeValue(fs, snap.data()) as T) : null;
    },

    async list<T>(colPath: string, q?: Query): Promise<T[]> {
      checkCol(colPath);
      const plan = planQuery(q);
      const snap = await read(() => fs.getDocs(build(fs.collection(db, colPath), plan)));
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

    async put<T extends { id: string }>(colPath: string, doc: T): Promise<void> {
      checkCol(colPath);
      if (typeof doc.id !== 'string' || doc.id === '' || doc.id.includes('/')) {
        throw new StoreError('invalid-argument', 'put needs a document with an id');
      }
      const path = `${colPath}/${doc.id}`;
      await settle(fs.setDoc(fs.doc(db, path), encodeValue(fs, doc) as FS.DocumentData), path);
    },

    async set(docPath: string, doc: object): Promise<void> {
      checkDoc(docPath);
      await settle(fs.setDoc(fs.doc(db, docPath), encodeValue(fs, doc) as FS.DocumentData), docPath);
    },

    async patch(docPath: string, fields: Record<string, unknown>): Promise<void> {
      checkDoc(docPath);
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) data[k] = v === undefined ? fs.deleteField() : encodeValue(fs, v);
      await settle(fs.updateDoc(fs.doc(db, docPath), data as FS.UpdateData<FS.DocumentData>), docPath);
    },

    async remove(docPath: string): Promise<void> {
      checkDoc(docPath);
      await settle(fs.deleteDoc(fs.doc(db, docPath)), docPath);
    },

    async count(colPath: string, q?: Query): Promise<number> {
      checkCol(colPath);
      const plan = planQuery(q);
      if (plan.client) return (await store.list(colPath, q)).length;
      const fq = build(fs.collection(db, colPath), plan);
      try {
        const snap = await fs.getCountFromServer(fq);
        return snap.data().count;
      } catch (e) {
        // Offline: count what this phone has cached.
        if (codeOf(e) === 'unavailable') return read(async () => (await fs.getDocsFromCache(fq)).size);
        throw mapError(e);
      }
    },

    async listGroup<T>(group: 'likes' | 'comments', q?: Query): Promise<(T & { _path: string })[]> {
      const plan = planQuery(groupQuery(q), true);
      const snap = await read(() => fs.getDocs(build(fs.collectionGroup(db, group), plan)));
      return finishRows(rowsOf(snap), plan).map((r) => ({ ...(r.doc as T), _path: r.path }));
    },
  };

  return store;
}
