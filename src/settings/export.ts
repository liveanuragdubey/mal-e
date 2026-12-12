// Export my data (R-33): one JSON object with everything that is the person's own, and nothing that
// belongs to another person. Each part is read on its own, so one refused query leaves a note in
// `skipped` and the rest still comes out.
// s36 (data-4): every part is read from the server (`{ source: 'server' }`). This phone's cache rarely
// holds every photo or what other phones wrote, so a part that cannot reach the server refuses the
// whole export with ExportNeedsConnection: a file cut to the cache is never handed over as complete.
import { readAdj, type SeasonAdj } from '../care/engine';
import { sentAtMs } from '../feedback/inbox/source';
import { dayString } from '../domain/dates';
import { paths } from '../data/core/paths';
import { toBase64 } from '../data/core/photos';
import type { Services } from '../data/core/services';
import { hasCode, type Query, type ReadOptions } from '../data/core/store';
import type {
  CareEvent,
  Comment,
  Enquiry,
  HealthRecord,
  Like,
  LightObs,
  Listing,
  Ms,
  Photo,
  PlantEntry,
  PlantRequest,
  Post,
  Profile,
  Report,
  Seller,
  Space,
  Stats,
  Tap,
} from '../domain/types';

export type ExportServices = Pick<Services, 'store' | 'auth' | 'clock'> & { uid?: string | null };

export type ExportedPhoto = Omit<Photo, 'bytes'> & { base64: string };

/** A plant as exported: `waterAdjDays` raw, and beside it the per-season days it packs (see readAdj). */
export type ExportedPlant = PlantEntry & { waterAdjBySeason: SeasonAdj };

/**
 * s61: a message the person sent from Settings > Write to us, without its files' bytes (only each file's
 * name, type and size). `sentAt` is milliseconds, whatever shape the store gave.
 */
export type ExportedFeedback = { id: string; sentAt: Ms; subject: string; text: string; files: { name: string; type: string; bytes: number }[] };

/** The export could not reach the server for at least one part, so no file is made. */
export class ExportNeedsConnection extends Error {
  readonly code = 'ExportNeedsConnection';
  constructor(message = EXPORT_NEEDS_CONNECTION) {
    super(message);
    this.name = 'ExportNeedsConnection';
  }
}

export const EXPORT_NEEDS_CONNECTION = 'Export needs a connection. Try again when you are online.';

/**
 * The file's shape. `version` stays 1 while parts are only added (a reader skips a part it does not
 * know); it goes up only when an existing part changes its meaning or shape. s61 added `feedback`.
 */
export type MalEExport = {
  format: 'mal-e-export';
  version: 1;
  exportedAt: Ms;
  uid: string;
  profile: Profile | null;
  spaces: Space[];
  plants: ExportedPlant[];
  events: CareEvent[];
  observations: LightObs[];
  health: HealthRecord[];
  requests: PlantRequest[];
  reports: Report[];
  posts: Post[];
  comments: (Comment & { postId: string })[];
  likes: (Like & { postId: string })[];
  listings: Listing[];
  seller: Seller | null;
  enquiries: Enquiry[];
  taps: Tap[];
  stats: Stats | null;
  photos: ExportedPhoto[];
  /** s61: the messages the person sent as feedback, without file bytes. */
  feedback: ExportedFeedback[];
  /** Parts that could not be read this time (for example a missing index); try again later. */
  skipped: string[];
};

const by = (field: string, uid: string): Query => ({ where: [[field, '==', uid]] });

/** The post id in a group path: posts/{postId}/comments/{id} or posts/{postId}/likes/{uid}. */
function postIdOf(path: string): string {
  const parts = path.split('/');
  return parts[0] === 'posts' && parts.length >= 2 ? parts[1]! : '';
}

function stripPath<T extends { _path: string }>(row: T): Omit<T, '_path'> & { postId: string } {
  const { _path, ...rest } = row;
  return { ...rest, postId: postIdOf(_path) };
}

function bytesOf(b: unknown): Uint8Array {
  if (b instanceof Uint8Array) return b;
  if (b && typeof b === 'object' && 'toUint8Array' in b && typeof (b as { toUint8Array: unknown }).toUint8Array === 'function') {
    return (b as { toUint8Array(): Uint8Array }).toUint8Array();
  }
  if (Array.isArray(b)) return Uint8Array.from(b as number[]);
  return new Uint8Array(0);
}

const SERVER: ReadOptions = { source: 'server' };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** s61: one of the person's messages as the export carries it. File bytes never come along. */
function feedbackOf(raw: Record<string, unknown>): ExportedFeedback {
  const files = Array.isArray(raw.files) ? raw.files : [];
  return {
    id: text(raw.id),
    sentAt: sentAtMs(raw.sentAt),
    subject: text(raw.subject),
    text: text(raw.text),
    files: files.map((f) => {
      const m = f && typeof f === 'object' ? (f as Record<string, unknown>) : {};
      return { name: text(m.name), type: text(m.type), bytes: count(m.bytes) };
    }),
  };
}

/**
 * Builds the export for the signed-in person from what the server holds. Throws when nobody is signed
 * in, and ExportNeedsConnection when a part cannot reach the server.
 */
export async function buildExport(s: ExportServices): Promise<MalEExport> {
  const uid = s.uid ?? s.auth.user()?.uid ?? null;
  if (!uid) throw new Error('Not signed in');
  const { store } = s;
  const skipped: string[] = [];

  async function part<T>(name: string, fallback: T, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (e) {
      if (hasCode(e, 'unavailable')) throw new ExportNeedsConnection();
      skipped.push(name);
      return fallback;
    }
  }

  const profile = await part('profile', null, () => store.get<Profile>(paths.user(uid), SERVER));
  const spaces = await part('spaces', [], () => store.list<Space>(paths.spaces(uid), undefined, SERVER));
  const plants = await part('plants', [], () => store.list<PlantEntry>(paths.plants(uid), undefined, SERVER));
  const events = await part('events', [], () => store.list<CareEvent>(paths.events(uid), undefined, SERVER));
  const observations = await part('observations', [], () => store.list<LightObs>(paths.observations(uid), undefined, SERVER));
  const health = await part('health', [], () => store.list<HealthRecord>(paths.health(uid), undefined, SERVER));
  const requests = await part('requests', [], () => store.list<PlantRequest>(paths.plantRequests, by('by', uid), SERVER));
  const reports = await part('reports', [], () => store.list<Report>(paths.reports, by('by', uid), SERVER));
  const posts = await part('posts', [], () => store.list<Post>(paths.posts, by('by', uid), SERVER));
  const comments = await part('comments', [], async () =>
    (await store.listGroup<Comment>('comments', by('by', uid), SERVER)).filter((c) => c.by === uid).map(stripPath),
  );
  const likes = await part('likes', [], async () =>
    (await store.listGroup<Like>('likes', by('by', uid), SERVER)).filter((l) => l.by === uid).map(stripPath),
  );
  const listings = await part('listings', [], () => store.list<Listing>(paths.listings, by('seller', uid), SERVER));
  const seller = await part('seller', null, () => store.get<Seller>(paths.seller(uid), SERVER));
  // Only enquiries the person made: an enquiry to them as a seller carries the buyer's name.
  const enquiries = await part('enquiries', [], () => store.list<Enquiry>(paths.enquiries, by('buyer', uid), SERVER));
  const taps = await part('taps', [], () => store.list<Tap>(paths.taps, by('by', uid), SERVER));
  const stats = await part('stats', null, () => store.get<Stats>(paths.stat(uid), SERVER));
  const photos = await part('photos', [], async () => {
    const rows = await store.list<Photo>(paths.photos, by('owner', uid), SERVER);
    return rows
      .filter((p) => p.owner === uid)
      .map(({ bytes, ...rest }): ExportedPhoto => ({ ...rest, base64: toBase64(bytesOf(bytes)) }));
  });
  // s61: the rules let a query on senderUid == the caller read only the caller's messages.
  const feedback = await part('feedback', [], async () => {
    const rows = await store.list<Record<string, unknown>>(paths.feedback, by('senderUid', uid), SERVER);
    return rows.filter((m) => m.senderUid === uid).map(feedbackOf);
  });

  return {
    format: 'mal-e-export',
    version: 1,
    exportedAt: s.clock.now(),
    uid,
    profile,
    spaces,
    plants: plants.map((p): ExportedPlant => ({ ...p, waterAdjBySeason: readAdj(p.waterAdjDays) })),
    events,
    observations,
    health,
    requests: requests.filter((r) => r.by === uid),
    reports: reports.filter((r) => r.by === uid),
    posts: posts.filter((p) => p.by === uid),
    comments,
    likes,
    listings: listings.filter((l) => l.seller === uid),
    seller: seller && seller.uid === uid ? seller : null,
    enquiries: enquiries.filter((e) => e.buyer === uid),
    taps: taps.filter((t) => t.by === uid),
    stats,
    photos,
    feedback,
    skipped,
  };
}

export function exportFileName(now: Ms): string {
  return `mal-e-export-${dayString(now)}.json`;
}

/** Hands the JSON to the browser as a download. */
export function downloadExport(data: MalEExport, now: Ms): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(now);
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
