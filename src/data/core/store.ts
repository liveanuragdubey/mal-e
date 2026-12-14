// The Store, Auth and Photos interfaces from CLAUDE.md ("Contracts between slices").
// Paths are slash strings; a collection path has an odd number of parts, a document path an even number.

import type { Photo, PhotoSquare } from '../../domain/types';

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

/**
 * s36: `{ source: 'server' }` asks for what the server holds. A read that cannot reach the server
 * rejects with code 'unavailable' instead of answering from this phone's cache. The local store
 * has no server and ignores it.
 */
export type ReadOptions = { source?: 'server' };

/**
 * s36: `{ confirm: 'server' }` resolves only once the server has the write. Offline it rejects with
 * code 'unavailable' before anything is queued. Photos use it, because a photo slot is only real once
 * the server holds it. The local store ignores it.
 */
export type WriteOptions = { confirm?: 'server' };

export interface Store {
  get<T>(docPath: string, opts?: ReadOptions): Promise<T | null>;
  list<T>(colPath: string, q?: Query, opts?: ReadOptions): Promise<T[]>;
  /** Calls back once at once and again after every change to the collection. Returns the unsubscribe. */
  watch<T>(colPath: string, q: Query | undefined, cb: (rows: T[]) => void): () => void;
  /** Whole document at colPath/doc.id. */
  put<T extends { id: string }>(colPath: string, doc: T, opts?: WriteOptions): Promise<void>;
  /** For ids that are not in the doc (users/{uid}, likes/{uid}). */
  set(docPath: string, doc: object): Promise<void>;
  /** Changes the named fields of an existing document; rejects with code 'not-found' when it is missing. */
  patch(docPath: string, fields: Record<string, unknown>): Promise<void>;
  remove(docPath: string, opts?: WriteOptions): Promise<void>;
  count(colPath: string, q?: Query, opts?: ReadOptions): Promise<number>;
  /** Only for a user's own documents (export, delete). */
  listGroup<T>(group: 'likes' | 'comments', q?: Query, opts?: ReadOptions): Promise<(T & { _path: string })[]>;
  /**
   * Optional: one document, live. Calls back once at once and after every change to it.
   * `useDoc` uses it when present and otherwise reads the document once.
   */
  watchDoc?<T>(docPath: string, cb: (doc: T | null) => void): () => void;
  /**
   * Optional (s36): how many writes this phone has made that the server has not confirmed yet.
   * A write that waited 10 seconds without an answer resolves as queued and still counts here.
   * The local store has no server and leaves it out.
   */
  pendingWrites?(): number;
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
  /** `square` (wave 26): the part the thumbnail shows; without it, the largest centred square. The photo itself is kept whole. */
  save(file: Blob, kind: Photo['kind'], visibility: Photo['visibility'], square?: PhotoSquare): Promise<{ photoId: string; thumb: string }>;
  url(photoId: string): Promise<string>;
  remove(photoId: string): Promise<void>;
  forVision(file: Blob): Promise<{ mediaType: 'image/jpeg'; data: string }>;
  /**
   * Optional (s36): swaps the photo `oldId` for a new one. Below the cap the new photo is saved on the
   * server before the old one is removed; at the cap the old one is removed first to free its slot.
   * Use `replacePhoto` in photos.ts, which falls back to save then remove for Photos without it.
   * s45: the input may carry `repoint` (`ReplaceInput` in photos.ts). The record is re-pointed to the
   * new photo before the old one is removed; at the cap the pointer is cleared first.
   */
  replace?(oldId: string | null | undefined, input: PhotoInput): Promise<{ photoId: string; thumb: string }>;
  /**
   * Optional (wave 26): a new thumbnail for a stored photo, cut from the whole photo at `square`. It
   * writes nothing: the caller saves the returned data URL on its own record (plant, listing, post).
   */
  rethumb?(photoId: string, square: PhotoSquare): Promise<string>;
}

export type PhotoInput = { file: Blob; kind: Photo['kind']; visibility: Photo['visibility']; square?: PhotoSquare };

/** 'unavailable' (s36): the server could not be reached for a read or write that needs it. */
export type StoreErrorCode = 'permission-denied' | 'not-found' | 'invalid-argument' | 'requires-recent-login' | 'unavailable';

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
