// My shop's writes and reads. Every document comes from docs.ts. Order rules:
//   - the seller document is saved before any listing write (the rules compare sellerName with it);
//   - Start selling writes sellers/{uid}, then isSeller on the profile;
//   - Delete removes the listing first, then its photo (the pointer goes before the photo);
//   - Stop selling removes every listing (each before its photo), then sellers/{uid}, then isSeller.
import { paths } from '../../data/core/paths';
import { replacePhoto, type Repoint } from '../../data/core/photos';
import type { Photos, Query, Store } from '../../data/core/store';
import { newId } from '../../domain/ids';
import type { Enquiry, Listing, Ms, PhotoSquare, Post, Seller } from '../../domain/types';
import {
  buildListing,
  buildSeller,
  followSellerPatch,
  listingEditPatch,
  photoPatch,
  sellerFlag,
  sellerOffFlag,
  statusPatch,
  type ListingDraft,
  type SellerDraft,
} from './docs';

export type SellerServices = { store: Store; uid: string | null; clock: { now(): Ms } };
export type SellerPhotoServices = SellerServices & { photos: Photos };

function needUid(s: SellerServices): string {
  if (!s.uid) throw new Error('Sign in to sell');
  return s.uid;
}

export const listingPath = (id: string) => `${paths.listings}/${id}`;

/** My listings, newest first (indexed; also returns listings the admin hid). */
export const myListingsQuery = (uid: string): Query => ({ where: [['seller', '==', uid]], orderBy: ['createdAt', 'desc'] });
/** Enquiries for my listings, newest first (indexed). */
export const myEnquiriesQuery = (uid: string): Query => ({ where: [['seller', '==', uid]], orderBy: ['at', 'desc'] });

/** Start selling: the seller document, then isSeller on the profile. */
export async function startSelling(s: SellerServices, draft: SellerDraft): Promise<Seller> {
  const uid = needUid(s);
  const seller = buildSeller(uid, draft, s.clock.now());
  await s.store.set(paths.seller(uid), seller);
  await s.store.patch(paths.user(uid), sellerFlag());
  return seller;
}

/**
 * The Profile tab's save: the whole seller document (first createdAt kept), then each listing whose
 * name or city no longer matches. Returns how many listings were brought in line.
 */
export async function saveSellerProfile(s: SellerServices, before: Seller, draft: SellerDraft): Promise<{ seller: Seller; updated: number }> {
  const uid = needUid(s);
  const seller = buildSeller(uid, draft, before.createdAt);
  await s.store.set(paths.seller(uid), seller);
  if (before.name === seller.name && before.cityId === seller.cityId) return { seller, updated: 0 };
  const mine = await s.store.list<Listing>(paths.listings, myListingsQuery(uid));
  const now = s.clock.now();
  let updated = 0;
  for (const l of mine) {
    const p = followSellerPatch(l, seller, now);
    if (!p) continue;
    await s.store.patch(listingPath(l.id), p);
    updated++;
  }
  return { seller, updated };
}

/**
 * A new listing. With a photo: the photo first, then the listing; if the listing write fails the photo goes.
 * `square` (s62): the part of the photo its small picture shows.
 */
export async function addListing(s: SellerPhotoServices, seller: Seller, draft: ListingDraft, file?: Blob | null, square?: PhotoSquare): Promise<Listing> {
  needUid(s);
  const id = newId();
  const now = s.clock.now();
  buildListing({ id, seller, draft, now }); // checks the draft before a photo is saved
  const photo = file ? (square ? await s.photos.save(file, 'listing', 'members', square) : await s.photos.save(file, 'listing', 'members')) : undefined;
  const listing = buildListing({ id, seller, draft, now, photo });
  try {
    await s.store.put(paths.listings, listing);
  } catch (e) {
    if (photo) await s.photos.remove(photo.photoId).catch(() => undefined);
    throw e;
  }
  return listing;
}

/** Saves an edited listing's fields. */
export async function editListing(s: SellerServices, seller: Seller, listing: Listing, draft: ListingDraft): Promise<void> {
  needUid(s);
  await s.store.patch(listingPath(listing.id), listingEditPatch(seller, draft, s.clock.now()));
}

/** Puts a new photo on a saved listing (or its first one). Rejects with PhotoOldGone when the old one went and the new one did not save. */
export async function changeListingPhoto(s: SellerPhotoServices, listing: Listing, file: Blob, square?: PhotoSquare): Promise<{ photoId: string; thumb: string }> {
  needUid(s);
  const path = listingPath(listing.id);
  const repoint: Repoint = async (saved) => s.store.patch(path, photoPatch(saved, s.clock.now()));
  return replacePhoto(s.photos, listing.photoId, { file, kind: 'listing', visibility: 'members', ...(square ? { square } : {}) }, repoint);
}

/**
 * s62: a new small picture for a saved listing, cut at `square` from its stored photo. Only `thumb` and
 * `updatedAt` change; the photo stays as it is. Returns the new thumb.
 */
export async function changeListingThumb(s: SellerPhotoServices, listing: Pick<Listing, 'id' | 'photoId'>, square: PhotoSquare): Promise<string> {
  needUid(s);
  if (!listing.photoId) throw new Error('This listing has no photo');
  if (!s.photos.rethumb) throw new Error('Photos cannot cut a new small picture here');
  const thumb = await s.photos.rethumb(listing.photoId, square);
  await s.store.patch(listingPath(listing.id), { thumb, updatedAt: s.clock.now() });
  return thumb;
}

/** Takes the photo off a listing: the pointer first, then the photo. */
export async function removeListingPhoto(s: SellerPhotoServices, listing: Listing): Promise<void> {
  needUid(s);
  if (!listing.photoId) return;
  await s.store.patch(listingPath(listing.id), photoPatch(null, s.clock.now()));
  await s.photos.remove(listing.photoId);
}

/** Pause, Resume or Sold. */
export async function setListingStatus(s: SellerServices, listing: Pick<Listing, 'id'>, status: Listing['status']): Promise<void> {
  needUid(s);
  await s.store.patch(listingPath(listing.id), statusPatch(status, s.clock.now()));
}

/** Delete: the listing first, then its photo. Returns false when the photo could not be removed (the listing is gone either way). */
export async function deleteListing(s: SellerPhotoServices, listing: Pick<Listing, 'id' | 'photoId'>): Promise<boolean> {
  needUid(s);
  await s.store.remove(listingPath(listing.id));
  if (!listing.photoId) return true;
  try {
    await s.photos.remove(listing.photoId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop selling: takes the shop down and leaves the garden, posts and account alone. Lists the seller's
 * listings from the server (hidden ones too), removes each (server-confirmed) and then its photo, then
 * `sellers/{uid}` with its name, area and number, then sets `isSeller` false on the profile. A listing
 * or seller removal that fails rejects before the next step, so the seller document never goes while a
 * listing that names it is still up. Resolves with the listings removed and the photos that could not
 * be removed yet (the listings are gone either way).
 */
export async function stopSelling(s: SellerPhotoServices): Promise<{ listings: number; photosLeft: number }> {
  const uid = needUid(s);
  const mine = await s.store.list<Listing>(paths.listings, myListingsQuery(uid), { source: 'server' });
  let photosLeft = 0;
  for (const l of mine) {
    await s.store.remove(listingPath(l.id), { confirm: 'server' });
    if (!l.photoId) continue;
    try {
      await s.photos.remove(l.photoId);
    } catch {
      photosLeft++;
    }
  }
  await s.store.remove(paths.seller(uid), { confirm: 'server' });
  await s.store.patch(paths.user(uid), sellerOffFlag());
  return { listings: mine.length, photosLeft };
}

// ---------- enquiries ----------

/** "via <name>" for each referring post: its byName, or null when the post cannot be read (refused, hidden or gone). */
export async function referrerNames(store: Pick<Store, 'get'>, enquiries: Pick<Enquiry, 'ref'>[]): Promise<Record<string, string | null>> {
  const ids = [...new Set(enquiries.map((e) => e.ref?.postId).filter((x): x is string => !!x))];
  const out: Record<string, string | null> = {};
  await Promise.all(
    ids.map(async (id) => {
      try {
        const p = await store.get<Post>(paths.post(id));
        out[id] = p && typeof p.byName === 'string' && p.byName.trim() ? p.byName : null;
      } catch {
        out[id] = null;
      }
    }),
  );
  return out;
}

export type EnquiryRow = { id: string; buyerName: string; listing: string; at: Ms; via: string | null };

/** The Enquiries tab's rows, newest first. `via` is "via <name>", "via a post", or null with no referrer. */
export function enquiryRows(enquiries: Enquiry[], listings: Pick<Listing, 'id' | 'title'>[], names: Record<string, string | null>): EnquiryRow[] {
  const titles = new Map(listings.map((l) => [l.id, l.title]));
  return [...enquiries]
    .sort((a, b) => b.at - a.at)
    .map((e) => {
      let via: string | null = null;
      if (e.ref) {
        const n = names[e.ref.postId];
        via = n ? `via ${n}` : 'via a post';
      }
      return { id: e.id, buyerName: e.buyerName, listing: titles.get(e.listingId) ?? 'A listing you removed', at: e.at, via };
    });
}
