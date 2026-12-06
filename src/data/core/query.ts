// Query evaluation in memory, with Firestore's semantics where they matter:
// a where or orderBy on a field drops documents that lack it; ties are broken by document id.

import type { Query } from './store';

/** Reads a field, with dots for nested fields ('contact.whatsapp'). */
export function readField(doc: unknown, field: string): unknown {
  let cur: unknown = doc;
  for (const part of field.split('.')) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (Array.isArray(a) || Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Orders numbers by value and strings by code unit, the way Firestore does within one type. */
export function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  // Different types: null < boolean < number < string, roughly Firestore's type order.
  const rank = (v: unknown) => (v === null ? 0 : typeof v === 'boolean' ? 1 : typeof v === 'number' ? 2 : typeof v === 'string' ? 3 : 4);
  return rank(a) - rank(b);
}

function comparable(a: unknown, b: unknown): boolean {
  return (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string');
}

export type Row = { id: string; doc: Record<string, unknown> };

export function matches(doc: Record<string, unknown>, q: Query | undefined): boolean {
  for (const [field, op, value] of q?.where ?? []) {
    const v = readField(doc, field);
    if (v === undefined) return false;
    switch (op) {
      case '==':
        if (!equal(v, value)) return false;
        break;
      case 'in':
        if (!Array.isArray(value) || !value.some((x) => equal(v, x))) return false;
        break;
      case 'array-contains':
        if (!Array.isArray(v) || !v.some((x) => equal(x, value))) return false;
        break;
      case '>=':
        if (!comparable(v, value) || compare(v, value) < 0) return false;
        break;
      case '<=':
        if (!comparable(v, value) || compare(v, value) > 0) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

/** Applies where, orderBy, after and limit to the rows of one collection. */
export function runQuery<R extends Row>(rows: R[], q: Query | undefined): R[] {
  let out = rows.filter((r) => matches(r.doc, q));
  const order = q?.orderBy;
  if (order) {
    const [field, dir] = order;
    const sign = dir === 'desc' ? -1 : 1;
    out = out.filter((r) => readField(r.doc, field) !== undefined);
    // Ties go by document id in the same direction, as Firestore's implicit order by __name__ does.
    out.sort((a, b) => sign * (compare(readField(a.doc, field), readField(b.doc, field)) || compare(a.id, b.id)));
    if (q?.after !== undefined) {
      const after = q.after;
      out = out.filter((r) => sign * compare(readField(r.doc, field), after) > 0);
    }
  } else {
    out.sort((a, b) => compare(a.id, b.id));
    if (q?.after !== undefined) {
      const after = q.after;
      out = out.filter((r) => compare(r.id, after) > 0);
    }
  }
  if (q?.limit !== undefined) out = out.slice(0, Math.max(0, q.limit));
  return out;
}
