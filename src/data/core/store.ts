// The Store, Auth and Photos interfaces from CLAUDE.md ("Contracts between slices").
// Paths are slash strings; a collection path has an odd number of parts, a document path an even number.

import type { Photo } from '../../domain/types';

export type WhereOp = '==' | 'in' | 'array-contains' | '>=' | '<=';

/**
 * `after` is a cursor on the `orderBy` field: rows start after the row with that value
 * (Firestore's `startAfter(value)`). Without `orderBy` it applies to the document id.
 */
export type Query = {
  where?: [string, WhereOp, unknown][];
  orderBy?: [string, 'asc' | 'desc'];
  limit?: number;
  after?: unknown;
};

export interface Store {
  get<T>(docPath: string): Promise<T | null>;
  list<T>(colPath: string, q?: Query): Promise<T[]>;
  /** Calls back once at once and again after every change to the collection. Returns the unsubscribe. */
  watch<T>(colPath: string, q: Query | undefined, cb: (rows: T[]) => void): () => void;
  /** Whole document at colPath/doc.id. */
  put<T extends { id: string }>(colPath: string, doc: T): Promise<void>;
  /** For ids that are not in the doc (users/{uid}, likes/{uid}). */
  set(docPath: string, doc: object): Promise<void>;
  /** Changes the named fields of an existing document; rejects with code 'not-found' when it is missing. */
  patch(docPath: string, fields: Record<string, unknown>): Promise<void>;
  remove(docPath: string): Promise<void>;
  count(colPath: string, q?: Query): Promise<number>;
  /** Only for a user's own documents (export, delete). */
  listGroup<T>(group: 'likes' | 'comments', q?: Query): Promise<(T & { _path: string })[]>;
  /**
   * Optional: one document, live. Calls back once at once and after every change to it.
   * `useDoc` uses it when present and otherwise reads the document once.
   */
  watchDoc?<T>(docPath: string, cb: (doc: T | null) => void): () => void;
}

export type AuthUser = { uid: string; displayName: string; photoUrl?: string };

export interface Auth {
  user(): AuthUser | null;
  onChange(cb: () => void): () => void;
  /** Google */
  signIn(): Promise<void>;
  /** Shown only when AUTH_EMAIL is on. */
  signInWithEmail(email: string, password: string, mode: 'sign-in' | 'create'): Promise<void>;
  signOut(): Promise<void>;
  idToken(): Promise<string | null>;
  /** Deletes the sign-in record; rejects with code 'requires-recent-login' when the session is old. */
  deleteAccount(): Promise<void>;
}

export interface Photos {
  save(file: Blob, kind: Photo['kind'], visibility: Photo['visibility']): Promise<{ photoId: string; thumb: string }>;
  url(photoId: string): Promise<string>;
  remove(photoId: string): Promise<void>;
  forVision(file: Blob): Promise<{ mediaType: 'image/jpeg'; data: string }>;
}

export type StoreErrorCode = 'permission-denied' | 'not-found' | 'invalid-argument' | 'requires-recent-login';

/** The error shape both adapters reject with: check `code`. */
export class StoreError extends Error {
  readonly code: StoreErrorCode;
  constructor(code: StoreErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'StoreError';
    this.code = code;
  }
}

/** True when the error carries the given code (works for StoreError and for any error with a `code`). */
export function hasCode(e: unknown, code: StoreErrorCode): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === code;
}

export function isDocPath(path: string): boolean {
  const parts = path.split('/');
  return parts.length % 2 === 0 && parts.every((p) => p.length > 0);
}

export function isColPath(path: string): boolean {
  const parts = path.split('/');
  return parts.length % 2 === 1 && parts.every((p) => p.length > 0);
}
