// Reads and writes behind the Shop screens. Each takes the small services it needs, so tests pass fakes.
import { paths } from '../../data/core/paths';
import { hasCode, type Auth, type Store } from '../../data/core/store';
import { newId } from '../../domain/ids';
import type { Enquiry, Listing, Ms, Post, Seller } from '../../domain/types';
import { buildEnquiry, buildListingReport, enquiryRefPatch, type Ref } from './docs';

export type ShopServices = { store: Store; uid: string | null; clock: { now(): Ms }; auth: Pick<Auth, 'user'> };

export const listingDoc = (id: string) => `${paths.listings}/${id}`;

/** The listing, or null when it is missing or the read is refused (a hidden listing). */
export async function readListing(store: Store, id: string): Promise<Listing | null> {
  try {
    return await store.get<Listing>(listingDoc(id));
  } catch {
    return null;
  }
}

/** The seller's profile, or null when it is missing or the read is refused. */
export async function readSeller(store: Store, uid: string): Promise<Seller | null> {
  try {
    return await store.get<Seller>(paths.seller(uid));
  } catch {
    return null;
  }
}

/**
 * Keeps a ref from the address only when it is someone else's post that exists and was written by the
 * named author; the rules compare `ref.by` with the post's `by`. Any refused or missing read drops it.
 */
export async function checkRef(s: Pick<ShopServices, 'store' | 'uid'>, ref: Ref | null): Promise<Ref | null> {
  if (!ref || !s.uid || ref.by === s.uid) return null;
  try {
    const post = await s.store.get<Post>(paths.post(ref.postId));
    return post && post.by === ref.by ? ref : null;
  } catch {
    return null;
  }
}

export const enquiryDoc = (id: string) => `${paths.enquiries}/${id}`;

/** The buyer's own enquiry, or null when it is missing or the read is refused (the rules refuse a missing one). */
async function readOwnEnquiry(store: Store, id: string, buyer: string): Promise<Enquiry | null> {
  try {
    const e = await store.get<Enquiry>(enquiryDoc(id));
    return e && e.buyer === buyer ? e : null;
  } catch {
    return null;
  }
}

/**
 * Writes the day's Enquiry for this buyer and listing (one per buyer, listing and day; enquiries are
 * create-only). When the create is refused:
 *   - the day's enquiry exists without a ref and this contact comes from a post: the ref is added to it
 *     (the one update the rules let the buyer make) and it resolves 'referred';
 *   - the day's enquiry exists and there is nothing to add: a same-day repeat, 'already';
 *   - there is no enquiry of the day: the refusal had another cause (a Google account with no name, a
 *     referring post deleted after the page loaded), so it rejects with the refusal.
 * A refused ref update rejects too. Never awaited by the tap: a write without `confirm` queues offline
 * and the link goes on at once.
 */
export async function recordEnquiry(
  s: ShopServices,
  listing: Pick<Listing, 'id' | 'seller'>,
  ref: Ref | null,
): Promise<'recorded' | 'referred' | 'already'> {
  if (!s.uid) throw new Error('Sign in to contact a seller');
  const now = s.clock.now();
  const e = buildEnquiry({ listing, buyer: s.uid, buyerName: s.auth.user()?.displayName ?? '', now, ref: ref && ref.by !== s.uid ? ref : null });
  try {
    await s.store.put(paths.enquiries, e);
    return 'recorded';
  } catch (err) {
    if (!hasCode(err, 'permission-denied')) throw err;
    const day = await readOwnEnquiry(s.store, e.id, s.uid);
    if (!day) throw err;
    if (!e.ref || day.ref) return 'already';
    await s.store.patch(enquiryDoc(e.id), enquiryRefPatch(e.ref));
    return 'referred';
  }
}

/** Sends a report on the listing to the admin's queue. */
export async function reportListing(s: Pick<ShopServices, 'store' | 'uid' | 'clock'>, listingId: string, reason: string): Promise<void> {
  if (!s.uid) throw new Error('Sign in to report');
  const r = buildListingReport({ id: newId(), by: s.uid, listingId, reason, now: s.clock.now() });
  if (!r.reason) throw new Error('Say what is wrong');
  await s.store.put(paths.reports, r);
}
