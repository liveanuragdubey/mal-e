// s53: enquiries and referral taps go after 12 months, as the consent screen promises (R-32).
// The cleanup on the Counts tab lists them from the server by `at` and deletes the old ones, whoever
// made them; the privacy row still says 12 months and names the owner's cleanup.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { Store } from '../data/core/store';
import { PRIVACY_ROWS } from '../domain/privacy';
import type { Enquiry, Ms, Tap } from '../domain/types';
import { ToastProvider } from '../ui';
import { AdminScreen } from './AdminScreen';
import { clearOldReferrals, REFERRAL_KEEP_DAYS, REFERRAL_MARGIN_DAYS, referralCutoff, referralsToast } from './actions';

const ADMIN = 'u-admin-1';
const NOW: Ms = new Date(2026, 11, 7, 10, 0).getTime();
const DAY = 86_400_000;
const MONTH = 30.5 * DAY;
const M13 = Math.round(NOW - 13 * MONTH);
const M11 = Math.round(NOW - 11 * MONTH);

/** A store that records every list and remove with its options. */
function spyStore(inner: Store) {
  const calls: { op: string; path: string; arg: unknown; opts: unknown }[] = [];
  const store: Store = {
    ...inner,
    get: inner.get.bind(inner),
    watch: inner.watch.bind(inner),
    watchDoc: inner.watchDoc?.bind(inner),
    put: inner.put.bind(inner),
    set: inner.set.bind(inner),
    patch: inner.patch.bind(inner),
    count: inner.count.bind(inner),
    listGroup: inner.listGroup.bind(inner),
    list: (col, q, o) => {
      calls.push({ op: 'list', path: col, arg: q, opts: o });
      return inner.list(col, q, o);
    },
    remove: (p, o) => {
      calls.push({ op: 'remove', path: p, arg: null, opts: o });
      return inner.remove(p, o);
    },
  };
  return { store, calls };
}

async function make() {
  const base = createLocalServices({ user: { uid: ADMIN, displayName: 'Asha Test' }, clock: { now: () => NOW } });
  const { store, calls } = spyStore(base.store);
  await store.set(paths.user(ADMIN), { uid: ADMIN, displayName: 'Asha Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW });
  await store.set(paths.member(ADMIN), { code: 'TESTCODE', joinedAt: NOW, uid: ADMIN });
  await store.set(paths.admin(ADMIN), { note: 'test' });
  calls.length = 0;
  const core: CoreServices = { ...base, store };
  return { core, calls };
}

const enquiry = (id: string, at: Ms, over: Partial<Enquiry> = {}): Enquiry => ({
  id,
  listingId: 'l1',
  seller: 'u-seller',
  buyer: 'u-buyer',
  buyerName: 'Kabir Sen',
  at,
  ...over,
});
const tap = (postId: string, by: string, author: string, at: Ms): Tap => ({
  id: `${postId}_${by}_${Math.floor(at / DAY)}`,
  postId,
  author,
  by,
  target: 'listing',
  at,
});

/** Old and new enquiries and taps; one old tap sits on the post of a member who deleted their account. */
async function seed(store: Store) {
  await store.put(paths.enquiries, enquiry('e-old', M13, { ref: { postId: 'p1', by: 'u-ravi' } }));
  await store.put(paths.enquiries, enquiry('e-old2', NOW - 400 * DAY));
  await store.put(paths.enquiries, enquiry('e-new', M11));
  await store.put(paths.enquiries, enquiry('e-today', NOW));
  const tOld = tap('p1', 'u-nina', 'u-ravi', M13);
  const tGone = tap('p9', 'u-kabir', 'u-left', NOW - 500 * DAY); // author deleted their account
  const tNew = tap('p1', 'u-kabir', 'u-ravi', M11);
  for (const t of [tOld, tGone, tNew]) await store.put(paths.taps, t);
  return { tOld, tGone, tNew };
}

function renderCounts(core: CoreServices) {
  return render(
    <MemoryRouter initialEntries={['/admin?tab=counts']}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/admin" element={<AdminScreen />} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe('s53 check 3: the cleanup removes enquiries and taps older than 12 months', () => {
  it('clearOldReferrals deletes the old ones, a deleted member\'s post included, and keeps newer ones', async () => {
    const { core, calls } = await make();
    const { tOld, tGone, tNew } = await seed(core.store);

    expect(await clearOldReferrals(core)).toEqual({ enquiries: 2, taps: 2 });
    for (const gone of ['enquiries/e-old', 'enquiries/e-old2', `taps/${tOld.id}`, `taps/${tGone.id}`]) expect(await core.store.get(gone)).toBeNull();
    for (const kept of ['enquiries/e-new', 'enquiries/e-today', `taps/${tNew.id}`]) expect(await core.store.get(kept)).not.toBeNull();

    // Server reads with one range filter on `at` (no composite index), and every delete confirmed by the server.
    const lists = calls.filter((c) => c.op === 'list');
    expect(lists.map((c) => c.path)).toEqual(['enquiries', 'taps']);
    for (const l of lists) {
      expect(l.arg).toEqual({ where: [['at', '<=', referralCutoff(NOW)]] });
      expect(l.opts).toEqual({ source: 'server' });
    }
    const removes = calls.filter((c) => c.op === 'remove');
    expect(removes).toHaveLength(4);
    for (const r of removes) expect(r.opts).toEqual({ confirm: 'server' });

    // Run again: nothing left to clear.
    expect(await clearOldReferrals(core)).toEqual({ enquiries: 0, taps: 0 });
  });

  it('the cutoff is 12 months and one day of margin for a phone clock ahead of the server', () => {
    expect(REFERRAL_KEEP_DAYS).toBe(365);
    expect(REFERRAL_MARGIN_DAYS).toBe(1);
    expect(referralCutoff(NOW)).toBe(NOW - 366 * DAY);
    // What the rules allow (at < server time - 365 days) holds for every document the cleanup asks for,
    // even when the admin's clock runs up to a day ahead.
    const serverTime = NOW - DAY + 1;
    expect(referralCutoff(NOW)).toBeLessThan(serverTime - 365 * DAY);
  });

  it('the Counts button asks first, clears, and its toast gives the number removed', async () => {
    const { core } = await make();
    const { tOld, tNew } = await seed(core.store);
    renderCounts(core);
    fireEvent.click(await screen.findByTestId('act-clear-referrals'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog.textContent).toContain('more than 12 months ago');
    fireEvent.click(within(dialog).getByTestId('act-confirm'));
    await waitFor(() => expect(document.body.textContent).toContain('Cleared 2 enquiries and 2 referral taps older than 12 months'));
    expect(await core.store.get('enquiries/e-old')).toBeNull();
    expect(await core.store.get(`taps/${tOld.id}`)).toBeNull();
    expect(await core.store.get('enquiries/e-new')).not.toBeNull();
    expect(await core.store.get(`taps/${tNew.id}`)).not.toBeNull();
  });

  it('with nothing old the toast says so; a refused read shows the error toast', async () => {
    const { core } = await make();
    await core.store.put(paths.enquiries, enquiry('e-new', M11));
    renderCounts(core);
    fireEvent.click(await screen.findByTestId('act-clear-referrals'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(() => expect(document.body.textContent).toContain('Nothing older than 12 months'));
    expect(await core.store.get('enquiries/e-new')).not.toBeNull();
  });

  it('a cleanup that fails part way says so', async () => {
    const { core } = await make();
    await seed(core.store);
    const failing: CoreServices = {
      ...core,
      store: { ...core.store, list: () => Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' })) },
    };
    renderCounts(failing);
    fireEvent.click(await screen.findByTestId('act-clear-referrals'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(() => expect(document.body.textContent).toContain('The cleanup stopped part way. Try again.'));
  });

  it('referralsToast counts one and many', () => {
    expect(referralsToast(0, 0)).toBe('Nothing older than 12 months');
    expect(referralsToast(1, 0)).toBe('Cleared 1 enquiry and 0 referral taps older than 12 months');
    expect(referralsToast(3, 1)).toBe('Cleared 3 enquiries and 1 referral tap older than 12 months');
  });
});

describe('s53 check 4: the privacy row matches the cleanup', () => {
  it('enquiries and taps are still kept 12 months, and the row names the owner\'s cleanup', () => {
    const row = PRIVACY_ROWS.find((r) => r.what === 'Enquiries and referral taps');
    expect(row).toBeTruthy();
    expect(row!.kept.startsWith('12 months.')).toBe(true);
    expect(row!.kept).toContain('The owner clears older ones for every member');
    // 12 months is what the cleanup keeps: 365 days, plus a day for the admin's clock.
    expect(REFERRAL_KEEP_DAYS).toBe(365);
    // Delete my account removes taps made and enquiries sent or received, and takes the name off referred ones.
    expect(row!.kept).toContain('removes the taps the person made and the enquiries they sent or received');
    expect(row!.kept).toContain('takes their name off enquiries they referred');
    expect(row!.who).toBe('The buyer, the seller, the referring author');
  });
});
