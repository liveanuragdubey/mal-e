// Which files the feedback page may send, decided by their bytes.
// Shared by the server (which decides) and the page (which checks early). No Node-only APIs here.

/** The only types that reach the admin. The page turns HEIC photos into JPEG first. */
export const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'] as const;
export type AllowedType = (typeof ALLOWED_TYPES)[number];

/** The extension every verified type gets in the mail and in the store. firestore.rules extensionOf holds the same list. */
export const EXTENSION: Record<AllowedType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

/** Bytes needed to tell the binary types apart. */
export const MAGIC_BYTES = 12;

export function isAllowedType(type: string): type is AllowedType {
  return (ALLOWED_TYPES as readonly string[]).includes(type);
}

const starts = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The binary type its first bytes show, or null. Text has no signature: see isText. */
export function magicType(b: Uint8Array): AllowedType | null {
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(b, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (starts(b, ascii('GIF8'))) return 'image/gif';
  if (starts(b, ascii('RIFF')) && starts(b, ascii('WEBP'), 8)) return 'image/webp';
  if (starts(b, ascii('%PDF-'))) return 'application/pdf';
  return null;
}

/** Valid UTF-8 with no NUL character. */
export function isText(b: Uint8Array): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

/**
 * The type the bytes prove, when it is the type the sender claims; otherwise null.
 * text/plain needs every byte (valid UTF-8, no NUL); the others need only the first MAGIC_BYTES.
 */
export function verifiedType(claimed: string, b: Uint8Array): AllowedType | null {
  const t = claimed.toLowerCase();
  if (!isAllowedType(t)) return null;
  if (t === 'text/plain') return isText(b) ? t : null;
  return magicType(b) === t ? t : null;
}

// Control characters (C0, DEL, C1) and the bidirectional marks and overrides that can hide an extension.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩"<>:*?|]/g;
export const MAX_NAME_BASE = 80;

/** The cleaned stem of a name: its last path part, no unsafe characters, no extension, at most 80 characters. */
function cleanStem(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? '';
  const clean = last.replace(UNSAFE, '').trim();
  const dot = clean.lastIndexOf('.');
  const base = (dot > 0 ? clean.slice(0, dot) : clean).replace(/^[.\s]+|[.\s]+$/g, '');
  return [...base].slice(0, MAX_NAME_BASE).join('').trim();
}

/** The name the admin sees: the cleaned base of the sender's name plus the extension of the verified type. */
export function safeFileName(name: string, type: AllowedType): string {
  return `${cleanStem(name) || 'attachment'}.${EXTENSION[type]}`;
}

/** What a file is saved as when its type is not on the list. */
export const UNKNOWN_TYPE = 'application/octet-stream';
export const UNKNOWN_EXTENSION = 'bin';

/**
 * How a stored attachment is saved on the admin's phone: the type and the extension come from the
 * allowed list keyed by the stored type, anything else is application/octet-stream and .bin, and the
 * stored name keeps only its cleaned stem. The stored name and type are never trusted as they are.
 */
export function savedFile(name: unknown, type: unknown): { name: string; type: string } {
  const t = typeof type === 'string' ? type : '';
  const stem = cleanStem(typeof name === 'string' ? name : '') || 'attachment';
  return isAllowedType(t) ? { name: `${stem}.${EXTENSION[t]}`, type: t } : { name: `${stem}.${UNKNOWN_EXTENSION}`, type: UNKNOWN_TYPE };
}
