// Made-up shop data for this slice's tests.
import type { Enquiry, Listing, Post, Tap } from '../../domain/types';

export const T0 = Date.UTC(2026, 11, 1, 10, 0);

export function listing(id: string, over: Partial<Listing> = {}): Listing {
  return {
    id,
    seller: 'u-seller-kiran',
    sellerName: 'Kiran Plants',
    title: 'Tulsi in a 6 inch pot',
    category: 'plant',
    pricePaise: 12000,
    unit: 'per plant',
    cityId: 'pune',
    fulfil: 'pickup',
    note: '',
    status: 'active',
    hidden: false,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

export function post(id: string, by: string, over: Partial<Post> = {}): Post {
  return { id, by, byName: 'Tara Menon', text: 'My tulsi finally flowered.', plantIds: [], hidden: false, createdAt: T0, ...over };
}

export function tap(postId: string, author: string, by: string, at = T0, over: Partial<Tap> = {}): Tap {
  return { id: `${postId}_${by}_${Math.floor(at / 86_400_000)}`, postId, author, by, target: 'listing', at, ...over };
}

export function enquiry(id: string, listingId: string, seller: string, buyer: string, over: Partial<Enquiry> = {}): Enquiry {
  return { id, listingId, seller, buyer, buyerName: 'Dev Arora', at: T0, ...over };
}
