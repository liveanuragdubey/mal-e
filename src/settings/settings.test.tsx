// s21 checks 2 to 5: export, delete, city, the usage-counts switch, About's report, privacy and credits.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { track } from '../analytics/core';
import { setAnalyticsAllowed } from '../analytics/core';
import { NAMES, registerPhotos, searchCities } from '../catalog/core';
import { createLocalAuth } from '../data/core/localAuth';
import { createLocalStore, type LocalStore } from '../data/core/localStore';
import { ensureDemoSeed } from '../data/core/demo';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import { StoreError, type AuthUser, type Store, type WriteOptions } from '../data/core/store';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from '../data/firebase/fakeFirestore';
import { createFirestoreStore, type FirestoreApi } from '../data/firebase/firestoreStore';
import type * as FS from 'firebase/firestore';
import { epochDay } from '../domain/dates';
import { PRIVACY_ROWS } from '../domain/privacy';
import type { Enquiry, Profile, Report } from '../domain/types';
import { freshAnalytics } from '../onboarding/testkit';
import { CreditsList } from './Credits';
import { PACKAGES } from './creditList';
import {
  __resetDeleteForTest,
  CONNECTION_TEXT,
  DELETE_STEPS,
  deleteEverything,
  FINISH_TITLE,
  METER_FLOOR_DAY,
  readPendingDelete,
  markPendingDelete,
  REAUTH_TEXT,
  type DeleteProgress,
} from './deleteAll';
import { buildExport, exportFileName } from './export';
import { PrivacyScreen } from './PrivacyScreen';
import { GUIDANCE_LINE, SettingsScreen } from './SettingsScreen';
import { APP_VERSION } from './version';

const NOW = Date.UTC(2026, 11, 7, 6, 0, 0);
const TODAY = epochDay(NOW);
const ME: AuthUser = { uid: 'u-asha-test', displayName: 'Asha Test' };
const OTHER = 'u-ravi-test';
const clock = { now: () => NOW };

function profileOf(p: Partial<Profile> = {}): Profile {
  return { uid: ME.uid, displayName: ME.displayName, city: null, consentAt: NOW - 1000, analyticsOn: true, isSeller: true, createdAt: NOW - 5000, ...p };
}

type Refuse = (op: 'read' | 'write', path: string) => boolean;

function makeCore(opts: { refuse?: { fn: Refuse | null } } = {}) {
  const store = createLocalStore({ persist: false, refuse: (op, path) => opts.refuse?.fn?.(op, path) ?? false });
  const auth = createLocalAuth({ user: ME, persistKey: null });
  const core = createLocalServices({ store, auth, clock });
  return { core, store, auth };
}

const bytes = new Uint8Array([1, 2, 3, 4]);

/** Everything a person can own, plus another person's records next to it. */
async function seed(store: LocalStore, profile: Profile = profileOf()) {
  const u = ME.uid;
  await store.set(paths.user(u), profile);
  await store.set(paths.member(u), { code: 'MINT42', joinedAt: NOW - 5000 });
  await store.put(paths.spaces(u), { id: 'sp1', name: 'Balcony', kind: 'balcony', facing: 'N', openness: 'open', createdAt: NOW, updatedAt: NOW });
  await store.put(paths.plants(u), { id: 'pl1', catalogId: 'money-plant', status: 'have', spaceId: 'sp1', waterAdjDays: 0, createdAt: NOW, updatedAt: NOW });
  await store.put(paths.events(u), { id: 'ev1', plantId: 'pl1', kind: 'water', at: NOW });
  await store.put(paths.observations(u), { id: 'ob1', spaceId: 'sp1', at: NOW, mark: 'shade' });
  await store.put(paths.health(u), { id: 'he1', plantId: 'pl1', kind: 'diagnose', at: NOW, mode: 'sample', result: { isPlant: true } });
  await store.put(paths.photos, { id: `${u}_0`, owner: u, kind: 'plant', visibility: 'private', bytes, w: 10, h: 10, createdAt: NOW });
  await store.put(paths.photos, { id: `${u}_1`, owner: u, kind: 'post', visibility: 'members', bytes, w: 10, h: 10, createdAt: NOW });
  await store.put(paths.plantRequests, { id: 'rq1', by: u, name: 'Blue ginger', status: 'new', createdAt: NOW, updatedAt: NOW });
  await store.put(paths.reports, { id: 'rp1', by: u, targetType: 'guide', targetId: 'money-plant', reason: 'Water text', status: 'open', createdAt: NOW });
  // My post, with a comment and a like from someone else under it.
  await store.put(paths.posts, { id: 'po1', by: u, byName: ME.displayName, text: 'New leaf', plantIds: [], hidden: false, createdAt: NOW });
  await store.put(paths.comments('po1'), { id: 'co-other-on-mine', by: OTHER, byName: 'Ravi', text: 'Nice', hidden: false, createdAt: NOW });
  await store.set(paths.like('po1', OTHER), { by: OTHER, at: NOW });
  // Another person's post, with my comment and like, and their own comment.
  await store.put(paths.posts, { id: 'po2', by: OTHER, byName: 'Ravi', text: 'Tulsi', plantIds: [], hidden: false, createdAt: NOW });
  await store.put(paths.comments('po2'), { id: 'co-mine', by: u, byName: ME.displayName, text: 'Lovely', hidden: false, createdAt: NOW });
  await store.put(paths.comments('po2'), { id: 'co-theirs', by: OTHER, byName: 'Ravi', text: 'Thanks', hidden: false, createdAt: NOW });
  await store.set(paths.like('po2', u), { by: u, at: NOW });
  // Taps and meters.
  await store.put(paths.taps, { id: `po2_${u}_${TODAY}`, postId: 'po2', author: OTHER, by: u, target: 'link', at: NOW });
  await store.put(paths.taps, { id: `po1_${OTHER}_${TODAY}`, postId: 'po1', author: u, by: OTHER, target: 'link', at: NOW });
  await store.set(paths.meterDay(u, TODAY - 3), { count: 2 });
  await store.set(paths.meterDay(u, TODAY - 1), { count: 1 });
  await store.set(paths.meterDay(u, TODAY), { count: 1 });
  await store.set(paths.meterDay(OTHER, TODAY - 1), { count: 4 });
  // Shop.
  await store.set(paths.seller(u), { uid: u, name: 'Asha Plants', kind: 'individual', cityId: 'pune', area: 'Aundh', contact: {}, about: '', createdAt: NOW });
  await store.put(paths.listings, { id: 'li1', seller: u, sellerName: 'Asha Plants', title: 'Pothos cutting', category: 'plant', pricePaise: 5000, unit: 'each', cityId: 'pune', fulfil: 'pickup', note: '', status: 'active', hidden: false, createdAt: NOW, updatedAt: NOW });
  await store.put(paths.listings, { id: 'li2', seller: OTHER, sellerName: 'Ravi Nursery', title: 'Cocopeat', category: 'soil', pricePaise: 9000, unit: 'bag', cityId: 'pune', fulfil: 'both', note: '', status: 'active', hidden: false, createdAt: NOW, updatedAt: NOW });
  await store.put(paths.enquiries, { id: 'en-buyer', listingId: 'li2', seller: OTHER, buyer: u, buyerName: ME.displayName, at: NOW });
  await store.put(paths.enquiries, { id: 'en-seller', listingId: 'li1', seller: u, buyer: OTHER, buyerName: 'Ravi', at: NOW });
  await store.put(paths.enquiries, { id: 'en-ref', listingId: 'li2', seller: OTHER, buyer: 'u-third', buyerName: 'Kiran', ref: { postId: 'po1', by: u }, at: NOW });
  await store.set(paths.stat(u), { have: 1, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
  // The other person's own records.
  await store.set(paths.user(OTHER), { ...profileOf(), uid: OTHER, displayName: 'Ravi' });
  await store.put(paths.plants(OTHER), { id: 'pl-other', catalogId: 'tulsi', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW });
  await store.put(paths.photos, { id: `${OTHER}_0`, owner: OTHER, kind: 'post', visibility: 'members', bytes, w: 10, h: 10, createdAt: NOW });
  await store.put(paths.plantRequests, { id: 'rq-other', by: OTHER, name: 'Ixora', status: 'new', createdAt: NOW, updatedAt: NOW });
  await store.set(paths.seller(OTHER), { uid: OTHER, name: 'Ravi Nursery', kind: 'nursery', cityId: 'pune', area: 'Baner', contact: { phone: '9000000000' }, about: '', createdAt: NOW });
  await store.set(paths.stat(OTHER), { have: 3, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
}

function renderAt(core: CoreServices, ui: React.ReactNode) {
  return render(
    <ServicesProvider core={core}>
      <MemoryRouter>{ui}</MemoryRouter>
    </ServicesProvider>,
  );
}

beforeEach(() => {
  freshAnalytics();
  __resetDeleteForTest();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  __resetDeleteForTest();
});

/** Gives a local auth the Firebase adapter's sign-in time, as a fresh (or old) sign-in. */
function signedInAt<A extends object>(auth: A, at: number | null): A {
  return Object.assign(auth, { signedInAt: async () => at });
}

describe('Export', () => {
  it("holds every part of the person's own data and nothing of another person's", async () => {
    const { core, store } = makeCore();
    await seed(store);
    const data = await buildExport({ ...core, uid: ME.uid });

    expect(data.uid).toBe(ME.uid);
    expect(data.profile).toMatchObject({ uid: ME.uid, analyticsOn: true });
    expect(data.spaces.map((x) => x.id)).toEqual(['sp1']);
    expect(data.plants.map((x) => x.id)).toEqual(['pl1']);
    expect(data.events.map((x) => x.id)).toEqual(['ev1']);
    expect(data.observations.map((x) => x.id)).toEqual(['ob1']);
    expect(data.health.map((x) => x.id)).toEqual(['he1']);
    expect(data.requests.map((x) => x.id)).toEqual(['rq1']);
    expect(data.reports.map((x) => x.id)).toEqual(['rp1']);
    expect(data.posts.map((x) => x.id)).toEqual(['po1']);
    expect(data.comments.map((x) => [x.id, x.postId])).toEqual([['co-mine', 'po2']]);
    expect(data.likes.map((x) => [x.by, x.postId])).toEqual([[ME.uid, 'po2']]);
    expect(data.listings.map((x) => x.id)).toEqual(['li1']);
    expect(data.seller).toMatchObject({ uid: ME.uid, name: 'Asha Plants' });
    expect(data.enquiries.map((x) => x.id)).toEqual(['en-buyer']);
    expect(data.taps.map((x) => x.by)).toEqual([ME.uid]);
    expect(data.photos.map((p) => p.id).sort()).toEqual([`${ME.uid}_0`, `${ME.uid}_1`]);
    expect(data.photos[0]!.base64).toBe('AQIDBA==');
    expect(data.skipped).toEqual([]);

    // Nothing that belongs to another person: none of their records, names or numbers.
    const json = JSON.stringify(data);
    for (const s of ['pl-other', 'rq-other', 'co-other-on-mine', 'co-theirs', '"id":"li2"', `${OTHER}_0`, 'Ravi Nursery', '9000000000', 'en-seller', 'Kiran', '"Ravi"']) {
      expect(json).not.toContain(s);
    }
    expect(exportFileName(NOW)).toBe('mal-e-export-2026-12-07.json');
  });

  it('a refused part is listed in skipped and the rest still comes out', async () => {
    const gate = { fn: ((op, path) => op === 'read' && path === 'taps') as Refuse | null };
    const { core, store } = makeCore({ refuse: gate });
    await seed(store);
    const data = await buildExport({ ...core, uid: ME.uid });
    expect(data.skipped).toEqual(['taps']);
    expect(data.plants).toHaveLength(1);
  });

  it('the Settings button builds the export and downloads it', async () => {
    const { core, store } = makeCore();
    await seed(store);
    const create = vi.fn(() => 'blob:fake');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderAt(core, <SettingsScreen />);
    fireEvent.click(await screen.findByTestId('act-export-data'));
    expect((await screen.findByTestId('export-msg')).textContent).toMatch(/Downloaded/);
    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  });
});

async function remaining(store: LocalStore) {
  const u = ME.uid;
  return {
    profile: await store.get(paths.user(u)),
    member: await store.get(paths.member(u)),
    garden: [
      ...(await store.list(paths.spaces(u))),
      ...(await store.list(paths.plants(u))),
      ...(await store.list(paths.events(u))),
      ...(await store.list(paths.observations(u))),
      ...(await store.list(paths.health(u))),
    ].length,
    photos: (await store.list(paths.photos, { where: [['owner', '==', u]] })).length,
    posts: (await store.list(paths.posts, { where: [['by', '==', u]] })).length,
    commentsUnderMine: (await store.list(paths.comments('po1'))).length,
    likesUnderMine: (await store.list(paths.likes('po1'))).length,
    myComments: (await store.listGroup('comments', { where: [['by', '==', u]] })).length,
    myLikes: (await store.listGroup('likes', { where: [['by', '==', u]] })).length,
    taps: (await store.list(paths.taps, { where: [['by', '==', u]] })).length,
    pastMeters: [await store.get(paths.meterDay(u, TODAY - 3)), await store.get(paths.meterDay(u, TODAY - 1))].filter(Boolean).length,
    listings: (await store.list(paths.listings, { where: [['seller', '==', u]] })).length,
    seller: await store.get(paths.seller(u)),
    enquiries: (await store.list<Enquiry>(paths.enquiries)).filter((e) => e.buyer === u || e.seller === u).length,
    refs: (await store.list<Enquiry>(paths.enquiries)).filter((e) => e.ref?.by === u).length,
    requests: (await store.list(paths.plantRequests, { where: [['by', '==', u]] })).length,
    reports: (await store.list(paths.reports, { where: [['by', '==', u]] })).length,
    stats: await store.get(paths.stat(u)),
  };
}

const ALL_GONE = {
  profile: null, member: null, garden: 0, photos: 0, posts: 0, commentsUnderMine: 0, likesUnderMine: 0, myComments: 0, myLikes: 0,
  taps: 0, pastMeters: 0, listings: 0, seller: null, enquiries: 0, refs: 0, requests: 0, reports: 0, stats: null,
};

async function othersIntact(store: LocalStore) {
  expect(await store.get(paths.user(OTHER))).not.toBeNull();
  expect(await store.list(paths.plants(OTHER))).toHaveLength(1);
  expect(await store.get(paths.photo(`${OTHER}_0`))).not.toBeNull();
  expect(await store.get(paths.post('po2'))).not.toBeNull();
  expect((await store.list<{ id: string }>(paths.comments('po2'))).map((c) => c.id)).toEqual(['co-theirs']);
  expect(await store.get(`${paths.listings}/li2`)).not.toBeNull();
  expect(await store.get(paths.seller(OTHER))).not.toBeNull();
  expect(await store.get(paths.stat(OTHER))).not.toBeNull();
  expect(await store.get(paths.meterDay(OTHER, TODAY - 1))).not.toBeNull();
  expect(await store.get(`${paths.plantRequests}/rq-other`)).not.toBeNull();
  // The referred enquiry stays with its buyer and seller, without the person's name on it.
  const ref = await store.get<Enquiry>(`${paths.enquiries}/en-ref`);
  expect(ref).toMatchObject({ buyer: 'u-third', seller: OTHER });
  expect(ref && 'ref' in ref).toBe(false);
}

describe('Delete my account', () => {
  it('asks for DELETE, removes everything the person owns, deletes the sign-in record and signs out', async () => {
    const sink = freshAnalytics();
    setAnalyticsAllowed(true);
    const { core, store, auth } = makeCore();
    await seed(store);
    const del = vi.spyOn(auth, 'deleteAccount');
    renderAt(core, <SettingsScreen />);

    fireEvent.click(await screen.findByTestId('act-delete-account'));
    const sheet = await screen.findByTestId('delete-sheet');
    const confirm = within(sheet).getByTestId('act-confirm-delete');
    expect(confirm).toHaveProperty('disabled', true);
    fireEvent.change(within(sheet).getByTestId('delete-word'), { target: { value: 'delete' } });
    expect(confirm).toHaveProperty('disabled', true);
    fireEvent.change(within(sheet).getByTestId('delete-word'), { target: { value: 'DELETE' } });
    expect(confirm).toHaveProperty('disabled', false);
    await act(async () => {
      fireEvent.click(confirm);
    });

    await waitFor(() => expect(del).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(auth.user()).toBeNull());
    expect(await remaining(store)).toEqual(ALL_GONE);
    // s44 (reverses s39's assertion, as the brief decides): today's count stays for the admin's next
    // cleanup, and the run left the marker that names it.
    expect(await store.get(paths.meterDay(ME.uid, TODAY))).toEqual({ count: 1 });
    expect(await store.get(paths.leaver(ME.uid))).toEqual({ uid: ME.uid, day: String(TODAY) });
    await othersIntact(store);

    // Analytics is off on this phone: the next event sends nothing.
    sink.sent.length = 0;
    track('task_done', { kind: 'water', result: 'done' });
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.sent).toEqual([]);
  });

  it('a failure half-way says what is left, and running it again finishes the job', async () => {
    const gate: { fn: Refuse | null } = { fn: null };
    const { core, store, auth } = makeCore({ refuse: gate });
    await seed(store);
    gate.fn = (op, path) => op === 'write' && path.startsWith('listings/');
    const del = vi.spyOn(auth, 'deleteAccount');

    const first = await deleteEverything({ ...core, uid: ME.uid });
    expect(first.ok).toBe(false);
    if (first.ok) return;
    expect(first.failedAt).toBe('listings');
    const at = DELETE_STEPS.findIndex((s) => s.key === 'listings');
    expect(first.left).toEqual(DELETE_STEPS.slice(at).map((s) => s.label));
    expect(del).not.toHaveBeenCalled();
    expect(await store.get(paths.member(ME.uid))).not.toBeNull();
    expect((await remaining(store)).posts).toBe(0);

    gate.fn = null;
    const second = await deleteEverything({ ...core, uid: ME.uid });
    expect(second).toEqual({ ok: true });
    expect(del).toHaveBeenCalledTimes(1);
    expect(await remaining(store)).toEqual(ALL_GONE);
    await othersIntact(store);
  });

  it('the screen lists what is left after a failure and offers to try again', async () => {
    const gate: { fn: Refuse | null } = { fn: null };
    const { core, store } = makeCore({ refuse: gate });
    await seed(store);
    gate.fn = (op, path) => op === 'write' && path.startsWith('photos/');
    renderAt(core, <SettingsScreen />);
    fireEvent.click(await screen.findByTestId('act-delete-account'));
    fireEvent.change(screen.getByTestId('delete-word'), { target: { value: 'DELETE' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-confirm-delete'));
    });
    const left = await screen.findByTestId('delete-left');
    expect(left.textContent).toContain('Your photos');
    expect(left.textContent).toContain('Your membership');
    expect(left.textContent).not.toContain('Your posts');
    expect(screen.getByTestId('act-confirm-delete').textContent).toContain('Try again');
  });

  // Changed in s38: the auth now says its sign-in is fresh, so Delete does not sign in again before the
  // steps; the old version passed only because the local signIn resolves in place (finding data-1).
  it('an old session: says to sign in once more, signs in and finishes', async () => {
    const { core, store, auth } = makeCore();
    signedInAt(auth, NOW - 10_000);
    await seed(store);
    let calls = 0;
    vi.spyOn(auth, 'deleteAccount').mockImplementation(async () => {
      calls++;
      if (calls === 1) throw new StoreError('requires-recent-login');
      auth.setUser(null);
    });
    const signIn = vi.spyOn(auth, 'signIn');
    const seen: string[] = [];
    const out = await deleteEverything({ ...core, uid: ME.uid }, (p) => p.kind === 'reauth' && seen.push(p.text));
    expect(out).toEqual({ ok: true });
    expect(seen).toEqual([REAUTH_TEXT]);
    expect(REAUTH_TEXT).toBe('For your safety, sign in once more to finish');
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
  });
});

describe('Delete signs in again first (s38, data-1)', () => {
  const U1: AuthUser = { uid: 'u1', displayName: 'Tara Test' };

  function makeU1() {
    const store = createLocalStore({ persist: false });
    const auth = createLocalAuth({ user: U1, persistKey: null });
    const core = createLocalServices({ store, auth, clock });
    return { core, store, auth };
  }

  async function seedU1(store: LocalStore) {
    await store.set(paths.user('u1'), { ...profileOf(), uid: 'u1', displayName: U1.displayName });
    await store.set(paths.member('u1'), { code: 'MINT42', joinedAt: NOW - 5000 });
    await store.put(paths.plants('u1'), { id: 'pl1', catalogId: 'money-plant', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW });
  }

  it('an old sign-in (deleteAccount refuses, signIn never resolves, as a redirect): nothing is removed and the marker is set', async () => {
    const { core, store, auth } = makeU1();
    await seedU1(store);
    const del = vi.spyOn(auth, 'deleteAccount').mockRejectedValue(new StoreError('requires-recent-login'));
    const signIn = vi.spyOn(auth, 'signIn').mockImplementation(() => new Promise<void>(() => undefined));
    const seen: DeleteProgress[] = [];
    void deleteEverything({ ...core, uid: 'u1' }, (p) => seen.push(p));

    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([{ kind: 'reauth', text: REAUTH_TEXT }]);
    expect(await store.get(paths.member('u1'))).not.toBeNull();
    expect(await store.get(paths.user('u1'))).not.toBeNull();
    expect(await store.list(paths.plants('u1'))).toHaveLength(1);
    expect(del).not.toHaveBeenCalled();
    expect(readPendingDelete()).toEqual({ uid: 'u1', at: NOW });
    // The marker holds the uid and the time, nothing else.
    expect(Object.keys(JSON.parse(localStorage.getItem('mal-e-pending-delete')!))).toEqual(['uid', 'at']);
  });

  it('the screen says to sign in once more and removes nothing while the sign-in is away', async () => {
    const { core, store, auth } = makeU1();
    await seedU1(store);
    vi.spyOn(auth, 'signIn').mockImplementation(() => new Promise<void>(() => undefined));
    renderAt(core, <SettingsScreen />);
    fireEvent.click(await screen.findByTestId('act-delete-account'));
    fireEvent.change(screen.getByTestId('delete-word'), { target: { value: 'DELETE' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-confirm-delete'));
    });
    expect((await screen.findByTestId('delete-reauth')).textContent).toBe(REAUTH_TEXT);
    expect(await store.get(paths.member('u1'))).not.toBeNull();
    expect(readPendingDelete()?.uid).toBe('u1');
  });

  it('a fresh sign-in goes straight to the steps without signing in again', async () => {
    const { core, store, auth } = makeCore();
    signedInAt(auth, NOW - 30_000);
    await seed(store);
    const signIn = vi.spyOn(auth, 'signIn');
    expect(await deleteEverything({ ...core, uid: ME.uid })).toEqual({ ok: true });
    expect(signIn).not.toHaveBeenCalled();
    expect(await remaining(store)).toEqual(ALL_GONE);
    expect(readPendingDelete()).toBeNull();
  });

  it('on return with the marker and a fresh sign-in, Settings opens "Finish deleting your account" and runs every step', async () => {
    const { core, store, auth } = makeCore();
    signedInAt(auth, NOW - 20_000);
    await seed(store);
    markPendingDelete(ME.uid, NOW - 60_000);
    const del = vi.spyOn(auth, 'deleteAccount');
    renderAt(core, <SettingsScreen />);
    const sheet = await screen.findByTestId('delete-sheet');
    expect(sheet.textContent).toContain(FINISH_TITLE);
    expect(within(sheet).queryByTestId('delete-word')).toBeNull();
    await waitFor(() => expect(del).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(auth.user()).toBeNull());
    expect(await remaining(store)).toEqual(ALL_GONE);
    await othersIntact(store);
    expect(readPendingDelete()).toBeNull();
  });

  it('an old marker waits for a tap, and "Keep my account" drops it', async () => {
    const { core, store, auth } = makeCore();
    signedInAt(auth, NOW - 20_000);
    await seed(store);
    markPendingDelete(ME.uid, NOW - 2 * 3600_000);
    const del = vi.spyOn(auth, 'deleteAccount');
    renderAt(core, <SettingsScreen />);
    await screen.findByTestId('delete-finish-note');
    await new Promise((r) => setTimeout(r, 20));
    expect(del).not.toHaveBeenCalled();
    expect(screen.getByTestId('act-finish-delete').textContent).toContain(FINISH_TITLE);
    fireEvent.click(screen.getByTestId('act-keep-account'));
    expect(readPendingDelete()).toBeNull();
    expect(await store.get(paths.member(ME.uid))).not.toBeNull();
  });

  it('an old marker and an old sign-in: the Finish button signs in again, then finishes', async () => {
    const { core, store, auth } = makeCore();
    await seed(store);
    markPendingDelete(ME.uid, NOW - 2 * 3600_000);
    const signIn = vi.spyOn(auth, 'signIn');
    renderAt(core, <SettingsScreen />);
    const finish = await screen.findByTestId('act-finish-delete');
    await act(async () => {
      fireEvent.click(finish);
    });
    await waitFor(() => expect(auth.user()).toBeNull());
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(await remaining(store)).toEqual(ALL_GONE);
  });

  it("uses the adapter's reauthenticate when it has one; a wrong account there (auth/user-mismatch) deletes nothing", async () => {
    const { core, store, auth } = makeCore();
    await seed(store);
    const signIn = vi.spyOn(auth, 'signIn');
    const reauthenticate = vi.fn(async () => undefined);
    Object.assign(auth, { reauthenticate });
    expect(await deleteEverything({ ...core, uid: ME.uid })).toEqual({ ok: true });
    expect(reauthenticate).toHaveBeenCalledTimes(1);
    expect(signIn).not.toHaveBeenCalled();

    const again = makeCore();
    await seed(again.store);
    Object.assign(again.auth, { reauthenticate: vi.fn(async () => Promise.reject(Object.assign(new Error('mismatch'), { code: 'auth/user-mismatch' }))) });
    expect(await deleteEverything({ ...again.core, uid: ME.uid })).toMatchObject({ ok: false, reason: 'other-account' });
    expect(await again.store.get(paths.member(ME.uid))).not.toBeNull();
  });

  it('a different account coming back deletes nothing', async () => {
    const { core, store, auth } = makeCore();
    await seed(store);
    vi.spyOn(auth, 'signIn').mockImplementation(async () => auth.setUser({ uid: 'u-someone-else', displayName: 'Dev Test' }));
    const out = await deleteEverything({ ...core, uid: ME.uid });
    expect(out).toMatchObject({ ok: false, reason: 'other-account', failedAt: 'posts' });
    expect(await store.get(paths.member(ME.uid))).not.toBeNull();
    expect((await remaining(store)).garden).toBe(5);
  });

  it('a sign-in that does not finish deletes nothing and says so', async () => {
    const { core, store, auth } = makeCore();
    await seed(store);
    vi.spyOn(auth, 'signIn').mockRejectedValue(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }));
    renderAt(core, <SettingsScreen />);
    fireEvent.click(await screen.findByTestId('act-delete-account'));
    fireEvent.change(screen.getByTestId('delete-word'), { target: { value: 'DELETE' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-confirm-delete'));
    });
    expect((await screen.findByTestId('delete-failed')).textContent).toMatch(/nothing was deleted/);
    expect(await store.get(paths.member(ME.uid))).not.toBeNull();
    expect(readPendingDelete()).toBeNull();
  });
});

describe('Delete removes every past meter day (s38, data-3, harm-1)', () => {
  // s44 changes the last two assertions of this test and the whole of the next one: today's day is no
  // longer deleted by the person (that let a member leave, clear it and rejoin); a left/{uid} marker
  // takes its place and the admin's cleanup deletes the day.
  it('days older than 70, back to the floor, go; today stays with a left marker (s44)', async () => {
    const { core, store, auth } = makeCore();
    signedInAt(auth, NOW - 10_000);
    await seed(store);
    const old = [TODAY - 90, TODAY - 85, TODAY - 71, TODAY - 70, METER_FLOOR_DAY];
    for (const d of old) await store.set(paths.meterDay(ME.uid, d), { count: 4 });
    expect(await deleteEverything({ ...core, uid: ME.uid })).toEqual({ ok: true });
    for (const d of [...old, TODAY - 3, TODAY - 1]) expect(await store.get(paths.meterDay(ME.uid, d))).toBeNull();
    expect(await store.list(paths.meterDays(ME.uid))).toEqual([{ count: 1 }]);
    expect(await store.get(paths.meterDay(ME.uid, TODAY))).toEqual({ count: 1 });
    expect(await store.get(paths.leaver(ME.uid))).toEqual({ uid: ME.uid, day: String(TODAY) });
    expect(await store.get(paths.meterDay(OTHER, TODAY - 1))).not.toBeNull();
  });

  it('the finish path (membership already gone) deletes no meter day: only the admin may delete today\'s (s44)', async () => {
    const { core, store, auth } = makeCore();
    signedInAt(auth, NOW - 10_000);
    await store.set(paths.meterDay(ME.uid, TODAY), { count: 2 });
    const removed: string[] = [];
    const remove = store.remove.bind(store);
    vi.spyOn(store, 'remove').mockImplementation(async (p: string, o?: WriteOptions) => {
      removed.push(p);
      return remove(p, o);
    });
    const del = vi.spyOn(auth, 'deleteAccount');
    expect(await deleteEverything({ ...core, uid: ME.uid })).toEqual({ ok: true });
    expect(del).toHaveBeenCalledTimes(1);
    expect(removed).toEqual([]);
    expect(await store.get(paths.meterDay(ME.uid, TODAY))).toEqual({ count: 2 });
  });
});

describe('Delete reads from the server and confirms every delete (s44, data-r2-1, harm-r2-2)', () => {
  const U1: AuthUser = { uid: 'u1', displayName: 'Tara Test' };
  const photo = (id: string, owner: string) => ({ id, owner, kind: 'plant', visibility: 'private', w: 10, h: 10, createdAt: NOW });

  /**
   * The Firestore store over the fake. Offline, getDocs and getDoc answer from what this phone has
   * cached, as Firestore does: only the paths in `cached`. Server reads and confirmed writes refuse.
   */
  function firestoreRun() {
    const fake = createFakeFirestore();
    const net = { up: false };
    const cached = new Set<string>();
    const api = {
      ...fake.api,
      async getDocs(q: FakeQuery) {
        const snap = await fake.api.getDocs(q);
        if (!fake.state.offline) return snap;
        const docs = snap.docs.filter((d) => cached.has(d.ref.path));
        return { ...snap, size: docs.length, docs };
      },
      async getDoc(ref: FakeDocRef) {
        const snap = await fake.api.getDoc(ref);
        if (!fake.state.offline || cached.has(ref.path)) return snap;
        return { ...snap, exists: () => false, data: () => undefined };
      },
    };
    const store = createFirestoreStore(api as unknown as FirestoreApi, fake.db as unknown as FS.Firestore, { online: () => net.up, uid: () => 'u1' });
    const auth = signedInAt(createLocalAuth({ user: U1, persistKey: null }), NOW - 10_000);
    const put = (path: string, doc: Record<string, unknown>, isCached: boolean) => {
      fake.docs.set(path, doc);
      if (isCached) cached.add(path);
    };
    // u1: some of it cached on this phone (what the screens watched), some only on the server.
    put('members/u1', { code: 'MINT42', joinedAt: NOW - 5000, uid: 'u1' }, true);
    put('users/u1', { ...profileOf(), uid: 'u1', displayName: U1.displayName }, true);
    put('users/u1/plants/pl1', { id: 'pl1', catalogId: 'tulsi', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW }, true);
    put('users/u1/events/e-new', { id: 'e-new', plantId: 'pl1', kind: 'water', at: NOW }, true);
    put('users/u1/events/e-old', { id: 'e-old', plantId: 'pl1', kind: 'water', at: NOW - 90 * 86_400_000 }, false);
    put('photos/u1_0', photo('u1_0', 'u1'), true);
    put('photos/u1_3', photo('u1_3', 'u1'), false);
    put(`plantRequests/rq1`, { id: 'rq1', by: 'u1', name: 'Blue ginger', status: 'new', createdAt: NOW, updatedAt: NOW }, false);
    put(`meters/u1/days/${TODAY - 2}`, { count: 3 }, false);
    put(`meters/u1/days/${TODAY}`, { count: 1 }, true);
    put('stats/u1', { have: 1, planned: 0, gone: 0, lastActiveDay: '2026-12-07' }, true);
    // Another person's records, which stay.
    put('members/u2', { code: 'MINT42', joinedAt: NOW, uid: 'u2' }, false);
    put('users/u2/plants/q1', { id: 'q1', catalogId: 'tulsi', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW }, false);
    put('photos/u2_0', photo('u2_0', 'u2'), false);
    const holding = (uid: string) => [...fake.docs.keys()].filter((p) => p.split('/').some((part) => part === uid || part.startsWith(`${uid}_`))).sort();
    return { fake, store, auth, net, cached, holding, s: { store, auth, clock, uid: 'u1' } };
  }

  it('offline, the run stops before the member step with the connection message; members/u1 and every uncached document stay; online it finishes', async () => {
    const { fake, store, auth, net, holding, s } = firestoreRun();
    const del = vi.spyOn(auth, 'deleteAccount');
    const before = holding('u1');
    fake.state.offline = true;

    const first = await deleteEverything(s);
    expect(first).toMatchObject({ ok: false, reason: 'connection' });
    if (first.ok) return;
    const stoppedAt = DELETE_STEPS.findIndex((x) => x.key === first.failedAt);
    expect(stoppedAt).toBeLessThan(DELETE_STEPS.findIndex((x) => x.key === 'member'));
    expect(first.left).toContain('Your membership');
    expect(fake.docs.has('members/u1')).toBe(true);
    for (const p of ['users/u1/events/e-old', 'photos/u1_3', 'plantRequests/rq1', `meters/u1/days/${TODAY - 2}`]) expect(fake.docs.has(p)).toBe(true);
    expect(holding('u1')).toEqual(before);
    expect(del).not.toHaveBeenCalled();
    // Delete never read this phone's cache, and left nothing queued.
    expect(fake.calls.filter((c) => c.fn === 'getDocs' || c.fn === 'getDoc')).toEqual([]);
    expect(store.pendingWrites()).toBe(0);
    // The pending-delete marker stays, so Settings and the gate offer to finish.
    expect(readPendingDelete()?.uid).toBe('u1');

    fake.state.offline = false;
    net.up = true;
    expect(await deleteEverything(s)).toEqual({ ok: true });
    expect(del).toHaveBeenCalledTimes(1);
    expect(store.pendingWrites()).toBe(0);
    // Only today's count and the marker that names it are left, for the admin's cleanup.
    expect(holding('u1')).toEqual([`left/u1`, `meters/u1/days/${TODAY}`]);
    expect(fake.docs.get('left/u1')).toEqual({ uid: 'u1', day: String(TODAY) });
    for (const p of ['members/u2', 'users/u2/plants/q1', 'photos/u2_0']) expect(fake.docs.has(p)).toBe(true);
    expect(readPendingDelete()).toBeNull();
  });

  it('a connection that drops part way stops before the membership goes; the rerun picks up the rest', async () => {
    const { fake, store, auth, net, s } = firestoreRun();
    net.up = true;
    const del = vi.spyOn(auth, 'deleteAccount');
    const first = await deleteEverything(s, (p) => {
      if (p.kind === 'step' && p.key === 'photos') {
        fake.state.offline = true;
        net.up = false;
      }
    });
    expect(first).toMatchObject({ ok: false, reason: 'connection', failedAt: 'photos' });
    expect(fake.docs.has('users/u1/events/e-old')).toBe(false);
    for (const p of ['members/u1', 'users/u1', 'photos/u1_0', 'photos/u1_3']) expect(fake.docs.has(p)).toBe(true);
    expect(fake.docs.has('left/u1')).toBe(false);
    expect(del).not.toHaveBeenCalled();
    expect(store.pendingWrites()).toBe(0);

    fake.state.offline = false;
    net.up = true;
    expect(await deleteEverything(s)).toEqual({ ok: true });
    for (const p of ['members/u1', 'users/u1', 'photos/u1_0', 'photos/u1_3']) expect(fake.docs.has(p)).toBe(false);
  });

  /** A store whose removes only queue on this phone unless the server must confirm them. */
  function queuing(inner: Store) {
    const queue: string[] = [];
    const store = new Proxy(inner, {
      get(t, k, r) {
        if (k === 'remove') {
          return async (p: string, o?: WriteOptions) => {
            if (o?.confirm === 'server') return t.remove(p, o);
            queue.push(p);
          };
        }
        if (k === 'pendingWrites') return () => queue.length;
        const v = Reflect.get(t, k, r) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as Store;
    return { store, queue };
  }

  it('every delete waits for the server: a run ends with nothing pending and deleteAccount once', async () => {
    const { core, store: local, auth } = makeCore();
    signedInAt(auth, NOW - 10_000);
    await seed(local);
    const { store, queue } = queuing(local);
    const del = vi.spyOn(auth, 'deleteAccount');
    expect(await deleteEverything({ ...core, store, uid: ME.uid })).toEqual({ ok: true });
    expect(queue).toEqual([]);
    expect(store.pendingWrites!()).toBe(0);
    expect(del).toHaveBeenCalledTimes(1);
    expect(await remaining(local)).toEqual(ALL_GONE);
    await othersIntact(local);
  });

  it('a write still pending stops the run before the membership and never calls deleteAccount', async () => {
    const { core, store: local, auth } = makeCore();
    signedInAt(auth, NOW - 10_000);
    await seed(local);
    const { store, queue } = queuing(local);
    queue.push('users/u-asha-test/plants/queued-earlier');
    const del = vi.spyOn(auth, 'deleteAccount');
    const out = await deleteEverything({ ...core, store, uid: ME.uid });
    expect(out).toMatchObject({ ok: false, reason: 'connection', failedAt: 'member', error: 'unavailable' });
    expect(del).not.toHaveBeenCalled();
    expect(await local.get(paths.member(ME.uid))).not.toBeNull();

    // The finish path too: with the membership gone, the account step waits for the queue.
    await local.remove(paths.member(ME.uid));
    const fin = await deleteEverything({ ...core, store, uid: ME.uid });
    expect(fin).toMatchObject({ ok: false, reason: 'connection', failedAt: 'account' });
    expect(del).not.toHaveBeenCalled();

    queue.length = 0;
    expect(await deleteEverything({ ...core, store, uid: ME.uid })).toEqual({ ok: true });
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('a marker refused as already there (an earlier run wrote it) does not stop the run', async () => {
    const gate: { fn: Refuse | null } = { fn: (op, path) => op === 'write' && path === paths.leaver(ME.uid) };
    const { core, store, auth } = makeCore({ refuse: gate });
    signedInAt(auth, NOW - 10_000);
    await seed(store);
    expect(await deleteEverything({ ...core, uid: ME.uid })).toEqual({ ok: true });
    expect(await remaining(store)).toEqual(ALL_GONE);
  });

  it('the sheet says deleting needs a connection and lists what is left', async () => {
    const { core, store: local } = makeCore();
    await seed(local);
    const offline = new Proxy(local, {
      get(t, k, r) {
        const v = Reflect.get(t, k, r) as unknown;
        if (typeof v !== 'function') return v;
        const f = (v as (...a: unknown[]) => unknown).bind(t);
        if (k !== 'list' && k !== 'get') return f;
        return (...a: unknown[]) =>
          (a[a.length - 1] as { source?: string } | undefined)?.source === 'server' ? Promise.reject(new StoreError('unavailable')) : f(...a);
      },
    }) as LocalStore;
    renderAt({ ...core, store: offline }, <SettingsScreen />);
    fireEvent.click(await screen.findByTestId('act-delete-account'));
    fireEvent.change(screen.getByTestId('delete-word'), { target: { value: 'DELETE' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-confirm-delete'));
    });
    expect((await screen.findByTestId('delete-offline')).textContent).toBe(CONNECTION_TEXT);
    expect(CONNECTION_TEXT).toBe('Deleting needs a connection. Part of your data may already be gone. Your account stays until you finish online.');
    expect(screen.getByTestId('delete-left').textContent).toContain('Your membership');
    expect(screen.getByTestId('act-confirm-delete').textContent).toContain('Try again');
    expect(await local.get(paths.member(ME.uid))).not.toBeNull();
  });
});

describe('About', () => {
  it('shows the version once', async () => {
    const { core, store } = makeCore();
    await seed(store);
    renderAt(core, <SettingsScreen />);
    await screen.findByTestId('settings-version');
    const text = document.body.textContent ?? '';
    expect(text.split(APP_VERSION).length - 1).toBe(1);
  });
});

describe('City and usage counts', () => {
  it('changing the city saves it on the profile and says whose climate the tasks follow', async () => {
    const { core, store } = makeCore();
    await seed(store, profileOf({ city: { id: 'pune', name: 'Pune', state: 'Maharashtra', lat: 18.52, lng: 73.86, zone: 'deccan' } }));
    renderAt(core, <SettingsScreen />);
    expect((await screen.findByTestId('settings-city-name')).textContent).toContain('Pune');
    fireEvent.click(screen.getByTestId('act-change-city'));
    const target = searchCities('Chennai', 1)[0]!;
    fireEvent.change(screen.getByTestId('city-search'), { target: { value: 'Chennai' } });
    fireEvent.click(screen.getByTestId(`city-${target.id}`));
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-save-city'));
    });
    expect((await screen.findByTestId('city-saved')).textContent).toContain(`Your tasks now follow ${target.name}'s climate`);
    const p = await store.get<Profile>(paths.user(ME.uid));
    expect(p?.city).toEqual({ id: target.id, name: target.name, state: target.state, lat: target.lat, lng: target.lng, zone: target.zone });
    await waitFor(() => expect(screen.getByTestId('settings-city-name').textContent).toContain(target.name));
  });

  it("the switch shows analyticsOn, switching off stops sending, switching on sends again, and the export holds it", async () => {
    const sink = freshAnalytics();
    setAnalyticsAllowed(true); // as the consent step leaves it
    const { core, store } = makeCore();
    await seed(store, profileOf({ analyticsOn: true }));
    renderAt(core, <SettingsScreen />);
    const sw = await screen.findByTestId('act-toggle-usage');
    expect(sw).toHaveProperty('checked', true);

    track('task_done', { kind: 'water', result: 'done' });
    await waitFor(() => expect(sink.sent.map((s) => s.name)).toContain('task_done'));

    await act(async () => {
      fireEvent.click(sw);
    });
    await waitFor(async () => expect((await store.get<Profile>(paths.user(ME.uid)))?.analyticsOn).toBe(false));
    expect(screen.getByTestId('act-toggle-usage')).toHaveProperty('checked', false);
    sink.sent.length = 0;
    track('task_done', { kind: 'water', result: 'skipped' });
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.sent).toEqual([]);
    expect((await buildExport({ ...core, uid: ME.uid })).profile?.analyticsOn).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByTestId('act-toggle-usage'));
    });
    await waitFor(async () => expect((await store.get<Profile>(paths.user(ME.uid)))?.analyticsOn).toBe(true));
    expect(screen.getByTestId('act-toggle-usage')).toHaveProperty('checked', true);
    track('task_done', { kind: 'water', result: 'done' });
    await waitFor(() => expect(sink.sent.map((s) => s.name)).toContain('task_done'));
    expect((await buildExport({ ...core, uid: ME.uid })).profile?.analyticsOn).toBe(true);
  });

  it('a profile with analyticsOn false shows the switch off', async () => {
    const { core, store } = makeCore();
    await seed(store, profileOf({ analyticsOn: false }));
    renderAt(core, <SettingsScreen />);
    expect(await screen.findByTestId('act-toggle-usage')).toHaveProperty('checked', false);
  });
});

describe('About, privacy and credits', () => {
  it("About shows the guidance line; Report a mistake writes an 'about' report and fires report_mistake", async () => {
    const sink = freshAnalytics();
    setAnalyticsAllowed(true);
    const { core, store } = makeCore();
    await seed(store);
    renderAt(core, <SettingsScreen />);
    const about = await screen.findByTestId('about-guidance');
    expect(about.textContent).toContain(GUIDANCE_LINE);
    expect(GUIDANCE_LINE).toMatch(/general guidance/);
    expect(document.body.textContent ?? '').not.toMatch(new RegExp(['ai', 'drafted'].join('-') + '|' + ['drafted', 'with', 'ai'].join(' '), 'i'));

    fireEvent.click(within(about).getByTestId('act-report-mistake'));
    fireEvent.change(screen.getByTestId('report-text'), { target: { value: 'Neem oil advice seems off.' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-send-report'));
    });
    await waitFor(async () => {
      const reports = (await store.list<Report>(paths.reports)).filter((r) => r.targetId === 'about');
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ by: ME.uid, targetType: 'guide', targetId: 'about', reason: 'Neem oil advice seems off.', status: 'open' });
    });
    await waitFor(() => expect(sink.sent.filter((s) => s.name === 'report_mistake').map((s) => s.params)).toEqual([expect.objectContaining({ where: 'about' })]));
  });

  it('/privacy renders every row of PRIVACY_ROWS', async () => {
    const { core, store } = makeCore();
    await seed(store);
    renderAt(core, <PrivacyScreen />);
    const rows = await screen.findAllByTestId('privacy-row');
    expect(rows).toHaveLength(PRIVACY_ROWS.length);
    PRIVACY_ROWS.forEach((r, i) => {
      expect(rows[i]!.textContent).toContain(r.what);
      expect(rows[i]!.textContent).toContain(r.where);
      expect(rows[i]!.textContent).toContain(r.who);
      expect(rows[i]!.textContent).toContain(r.kept);
    });
    expect(screen.getByTestId('privacy-who-to-ask').textContent).toContain('the app owner');
    expect(document.body.textContent ?? '').not.toMatch(/@/);
  });

  it("credits list each catalogue photo's credit and licence from photoFor, and the packages shipped", () => {
    const [a, b] = [NAMES[0]!, NAMES[1]!];
    registerPhotos({
      [a.id]: { url: '/x/a.jpg', credit: 'Photo by Test Person A', licence: 'CC BY 4.0', source: 'https://example.org/a' },
      [b.id]: { url: '/x/b.jpg', credit: 'Photo by Test Person B', licence: 'CC0', source: 'https://example.org/b' },
    });
    render(<CreditsList />);
    const photos = screen.getAllByTestId('credit-photo');
    const text = photos.map((p) => p.textContent).join('\n');
    expect(text).toContain('Photo by Test Person A');
    expect(text).toContain('CC BY 4.0');
    expect(text).toContain('Photo by Test Person B');
    expect(text).toContain('CC0');
    const pk = screen.getAllByTestId('credit-package');
    expect(pk).toHaveLength(PACKAGES.length);
    for (const name of ['React', 'React Router', 'Firebase', 'SunCalc']) expect(pk.map((p) => p.textContent).join(' ')).toContain(name);
  });
});

describe('Demo', () => {
  it('Export works on the demo data and Delete is replaced by Reset demo', async () => {
    const core = createLocalServices({ demo: true, clock });
    await ensureDemoSeed(core.store as LocalStore, NOW);
    renderAt(core, <SettingsScreen />);
    expect(await screen.findByTestId('act-reset-demo')).toBeTruthy();
    expect(screen.queryByTestId('act-delete-account')).toBeNull();
    expect(screen.queryByTestId('act-sign-out')).toBeNull();
    expect(screen.getByTestId('act-toggle-usage')).toHaveProperty('disabled', true);
    const data = await buildExport({ ...core, uid: core.auth.user()!.uid });
    expect(data.plants.length).toBeGreaterThan(0);

    await (core.store as LocalStore).put(paths.plants(core.auth.user()!.uid), { id: 'extra', catalogId: null, status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW });
    fireEvent.click(screen.getByTestId('act-reset-demo'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-confirm-reset'));
    });
    await waitFor(async () => expect(await core.store.get(`${paths.plants(core.auth.user()!.uid)}/extra`)).toBeNull());
  });
});
