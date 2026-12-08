// s51 (requirements-3): a later enquiry from a post keeps its referral, and refusals say so.
// The local store stands in for firestore.rules: enquiries are create-only, apart from the buyer's one
// update that adds a missing `ref` and changes nothing else.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalStore, type RefuseFn } from '../../data/core/localStore';
import { createLocalServices, type CoreServices } from '../../data/core/services';
import { epochDay } from '../../domain/dates';
import type { Enquiry, Profile } from '../../domain/types';
import { recordEnquiry } from './actions';
import { ENQUIRY_FAILED, ENQUIRY_NO_NAME, ENQUIRY_NOTED, ListingScreen } from './ListingScreen';
import { BUYER_NAME, Harness, listing, NOW, post, PUNE, recordEvents, resetEvents, routes, seller, UID, type Sent } from './testkit';

const DAY = epochDay(NOW);
const EID = `l1_${UID}_${DAY}`;
const EPATH = `${paths.enquiries}/${EID}`;

/**
 * The enquiries rule, as a refuse function: create needs a name and an existing referring post; an
 * existing enquiry takes only a patch of `{ ref }` by its buyer while it has no ref. `posts` lists the
 * post ids that still exist.
 */
function enquiryRules(posts: Set<string>): { refuse: RefuseFn; written: Map<string, { ref: boolean }> } {
  const written = new Map<string, { ref: boolean }>();
  const refuse: RefuseFn = (op, path, doc) => {
    if (op !== 'write' || !path.startsWith(`${paths.enquiries}/`)) return false;
    const d = (doc ?? {}) as Partial<Enquiry>;
    const refOk = !d.ref || posts.has(d.ref.postId);
    const cur = written.get(path);
    if (!cur) {
      // create (a patch of a missing document is refused by the store itself)
      if ('id' in d && d.buyerName && refOk) {
        written.set(path, { ref: !!d.ref });
        return false;
      }
      return true;
    }
    const keys = Object.keys(d);
    if ('id' in d || keys.length !== 1 || keys[0] !== 'ref' || cur.ref || !d.ref || !refOk) return true;
    cur.ref = true;
    return false;
  };
  return { refuse, written };
}

async function makeCore(opts: { refuse: RefuseFn; name?: string }): Promise<CoreServices> {
  const store = createLocalStore({ persist: false, refuse: opts.refuse });
  const name = opts.name ?? BUYER_NAME;
  const core = createLocalServices({ store, user: { uid: UID, displayName: name }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: name, city: PUNE, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
  await store.set(paths.user(UID), profile);
  await store.set(paths.seller('seller-1'), seller('seller-1'));
  await store.put(paths.listings, listing('l1'));
  await store.put(paths.posts, post('post1', 'u-author'));
  await store.put(paths.posts, post('post2', 'u-other'));
  return core;
}

const L1 = { id: 'l1', seller: 'seller-1' };
/** The services recordEnquiry takes: the core plus the signed-in uid. */
const as = (core: CoreServices) => ({ ...core, uid: UID });

describe('recordEnquiry: a later contact from a post keeps its referral', () => {
  it('no ref in the morning, then ref post1/u-author: one enquiry with ref.by u-author', async () => {
    const { refuse } = enquiryRules(new Set(['post1', 'post2']));
    const core = await makeCore({ refuse });
    expect(await recordEnquiry(as(core), L1, null)).toBe('recorded');
    expect(await recordEnquiry(as(core), L1, { postId: 'post1', by: 'u-author' })).toBe('referred');
    const rows = await core.store.list<Enquiry>(paths.enquiries);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ref).toEqual({ postId: 'post1', by: 'u-author' });
    expect(rows[0]!.ref?.by).toBe('u-author');
    // the rest of the morning's enquiry is unchanged
    expect(rows[0]).toMatchObject({ id: EID, listingId: 'l1', seller: 'seller-1', buyer: UID, buyerName: BUYER_NAME, at: NOW });
  });

  it('a third contact the same day, from another post, changes nothing: the first referrer keeps it', async () => {
    const { refuse } = enquiryRules(new Set(['post1', 'post2']));
    const core = await makeCore({ refuse });
    await recordEnquiry(as(core), L1, null);
    await recordEnquiry(as(core), L1, { postId: 'post1', by: 'u-author' });
    expect(await recordEnquiry(as(core), L1, { postId: 'post2', by: 'u-other' })).toBe('already');
    expect(await recordEnquiry(as(core), L1, null)).toBe('already');
    expect((await core.store.get<Enquiry>(EPATH))?.ref).toEqual({ postId: 'post1', by: 'u-author' });
  });

  it('a same-day repeat with nothing to add stays "already"', async () => {
    const { refuse } = enquiryRules(new Set());
    const core = await makeCore({ refuse });
    expect(await recordEnquiry(as(core), L1, null)).toBe('recorded');
    expect(await recordEnquiry(as(core), L1, null)).toBe('already');
  });

  it('rejects when the create is refused and there is no enquiry of the day (an account with no name)', async () => {
    const { refuse } = enquiryRules(new Set(['post1']));
    const core = await makeCore({ refuse, name: '' });
    await expect(recordEnquiry(as(core), L1, null)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(recordEnquiry(as(core), L1, { postId: 'post1', by: 'u-author' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await core.store.get(EPATH)).toBeNull();
  });

  it('rejects when the referring post was deleted after the page loaded', async () => {
    const posts = new Set(['post1']);
    const { refuse } = enquiryRules(posts);
    const core = await makeCore({ refuse });
    posts.delete('post1');
    await expect(recordEnquiry(as(core), L1, { postId: 'post1', by: 'u-author' })).rejects.toMatchObject({ code: 'permission-denied' });
    // and on a later contact of the same day, the ref update is refused too
    expect(await recordEnquiry(as(core), L1, null)).toBe('recorded');
    await expect(recordEnquiry(as(core), L1, { postId: 'post1', by: 'u-author' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await core.store.get<Enquiry>(EPATH))?.ref).toBeUndefined();
  });
});

describe('ListingScreen: refusals say so', () => {
  let sent: Sent[];
  beforeEach(async () => {
    sent = await recordEvents();
  });
  afterEach(() => {
    cleanup();
    resetEvents();
  });

  const renderAt = (core: CoreServices, at: string) =>
    render(
      <Harness core={core} at={at}>
        {routes(null, <ListingScreen />)}
      </Harness>,
    );

  it('Contact seller from a post after a plain contact the same day: noted, with the ref added', async () => {
    const { refuse } = enquiryRules(new Set(['post1']));
    const core = await makeCore({ refuse });
    await recordEnquiry(as(core), L1, null);
    renderAt(core, '/shop/l1?ref=post1.u-author');
    fireEvent.click(await screen.findByTestId('act-contact-seller'));
    expect((await screen.findByTestId('enquiry-noted')).textContent).toBe(ENQUIRY_NOTED);
    expect((await core.store.get<Enquiry>(EPATH))?.ref).toEqual({ postId: 'post1', by: 'u-author' });
    expect(sent.filter((s) => s.name === 'seller_contacted').map((s) => s.params.from_post)).toEqual([true]);
  });

  it('a refused enquiry with no repeat behind it shows the error toast and never "Enquiry noted."', async () => {
    const posts = new Set(['post1']);
    const { refuse } = enquiryRules(posts);
    const core = await makeCore({ refuse });
    renderAt(core, '/shop/l1?ref=post1.u-author');
    const a = await screen.findByTestId('act-contact-seller');
    posts.delete('post1'); // the post goes after the page loaded
    fireEvent.click(a);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(ENQUIRY_FAILED);
    expect(screen.queryByTestId('enquiry-noted')).toBeNull();
    expect(screen.queryByText(ENQUIRY_NOTED)).toBeNull();
    expect(sent.filter((s) => s.name === 'seller_contacted')).toEqual([]);
  });

  it('an account with no name gets a toast that says why, and no "Enquiry noted."', async () => {
    const { refuse } = enquiryRules(new Set());
    const core = await makeCore({ refuse, name: '' });
    renderAt(core, '/shop/l1');
    fireEvent.click(await screen.findByTestId('act-contact-seller'));
    expect((await screen.findByRole('alert')).textContent).toBe(ENQUIRY_NO_NAME);
    expect(screen.queryByTestId('enquiry-noted')).toBeNull();
  });

  it('a refusal after an earlier noted tap takes the "Enquiry noted." line away', async () => {
    const { refuse } = enquiryRules(new Set());
    let shut = false;
    const core = await makeCore({ refuse: (op, path, doc) => (shut && path.startsWith(`${paths.enquiries}/`)) || refuse(op, path, doc) });
    renderAt(core, '/shop/l1');
    const a = await screen.findByTestId('act-contact-seller');
    fireEvent.click(a);
    await screen.findByTestId('enquiry-noted');
    // from now on the enquiry can be neither written nor read (as for a member who was removed)
    shut = true;
    fireEvent.click(a);
    expect((await screen.findByRole('alert')).textContent).toBe(ENQUIRY_FAILED);
    expect(screen.queryByTestId('enquiry-noted')).toBeNull();
  });

  it('a same-day repeat after a contact with the ref stays noted, with no alert', async () => {
    const posts = new Set(['post1']);
    const { refuse } = enquiryRules(posts);
    const core = await makeCore({ refuse });
    renderAt(core, '/shop/l1?ref=post1.u-author');
    const a = await screen.findByTestId('act-contact-seller');
    // first tap, no enquiry yet: created with the ref
    fireEvent.click(a);
    await screen.findByTestId('enquiry-noted');
    // a second tap the same day is a repeat with the ref already on: still noted, no alert
    fireEvent.click(a);
    await waitFor(() => expect(sent.filter((s) => s.name === 'seller_contacted')).toHaveLength(2));
    expect(screen.getByTestId('enquiry-noted')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
