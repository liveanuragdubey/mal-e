// The `listing.card` slot: a compact card for a listing a post links to. It writes nothing;
// the feed records the referral tap around it.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../../data/core/services';
import type { Listing } from '../../domain/types';
import { formatRs, PlantThumb } from '../../ui';
import { readListing } from './actions';
import type { Ref } from './docs';
import { isAvailable, listingPath, UNAVAILABLE } from './shared';
import './shop.css';

export type ListingCardProps = { listingId: string; via?: Ref };

type Loaded = { id: string; listing: Listing | null };

export function ListingCard({ listingId, via }: ListingCardProps) {
  const { store, demo } = useServices();
  const [state, setState] = useState<Loaded | null>(null);

  useEffect(() => {
    let live = true;
    void readListing(store, listingId).then((listing) => live && setState({ id: listingId, listing }));
    return () => {
      live = false;
    };
  }, [store, listingId]);

  if (!state || state.id !== listingId) {
    return (
      <div className="shop-mini shop-mini--wait" data-testid="listing-card" aria-busy="true">
        <PlantThumb size={48} seed={listingId} />
        <span className="shop-mini__text">Loading the listing</span>
      </div>
    );
  }

  const l = state.listing;
  if (!isAvailable(l)) {
    return (
      <div className="shop-mini shop-mini--gone" data-testid="listing-card" data-state="gone">
        <PlantThumb size={48} seed={listingId} />
        <span className="shop-mini__text">{UNAVAILABLE}</span>
      </div>
    );
  }

  return (
    <Link className="shop-mini" to={listingPath(l.id, via, demo)} data-testid="listing-card" data-state="open">
      <PlantThumb thumb={l.thumb} size={48} seed={l.id} />
      <span className="shop-mini__body">
        <span className="shop-mini__title">{l.title}</span>
        <span className="shop-mini__meta">
          {formatRs(l.pricePaise)} · {l.sellerName}
        </span>
      </span>
      <span className="shop-mini__go" aria-hidden="true">
        ›
      </span>
    </Link>
  );
}
