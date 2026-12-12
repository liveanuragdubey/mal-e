// The admin's feedback inbox (s61, R-55): what it reads and every check on what it reads. A port of
// Orenda's inbox source (src/ui/inbox/source.ts there) onto Mal-E's Store. Nothing a message says about
// itself is trusted as it is: every field is coerced to its kind, a file is saved under a name and type
// from the allowed list (savedFile), and a file's chunks must add up to exactly the bytes the message
// names before anything is handed to the browser.
// Reads only: the inbox never writes, and nothing of a message goes to analytics or the console.

import { CHUNK_BYTES, MAX_TOTAL_BYTES, savedFile, type FeedbackMessage } from '../core';
import { paths } from '../../data/core/paths';
import type { ReadOptions, Store } from '../../data/core/store';

/** Messages a read brings; "Show more" raises the limit by this much and reads again. */
export const PAGE_SIZE = 25;
/** The most one attachment can be (MAX_TOTAL_BYTES), and the most chunks it can have. */
export const MAX_FILE_BYTES = MAX_TOTAL_BYTES;
export const MAX_FILE_CHUNKS = 5;

const SERVER: ReadOptions = { source: 'server' };

export interface InboxFile {
  name: string;
  type: string;
  bytes: number;
  chunks: number;
}

/** One message as the inbox shows it: every field its own kind, whatever was stored. */
export interface InboxItem {
  id: string;
  sentAtMs: number;
  senderUid: string;
  senderName: string;
  senderEmail: string;
  /** Whether Firebase had verified the address. False when the message does not say. */
  senderEmailVerified: boolean;
  appVersion: string;
  userAgent: string;
  subject: string;
  text: string;
  docJson: string;
  files: InboxFile[];
}

/** The stored file cannot be read, whatever is tried again. */
export class UnreadableFile extends Error {
  constructor(why: string) {
    super(`unreadable file: ${why}`);
    this.name = 'UnreadableFile';
  }
}

/**
 * Milliseconds from a stored `sentAt`: a number (the local and demo store), `{ seconds, nanoseconds }`
 * (a Firestore timestamp after the adapter's decodeValue), or anything with `toMillis()` (a Timestamp
 * as the SDK gives it). 0 when it is none of these.
 */
export function sentAtMs(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  if (!v || typeof v !== 'object') return 0;
  const o = v as { toMillis?: unknown; seconds?: unknown; nanoseconds?: unknown };
  if (typeof o.toMillis === 'function') {
    try {
      const ms = Number((o.toMillis as () => unknown).call(v));
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    } catch {
      return 0;
    }
  }
  if (typeof o.seconds === 'number' && Number.isFinite(o.seconds)) {
    const nanos = typeof o.nanoseconds === 'number' && Number.isFinite(o.nanoseconds) ? o.nanoseconds : 0;
    const ms = o.seconds * 1000 + Math.floor(nanos / 1_000_000);
    return ms > 0 ? ms : 0;
  }
  return 0;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const int = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** A stored message as the inbox shows it, or null when it has no usable id. */
export function itemOf(raw: unknown): InboxItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const id = str(d.id);
  if (!id) return null;
  const files = (Array.isArray(d.files) ? d.files : []).map((f): InboxFile => {
    const m = f && typeof f === 'object' ? (f as Record<string, unknown>) : {};
    return { name: str(m.name), type: str(m.type), bytes: int(m.bytes), chunks: int(m.chunks) };
  });
  return {
    id,
    sentAtMs: sentAtMs(d.sentAt),
    senderUid: str(d.senderUid),
    senderName: str(d.senderName),
    senderEmail: str(d.senderEmail),
    senderEmailVerified: d.senderEmailVerified === true,
    appVersion: str(d.appVersion),
    userAgent: str(d.userAgent),
    subject: str(d.subject),
    text: str(d.text),
    docJson: str(d.docJson),
    files,
  };
}

/**
 * True when a stored file's numbers can be right: 1 byte to 3 MiB, 1 to 5 chunks, and as many chunks
 * as 700 KiB pieces of its bytes. Checked before anything is read, so a bad message costs no reads.
 */
export function fileShapeOk(f: InboxFile): boolean {
  return (
    Number.isSafeInteger(f.bytes) &&
    Number.isSafeInteger(f.chunks) &&
    f.bytes >= 1 &&
    f.bytes <= MAX_FILE_BYTES &&
    f.chunks >= 1 &&
    f.chunks <= MAX_FILE_CHUNKS &&
    f.chunks === Math.ceil(f.bytes / CHUNK_BYTES)
  );
}

/** How a stored file is saved and shown: name and type from the allowed list, never as stored. */
export function shownFile(f: Pick<InboxFile, 'name' | 'type'>): { name: string; type: string } {
  return savedFile(f.name, f.type);
}

/** A chunk's data as bytes: the adapter gives a Uint8Array; a Firestore Bytes has toUint8Array(). */
export function chunkBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data && typeof data === 'object' && typeof (data as { toUint8Array?: unknown }).toUint8Array === 'function') {
    const out = (data as { toUint8Array(): unknown }).toUint8Array();
    return out instanceof Uint8Array ? out : null;
  }
  return null;
}

/** Newest first. Ties keep the order the store gave. */
function newestFirst(items: InboxItem[]): InboxItem[] {
  return items
    .map((it, k) => ({ it, k }))
    .sort((a, b) => b.it.sentAtMs - a.it.sentAtMs || a.k - b.k)
    .map((x) => x.it);
}

export type InboxPage = { items: InboxItem[]; more: boolean };

/**
 * The newest `limit` messages, from the server. One more than asked tells whether there are more. A
 * cursor on a timestamp does not survive the adapter's decodeValue, so a longer list is a new read with
 * a higher limit. Throws when the store refuses or cannot reach the server.
 */
export async function readInbox(store: Store, limit: number): Promise<InboxPage> {
  const rows = await store.list<unknown>(paths.feedback, { orderBy: ['sentAt', 'desc'], limit: limit + 1 }, SERVER);
  const items = newestFirst(rows.map(itemOf).filter((i): i is InboxItem => i !== null));
  return { items: items.slice(0, limit), more: items.length > limit };
}

/** One message by its id, from the server; null when it is not there. */
export async function readMessage(store: Store, id: string): Promise<InboxItem | null> {
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) return null;
  return itemOf(await store.get<FeedbackMessage>(paths.feedbackMessage(id), SERVER));
}

/**
 * One attachment: its chunks read one by one (ids `${fileIndex}-${chunk}`, from the message's files
 * list; the sub-collection is never listed) and joined. Throws UnreadableFile when the stored file
 * cannot be right (numbers out of range or in disagreement, a chunk missing or without bytes, the
 * joined size wrong), and the store's own error when it refused or could not reach the server.
 */
export async function readFile(store: Store, id: string, fileIndex: number, file: InboxFile): Promise<Uint8Array> {
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) throw new UnreadableFile('id');
  if (!Number.isSafeInteger(fileIndex) || fileIndex < 0) throw new UnreadableFile('index');
  if (!fileShapeOk(file)) throw new UnreadableFile('numbers');
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let c = 0; c < file.chunks; c++) {
    const doc = await store.get<{ data?: unknown }>(`${paths.feedbackFiles(id)}/${fileIndex}-${c}`, SERVER);
    if (!doc) throw new UnreadableFile('chunk missing');
    const data = chunkBytes(doc.data);
    if (!data) throw new UnreadableFile('chunk without data');
    total += data.length;
    if (total > file.bytes) throw new UnreadableFile('size');
    parts.push(data);
  }
  if (total !== file.bytes) throw new UnreadableFile('size');
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * The words of a stored editor document, for a message whose plain text is empty. Only `text` strings
 * are taken, a block ends a line, and nothing else of the document is used: no mark, link or attribute.
 */
export function textOfDoc(docJson: string): string {
  if (!docJson) return '';
  let doc: unknown;
  try {
    doc = JSON.parse(docJson);
  } catch {
    return '';
  }
  const lines: string[] = [];
  let line = '';
  let budget = 5000;
  const walk = (n: unknown, depth: number) => {
    if (!n || typeof n !== 'object' || depth > 40 || budget-- <= 0) return;
    const node = n as { type?: unknown; text?: unknown; content?: unknown };
    if (node.type === 'text' && typeof node.text === 'string') line += node.text;
    else if (node.type === 'hardBreak') line += '\n';
    if (Array.isArray(node.content)) for (const c of node.content) walk(c, depth + 1);
    if (node.type === 'paragraph' || node.type === 'heading') {
      lines.push(line);
      line = '';
    }
  };
  walk(doc, 0);
  if (line) lines.push(line);
  return lines.join('\n').trim();
}
