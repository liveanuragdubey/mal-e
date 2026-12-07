// Test helper only (imported by *.test.ts): an in-memory stand-in for the parts of `firebase/firestore`
// the adapter uses. It records every query it is given and answers with Firestore's own ordering
// rules, which differ from the local store's in two places the adapter has to handle:
// - with no orderBy, an inequality filter orders by the inequality field first;
// - a collection group orders by full document path.
// It also refuses what Firestore refuses: `undefined` values and raw Uint8Array values.
// s36: `state.offline` makes reads answer from "the cache" (metadata.fromCache true, *FromServer and the
// count reject as unavailable); `state.holdWrites` applies writes locally at once and answers them only
// when `release()` (or `fail(code)`) is called, as a server on a weak connection would.

import { compare, readField } from '../core/query';

export const DOC_ID = { __docId: true } as const;
export const DELETE = { __delete: true } as const;

export class FakeBytes {
  private readonly b: Uint8Array;
  private constructor(b: Uint8Array) {
    this.b = b;
  }
  static fromUint8Array(u: Uint8Array): FakeBytes {
    return new FakeBytes(new Uint8Array(u));
  }
  toUint8Array(): Uint8Array {
    return new Uint8Array(this.b);
  }
}

type Con =
  | { type: 'where'; field: string; op: string; value: unknown }
  | { type: 'orderBy'; field: string | typeof DOC_ID; dir: 'asc' | 'desc' }
  | { type: 'startAfter'; values: unknown[] }
  | { type: 'limit'; n: number };

export type FakeQuery = { type: 'query'; group: boolean; path: string; cons: Con[] };
export type FakeDocRef = { type: 'doc'; path: string; id: string };

class FakeError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Data = Record<string, unknown>;

function clone(v: unknown): unknown {
  if (v === null || typeof v !== 'object' || v instanceof FakeBytes) return v;
  if (Array.isArray(v)) return v.map(clone);
  const out: Data = {};
  for (const [k, x] of Object.entries(v as Data)) out[k] = clone(x);
  return out;
}

function validate(v: unknown, at: string): void {
  if (v === undefined) throw new FakeError('invalid-argument', `Unsupported field value: undefined (${at})`);
  if (v === null || typeof v !== 'object' || v instanceof FakeBytes || v === DELETE) return;
  if (ArrayBuffer.isView(v)) throw new FakeError('invalid-argument', `Unsupported field value: a custom Uint8Array object (${at})`);
  if (Array.isArray(v)) return v.forEach((x, i) => validate(x, `${at}[${i}]`));
  for (const [k, x] of Object.entries(v as Data)) validate(x, `${at}.${k}`);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export type FakeOptions = {
  /** Return true to refuse with permission-denied, as the rules would. */
  refuse?: (op: 'read' | 'write', path: string, exists: boolean) => boolean;
};

export function createFakeFirestore(opts: FakeOptions = {}) {
  const docs = new Map<string, Data>();
  const calls: { fn: string; arg?: unknown }[] = [];
  const listeners = new Set<() => void>();
  const db = { fake: true };
  const state = { offline: false, hangWrites: false, holdWrites: false };
  /** Writes waiting for the server's answer while holdWrites is on. */
  const held: { resolve: () => void; reject: (e: unknown) => void }[] = [];

  const parentOf = (p: string) => p.split('/').slice(0, -1).join('/');
  const idOf = (p: string) => p.split('/').pop() ?? '';

  function refuse(op: 'read' | 'write', path: string): void {
    if (opts.refuse?.(op, path, docs.has(path))) throw new FakeError('permission-denied', `Missing or insufficient permissions (${path})`);
  }

  function run(q: FakeQuery): { id: string; path: string; data: Data }[] {
    let rows = [...docs.entries()]
      .filter(([p]) => (q.group ? p.split('/').slice(-2, -1)[0] === q.path : parentOf(p) === q.path))
      .map(([path, data]) => ({ id: idOf(path), path, data }));
    const wheres = q.cons.filter((c): c is Extract<Con, { type: 'where' }> => c.type === 'where');
    for (const w of wheres) {
      rows = rows.filter((r) => {
        const v = readField(r.data, w.field);
        if (v === undefined) return false;
        switch (w.op) {
          case '==':
            return same(v, w.value);
          case 'in':
            return Array.isArray(w.value) && w.value.some((x) => same(v, x));
          case 'array-contains':
            return Array.isArray(v) && v.some((x) => same(x, w.value));
          case '>=':
            return typeof v === typeof w.value && compare(v, w.value) >= 0;
          case '<=':
            return typeof v === typeof w.value && compare(v, w.value) <= 0;
          default:
            throw new FakeError('invalid-argument', `op ${w.op}`);
        }
      });
    }
    let orders = q.cons.filter((c): c is Extract<Con, { type: 'orderBy' }> => c.type === 'orderBy');
    if (orders.length === 0) {
      // Firestore's implicit order: inequality fields first, ascending.
      const ineq = [...new Set(wheres.filter((w) => w.op === '>=' || w.op === '<=').map((w) => w.field))].sort();
      orders = ineq.map((field) => ({ type: 'orderBy', field, dir: 'asc' }));
    }
    const val = (r: { id: string; data: Data }, f: string | typeof DOC_ID) => (f === DOC_ID ? r.id : readField(r.data, f as string));
    rows = rows.filter((r) => orders.every((o) => val(r, o.field) !== undefined));
    const lastDir = orders.length ? orders[orders.length - 1]!.dir : 'asc';
    rows.sort((a, b) => {
      for (const o of orders) {
        const c = compare(val(a, o.field), val(b, o.field));
        if (c) return o.dir === 'desc' ? -c : c;
      }
      const c = compare(a.path, b.path); // __name__: the full path
      return lastDir === 'desc' ? -c : c;
    });
    const cursor = q.cons.find((c): c is Extract<Con, { type: 'startAfter' }> => c.type === 'startAfter');
    if (cursor) {
      const o = orders[0];
      if (!o) throw new FakeError('invalid-argument', 'startAfter needs an orderBy');
      const sign = o.dir === 'desc' ? -1 : 1;
      rows = rows.filter((r) => sign * compare(val(r, o.field), cursor.values[0]) > 0);
    }
    const lim = q.cons.find((c): c is Extract<Con, { type: 'limit' }> => c.type === 'limit');
    if (lim) rows = rows.slice(0, lim.n);
    return rows.map((r) => ({ ...r, data: clone(r.data) as Data }));
  }

  const metadata = () => ({ fromCache: state.offline, hasPendingWrites: held.length > 0 });

  function snapOf(q: FakeQuery) {
    const rows = run(q);
    return {
      metadata: metadata(),
      size: rows.length,
      docs: rows.map((r) => ({ id: r.id, ref: { path: r.path }, data: () => clone(r.data) })),
    };
  }

  function docSnap(path: string) {
    const d = docs.get(path);
    return { id: idOf(path), metadata: metadata(), exists: () => d !== undefined, data: () => (d ? clone(d) : undefined) };
  }

  function changed(): void {
    for (const fn of [...listeners]) fn();
  }

  async function write(path: string, f: () => void): Promise<void> {
    calls.push({ fn: 'write', arg: path });
    refuse('write', path);
    f();
    changed();
    if (state.hangWrites) await new Promise(() => undefined); // offline: the server never answers
    if (state.holdWrites) await new Promise<void>((resolve, reject) => held.push({ resolve, reject }));
  }

  /** The server answers every held write. */
  function release(): void {
    for (const h of held.splice(0)) h.resolve();
  }

  /** The server refuses every held write with this code. */
  function fail(code: string): void {
    for (const h of held.splice(0)) h.reject(new FakeError(code, `refused by the server (${code})`));
  }

  function needServer(): void {
    if (state.offline) throw new FakeError('unavailable', 'Failed to get document from server: the client is offline');
  }

  const api = {
    Bytes: FakeBytes,
    doc: (_db: unknown, path: string): FakeDocRef => ({ type: 'doc', path, id: idOf(path) }),
    collection: (_db: unknown, path: string): FakeQuery => ({ type: 'query', group: false, path, cons: [] }),
    collectionGroup: (_db: unknown, id: string): FakeQuery => ({ type: 'query', group: true, path: id, cons: [] }),
    query: (base: FakeQuery, ...cons: Con[]): FakeQuery => ({ ...base, cons: [...base.cons, ...cons] }),
    where: (field: string, op: string, value: unknown): Con => ({ type: 'where', field, op, value }),
    orderBy: (field: string | typeof DOC_ID, dir: 'asc' | 'desc' = 'asc'): Con => ({ type: 'orderBy', field, dir }),
    startAfter: (...values: unknown[]): Con => ({ type: 'startAfter', values }),
    limit: (n: number): Con => ({ type: 'limit', n }),
    documentId: () => DOC_ID,
    deleteField: () => DELETE,

    async getDoc(ref: FakeDocRef) {
      calls.push({ fn: 'getDoc', arg: ref.path });
      refuse('read', ref.path);
      return docSnap(ref.path);
    },
    async getDocs(q: FakeQuery) {
      calls.push({ fn: 'getDocs', arg: q });
      refuse('read', q.path);
      return snapOf(q);
    },
    async getDocFromServer(ref: FakeDocRef) {
      calls.push({ fn: 'getDocFromServer', arg: ref.path });
      needServer();
      refuse('read', ref.path);
      return docSnap(ref.path);
    },
    async getDocsFromServer(q: FakeQuery) {
      calls.push({ fn: 'getDocsFromServer', arg: q });
      needServer();
      refuse('read', q.path);
      return snapOf(q);
    },
    async getDocsFromCache(q: FakeQuery) {
      calls.push({ fn: 'getDocsFromCache', arg: q });
      return snapOf(q);
    },
    async getCountFromServer(q: FakeQuery) {
      calls.push({ fn: 'getCountFromServer', arg: q });
      if (state.offline) throw new FakeError('unavailable', 'offline');
      refuse('read', q.path);
      const count = run({ ...q }).length;
      return { data: () => ({ count }) };
    },
    setDoc(ref: FakeDocRef, data: Data): Promise<void> {
      return write(ref.path, () => {
        validate(data, ref.path);
        docs.set(ref.path, clone(data) as Data);
      });
    },
    updateDoc(ref: FakeDocRef, data: Data): Promise<void> {
      return write(ref.path, () => {
        validate(data, ref.path);
        const cur = docs.get(ref.path);
        if (!cur) throw new FakeError('not-found', `No document to update: ${ref.path}`);
        const next = clone(cur) as Data;
        for (const [k, v] of Object.entries(data)) {
          const parts = k.split('.');
          let o = next;
          for (const p of parts.slice(0, -1)) {
            if (typeof o[p] !== 'object' || o[p] === null) o[p] = {};
            o = o[p] as Data;
          }
          const last = parts[parts.length - 1]!;
          if (v === DELETE) delete o[last];
          else o[last] = clone(v);
        }
        docs.set(ref.path, next);
      });
    },
    deleteDoc(ref: FakeDocRef): Promise<void> {
      return write(ref.path, () => {
        docs.delete(ref.path);
      });
    },
    onSnapshot(target: FakeQuery | FakeDocRef, next: (snap: unknown) => void, _error?: (e: unknown) => void): () => void {
      calls.push({ fn: 'onSnapshot', arg: target });
      let last: string | null = null;
      const emit = () => {
        const snap = target.type === 'doc' ? docSnap(target.path) : snapOf(target);
        const sig = JSON.stringify(target.type === 'doc' ? (snap as ReturnType<typeof docSnap>).data() ?? null : (snap as ReturnType<typeof snapOf>).docs.map((d) => [d.ref.path, d.data()]));
        if (sig === last) return;
        last = sig;
        next(snap);
      };
      const fn = () => setTimeout(emit, 0);
      listeners.add(fn);
      fn();
      return () => {
        listeners.delete(fn);
      };
    },
  };

  return { api, db, docs, calls, state, held, release, fail };
}
