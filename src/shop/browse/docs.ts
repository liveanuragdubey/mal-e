// The documents the Shop writes, and the links it builds, as pure functions.
// No React and no Firebase here: tests-rules/r2-shop.test.ts imports these same builders, so the
// emulator checks exactly what the screens write.
import { epochDay } from '../../domain/dates';
import type { Enquiry, Listing, Ms, Report, Seller } from '../../domain/types';

export type Ref = { postId: string; by: string };

/** One enquiry per buyer, listing and day: `${listingId}_${buyerUid}_${epochDay}` (UTC days). */
export function enquiryId(listingId: string, buyer: string, now: Ms): string {
  return `${listingId}_${buyer}_${epochDay(now)}`;
}

/**
 * The Enquiry a Contact seller tap writes. `buyerName` must be the token's name (auth.user().displayName),
 * `seller` the listing's seller, and `ref` only a checked ref (left out entirely when there is none).
 */
export function buildEnquiry(input: {
  listing: Pick<Listing, 'id' | 'seller'>;
  buyer: string;
  buyerName: string;
  now: Ms;
  ref?: Ref | null;
}): Enquiry {
  const { listing, buyer, buyerName, now, ref } = input;
  return {
    id: enquiryId(listing.id, buyer, now),
    listingId: listing.id,
    seller: listing.seller,
    buyer,
    buyerName,
    at: now,
    ...(ref ? { ref: { postId: ref.postId, by: ref.by } } : {}),
  };
}

/**
 * The patch that gives the day's enquiry a referral it lacks: only `ref`, nothing else. The rules let
 * the buyer make it once, on an enquiry with no `ref`, and check `ref.by` against the post's `by`.
 */
export function enquiryRefPatch(ref: Ref): { ref: Ref } {
  return { ref: { postId: ref.postId, by: ref.by } };
}

export const REPORT_MAX = 1500;

/** A report on a listing; reason 1 to 1,500 characters, trimmed. */
export function buildListingReport(input: { id: string; by: string; listingId: string; reason: string; now: Ms }): Report {
  return {
    id: input.id,
    by: input.by,
    targetType: 'listing',
    targetId: input.listingId,
    reason: input.reason.trim().slice(0, REPORT_MAX),
    status: 'open',
    createdAt: input.now,
  };
}

/** `?ref=<postId>.<authorUid>` read from the address; null when it is missing or malformed. Not yet checked. */
export function parseRef(raw: string | null | undefined): Ref | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [postId, by] = parts as [string, string];
  if (!postId || !by) return null;
  return { postId, by };
}

/** The address form of a ref. */
export function refParam(ref: Ref): string {
  return `${ref.postId}.${ref.by}`;
}

/** "Hi, I saw your <title> (Rs <price>) on <app name>. Is it available?" */
export function whatsappMessage(title: string, priceText: string, appName: string): string {
  return `Hi, I saw your ${title} (${priceText}) on ${appName}. Is it available?`;
}

/** The last 10 digits of a stored number, or null when there are fewer than 10. */
export function tenDigits(value: string | undefined): string | null {
  if (!value) return null;
  const d = value.replace(/\D/g, '').slice(-10);
  return d.length === 10 ? d : null;
}

export type ContactLink = { method: 'whatsapp' | 'call'; href: string };

/** WhatsApp first when the seller has it, then a call; null when there is no usable number. */
export function contactLink(contact: Seller['contact'] | undefined, message: string): ContactLink | null {
  const wa = tenDigits(contact?.whatsapp);
  if (wa) return { method: 'whatsapp', href: `https://wa.me/91${wa}?text=${encodeURIComponent(message)}` };
  const ph = tenDigits(contact?.phone);
  if (ph) return { method: 'call', href: `tel:+91${ph}` };
  return null;
}
