// /referrals (R-44, R-49): what an author's attached products led to, and, for sellers, who sent enquiries.
// Taps and enquiries are counts of interest. The app computes no money: rewards are the seller's own words.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { APP_NAME } from '../../config/app';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { Enquiry, Listing, Post, Tap } from '../../domain/types';
import { Card, EmptyState, Screen, TopBar } from '../../ui';
import { demoPath, hostOf } from './link';
import './referrals.css';

export const REWARD_LINE = `Rewards are settled between you and the seller. ${APP_NAME} pays nothing.`;
export const HONEST_LINE = 'A tap means someone was curious, and an enquiry means a conversation began. Neither is a sale.';
export const EMPTY_AUTHOR = 'Attach a Shop listing or a link to a post. When someone taps it, it shows here.';
export const NO_LONGER_LISTED = 'No longer listed';

/** Reads each document once; a refused read or a missing document is null, a pending one undefined. */
function useDocs<T>(docPaths: string[]): Map<string, T | null> {
  const { store } = useServices();
  const [got, setGot] = useState<Map<string, T | null>>(() => new Map());
  const key = docPaths.join('|');
  useEffect(() => {
    let live = true;
    for (const p of docPaths) {
      if (got.has(p)) continue;
      store.get<T>(p).then(
        (d) => live && setGot((m) => new Map(m).set(p, d ?? null)),
        () => live && setGot((m) => new Map(m).set(p, null)),
      );
    }
    return () => {
      live = false;
    };
    // `key` stands for the list of paths; `got` is read only to skip paths already read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, store]);
  return got;
}

const listingPath = (id: string) => `${paths.listings}/${id}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const snippet = (text: string) => (text.length > 60 ? `${text.slice(0, 60).trimEnd()}...` : text);

type PostRow = { postId: string; taps: number; enquiries: number; byListing: Map<string, number>; last: number };
type ReferrerRow = { by: string; postIds: string[]; enquiries: number; byListing: Map<string, number>; last: number };

/** Groups the author's taps and referred enquiries by post, most recent activity first. */
export function groupByPost(taps: Tap[], referred: Enquiry[]): PostRow[] {
  const rows = new Map<string, PostRow>();
  const row = (postId: string) => {
    let r = rows.get(postId);
    if (!r) rows.set(postId, (r = { postId, taps: 0, enquiries: 0, byListing: new Map(), last: 0 }));
    return r;
  };
  for (const t of taps) {
    const r = row(t.postId);
    r.taps++;
    r.last = Math.max(r.last, t.at);
  }
  for (const e of referred) {
    if (!e.ref) continue;
    const r = row(e.ref.postId);
    r.enquiries++;
    r.byListing.set(e.listingId, (r.byListing.get(e.listingId) ?? 0) + 1);
    r.last = Math.max(r.last, e.at);
  }
  return [...rows.values()].sort((a, b) => b.last - a.last);
}

/** Groups a seller's enquiries that came through a post by the person who referred them. */
export function groupByReferrer(sold: Enquiry[]): ReferrerRow[] {
  const rows = new Map<string, ReferrerRow>();
  for (const e of sold) {
    if (!e.ref) continue;
    let r = rows.get(e.ref.by);
    if (!r) rows.set(e.ref.by, (r = { by: e.ref.by, postIds: [], enquiries: 0, byListing: new Map(), last: 0 }));
    if (!r.postIds.includes(e.ref.postId)) r.postIds.push(e.ref.postId);
    r.enquiries++;
    r.byListing.set(e.listingId, (r.byListing.get(e.listingId) ?? 0) + 1);
    r.last = Math.max(r.last, e.at);
  }
  return [...rows.values()].sort((a, b) => b.last - a.last);
}

function ListingLine({ listing, count, showSeller }: { listing: Listing | null | undefined; count?: number; showSeller?: boolean }) {
  if (listing === undefined) return <p className="rf-fine">Loading the listing...</p>;
  return (
    <div className="rf-listing" data-testid="ref-listing">
      <p className="rf-listing__title">
        {listing ? listing.title : NO_LONGER_LISTED}
        {listing && showSeller ? <span className="rf-listing__by"> from {listing.sellerName}</span> : null}
      </p>
      {count !== undefined ? <p className="rf-fine">{plural(count, 'enquiry', 'enquiries')}</p> : null}
      {listing ? (
        <p className="rf-reward" data-testid="ref-reward">
          {listing.rewardText ? `Seller's reward: ${listing.rewardText}` : 'The seller has named no reward.'}
        </p>
      ) : null}
    </div>
  );
}

export function ReferralsScreen() {
  const { uid, profile, demo } = useServices();
  const isSeller = !!profile?.isSeller;

  const taps = useCol<Tap>(uid ? paths.taps : null, { where: [['author', '==', uid]], orderBy: ['at', 'desc'] });
  const referred = useCol<Enquiry>(uid ? paths.enquiries : null, { where: [['ref.by', '==', uid]], orderBy: ['at', 'desc'] });
  const sold = useCol<Enquiry>(uid && isSeller ? paths.enquiries : null, { where: [['seller', '==', uid]], orderBy: ['at', 'desc'] });

  const mine = useMemo(() => groupByPost(taps.rows, referred.rows), [taps.rows, referred.rows]);
  const referrers = useMemo(() => groupByReferrer(sold.rows), [sold.rows]);

  const postPaths = useMemo(() => {
    const ids = new Set<string>([...mine.map((r) => r.postId), ...referrers.flatMap((r) => r.postIds)]);
    return [...ids].sort().map((id) => paths.post(id));
  }, [mine, referrers]);
  const posts = useDocs<Post>(postPaths);

  const listingPaths = useMemo(() => {
    const ids = new Set<string>();
    for (const r of mine) {
      for (const id of r.byListing.keys()) ids.add(id);
      const a = posts.get(paths.post(r.postId))?.attach;
      if (a?.type === 'listing') ids.add(a.listingId);
    }
    for (const r of referrers) for (const id of r.byListing.keys()) ids.add(id);
    return [...ids].sort().map(listingPath);
  }, [mine, referrers, posts]);
  const listings = useDocs<Listing>(listingPaths);

  const loading = taps.loading || referred.loading || (isSeller && sold.loading);

  return (
    <Screen name="referrals">
      <TopBar title="My referrals" />
      <div className="ui-body rf-body">
        <Card className="rf-note" data-testid="referrals-note">
          <p className="rf-text">{HONEST_LINE}</p>
          <p className="rf-text rf-text--strong" data-testid="referrals-reward-line">
            {REWARD_LINE}
          </p>
        </Card>

        <section className="rf-section" data-testid="referrals-mine" aria-labelledby="rf-mine">
          <h2 className="rf-section__title" id="rf-mine">
            From my posts
          </h2>
          {loading ? (
            <p className="rf-fine">Loading...</p>
          ) : mine.length === 0 ? (
            <EmptyState
              testId="referrals-empty"
              title="No referrals yet"
              body={EMPTY_AUTHOR}
              action={
                <Link className="rf-link" to={demoPath('/social/new', demo)}>
                  Write a post
                </Link>
              }
            />
          ) : (
            <ul className="rf-list">
              {mine.map((r) => {
                const post = posts.get(paths.post(r.postId));
                const attach = post?.attach;
                const ids = new Set(r.byListing.keys());
                if (attach?.type === 'listing') ids.add(attach.listingId);
                return (
                  <li key={r.postId}>
                    <Card className="rf-card" data-testid="ref-post" data-post={r.postId}>
                      <p className="rf-card__title">{post === undefined ? 'Loading the post...' : post ? snippet(post.text) || 'Your post' : 'A post that is gone'}</p>
                      <p className="rf-counts">
                        <span data-testid="ref-taps">{plural(r.taps, 'tap', 'taps')}</span>
                        <span aria-hidden="true"> · </span>
                        <span data-testid="ref-enquiries">{plural(r.enquiries, 'enquiry', 'enquiries')}</span>
                      </p>
                      {attach?.type === 'link' ? (
                        <p className="rf-fine" data-testid="ref-link">
                          Link to {hostOf(attach.url)}
                        </p>
                      ) : null}
                      {[...ids].sort().map((id) => (
                        <ListingLine key={id} listing={listings.get(listingPath(id))} showSeller />
                      ))}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {isSeller ? (
          <section className="rf-section" data-testid="referrals-shop" aria-labelledby="rf-shop">
            <h2 className="rf-section__title" id="rf-shop">
              Sent to my shop
            </h2>
            {sold.loading ? (
              <p className="rf-fine">Loading...</p>
            ) : referrers.length === 0 ? (
              <p className="rf-fine" data-testid="referrals-shop-empty">
                No enquiry has come through someone's post yet. A reward line on your listings tells people what you offer for one.
              </p>
            ) : (
              <ul className="rf-list">
                {referrers.map((r) => {
                  const named = r.postIds.map((id) => posts.get(paths.post(id))).find((p) => p?.byName);
                  return (
                    <li key={r.by}>
                      <Card className="rf-card" data-testid="ref-referrer">
                        <p className="rf-card__title" data-testid="ref-referrer-name">
                          {named ? named.byName : 'a post'}
                        </p>
                        <p className="rf-counts">{plural(r.enquiries, 'enquiry', 'enquiries')}</p>
                        {[...r.byListing.entries()].map(([id, n]) => (
                          <ListingLine key={id} listing={listings.get(listingPath(id))} count={n} />
                        ))}
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </Screen>
  );
}
