import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getPlant, isStub } from '../catalog/core';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import { StoreError, type Photos, type Store } from '../data/core/store';
import { epochDay } from '../domain/dates';
import { PRIVACY_ROWS } from '../domain/privacy';
import type { Ms, PlantRequest, Report, Stats, VisionState } from '../domain/types';
import { ToastProvider } from '../ui';
import {
  ANSWERED_KEEP_DAYS,
  AdminScreen,
  INVITE_ALPHABET,
  METER_FLOOR_DAY,
  METER_KEEP_DAYS,
  checkDraft,
  clearOldAnswered,
  clearOldMeters,
  clearReport,
  clearRequest,
  meterOwners,
  newInviteCode,
  sumStats,
  targetPath,
} from './index';
import { clearLeftDays } from './actions';
import { createLocalAuth } from '../data/core/localAuth';
import { createLocalStore } from '../data/core/localStore';
import { __resetDeleteForTest, deleteEverything } from '../settings/deleteAll';

const ADMIN = 'u-admin-1';
const MEMBER = 'u-member-2';
const NOW: Ms = new Date(2026, 11, 7, 10, 0).getTime();
const TODAY = epochDay(NOW);
const DAY = 86_400_000;

const text = (el: Element | null | undefined) => el?.textContent ?? '';

/**
 * A store that records every call. s39: it no longer fakes the `listIds` the spine never had (finding
 * data-3), so the cleanup is tested with exactly the Store both adapters offer.
 */
function spyStore(inner: Store) {
  const calls: string[] = [];
  const handler: ProxyHandler<Store> = {
    get(t, k, r) {
      const v = Reflect.get(t, k, r) as unknown;
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        calls.push(`${String(k)} ${String(a[0])}`);
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  };
  return { store: new Proxy(inner, handler), calls };
}

function fakePhotos(): Photos {
  return {
    async save() {
      return { photoId: 'x', thumb: '' };
    },
    async url(id: string) {
      return `blob:test/${id}`;
    },
    async remove() {},
    async forVision() {
      return { mediaType: 'image/jpeg' as const, data: '' };
    },
  };
}

type Made = { core: CoreServices; calls: string[] };

async function make(opts: { admin?: boolean } = {}): Promise<Made> {
  const uid = opts.admin === false ? MEMBER : ADMIN;
  const base = createLocalServices({ user: { uid, displayName: 'Asha Test' }, clock: { now: () => NOW } });
  const { store, calls } = spyStore(base.store);
  await store.set(paths.user(uid), { uid, displayName: 'Asha Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW });
  await store.set(paths.member(uid), { code: 'TESTCODE', joinedAt: NOW, uid });
  if (opts.admin !== false) await store.set(paths.admin(uid), { note: 'test' });
  calls.length = 0;
  return { core: { ...base, store, photos: fakePhotos() }, calls };
}

function renderAdmin(core: CoreServices, path = '/admin') {
  return render(
    <MemoryRouter initialEntries={[path]}>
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

const req = (id: string, fields: Partial<PlantRequest>): PlantRequest => ({
  id,
  by: MEMBER,
  name: 'Tulsi',
  status: 'new',
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  ...fields,
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => cleanup());

describe('Admin: who may open it', () => {
  it('a non-admin sees "This page is for the admin" and no query is made', async () => {
    const { core, calls } = await make({ admin: false });
    renderAdmin(core);
    expect(text(await screen.findByTestId('admin-refused'))).toContain('This page is for the admin');
    await new Promise((r) => setTimeout(r, 20));
    const own = /^(get|watchDoc) (users|admins|members)\/u-member-2$/;
    expect(calls.filter((c) => !own.test(c))).toEqual([]);
    expect(screen.queryByTestId('admin-requests')).toBeNull();
  });
});

describe('Admin: plant requests', () => {
  it('shows a request with its photo, newest first; Accept sets "accepted" with the note', async () => {
    const { core } = await make();
    await core.store.put(paths.plantRequests, req('r-old', { name: 'Old fern', createdAt: NOW - 5 * DAY }));
    await core.store.put(paths.plantRequests, req('r-new', { name: 'Blue ginger', note: 'Saw it at a nursery', photoId: `${MEMBER}_3` }));
    renderAdmin(core);
    const card = await screen.findByTestId('request-r-new');
    const img = (await within(card).findByTestId('request-photo')) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(`blob:test/${MEMBER}_3`);
    const order = screen.getAllByTestId(/^request-r-/).map((e) => e.getAttribute('data-testid'));
    expect(order).toEqual(['request-r-new', 'request-r-old']);

    fireEvent.change(within(card).getByTestId('request-note'), { target: { value: 'Will add it in the next update' } });
    fireEvent.click(within(card).getByTestId('act-accept-request'));
    await waitFor(async () => {
      const r = await core.store.get<PlantRequest>(`${paths.plantRequests}/r-new`);
      expect(r?.status).toBe('accepted');
      expect(r?.adminNote).toBe('Will add it in the next update');
      expect(r?.updatedAt).toBe(NOW);
    });
  });

  it('Decline sets "declined"', async () => {
    const { core } = await make();
    await core.store.put(paths.plantRequests, req('r1', { name: 'Plastic plant' }));
    renderAdmin(core);
    fireEvent.click(await screen.findByTestId('act-decline-request'));
    await waitFor(async () => expect((await core.store.get<PlantRequest>(`${paths.plantRequests}/r1`))?.status).toBe('declined'));
  });

  it('Mark as added on an accepted request whose plant is in the catalogue sets "added" with the catalogId', async () => {
    const { core } = await make();
    await core.store.put(paths.plantRequests, req('r1', { name: 'tulsi', status: 'accepted' }));
    await core.store.put(paths.plantRequests, req('r2', { name: 'Zzyzx unknown bush', status: 'accepted', createdAt: NOW - 2 * DAY }));
    renderAdmin(core);
    const missing = await screen.findByTestId('request-r2');
    expect((within(missing).getByTestId('act-mark-added') as HTMLButtonElement).disabled).toBe(true);
    const card = screen.getByTestId('request-r1');
    expect((within(card).getByTestId('request-match') as HTMLSelectElement).value).toBe('tulsi');
    fireEvent.click(within(card).getByTestId('act-mark-added'));
    await waitFor(async () => {
      const r = await core.store.get<PlantRequest>(`${paths.plantRequests}/r1`);
      expect(r?.status).toBe('added');
      expect(r?.catalogId).toBe('tulsi');
    });
  });

  it('the paste route runs validatePlant, lists faults by field, and on success writes catalogExtra/{id}', async () => {
    const tulsi = getPlant('tulsi');
    if (!tulsi || isStub(tulsi)) throw new Error('fixture: tulsi needs a full record');
    const draft = { ...structuredClone(tulsi), id: 'test-blue-ginger', english: 'Blue ginger (test)' };
    const bad: Record<string, unknown> = { ...structuredClone(draft), hindi: 'not devanagari' };
    delete bad.water;

    const { core } = await make();
    renderAdmin(core);
    fireEvent.click(await screen.findByTestId('act-paste-plant'));
    const area = await screen.findByTestId('paste-json');
    fireEvent.change(area, { target: { value: JSON.stringify(bad) } });
    fireEvent.click(screen.getByTestId('act-validate-plant'));
    const faults = await screen.findByTestId('paste-faults');
    expect(text(within(faults).getByTestId('fault-hindi'))).toContain('not in Devanagari');
    expect(text(within(faults).getByTestId('fault-water'))).toContain('missing topic');
    expect(screen.queryByTestId('act-save-plant')).toBeNull();
    expect(await core.store.get('catalogExtra/test-blue-ginger')).toBeNull();

    fireEvent.change(area, { target: { value: JSON.stringify(draft) } });
    fireEvent.click(screen.getByTestId('act-validate-plant'));
    expect(text(await screen.findByTestId('paste-ok'))).toContain('Blue ginger (test)');
    fireEvent.click(screen.getByTestId('act-save-plant'));
    await waitFor(async () => expect((await core.store.get<{ id: string }>('catalogExtra/test-blue-ginger'))?.id).toBe('test-blue-ginger'));
    expect(getPlant('test-blue-ginger')).not.toBeNull();
  });

  it('checkDraft reports bad JSON as one fault', () => {
    expect(checkDraft('{ nope').faults[0]?.field).toBe('JSON');
  });

  it('s39: a declined request with a photo offers Clear; after the confirm the request and photos/{photoId} are gone', async () => {
    const { core } = await make();
    const photoId = `${MEMBER}_4`;
    await core.store.set(paths.photo(photoId), { id: photoId, owner: MEMBER, kind: 'request', visibility: 'private', bytes: new Uint8Array(4), w: 4, h: 4, createdAt: NOW - DAY });
    await core.store.put(paths.plantRequests, req('r-dec', { name: 'Balcony mystery', status: 'declined', photoId, adminNote: 'Not a plant we can guide' }));
    await core.store.put(paths.plantRequests, req('r-new', { name: 'Kadi patta', createdAt: NOW - 2 * DAY }));
    renderAdmin(core);
    const card = await screen.findByTestId('request-r-dec');
    expect(within(screen.getByTestId('request-r-new')).queryByTestId('act-clear-request')).toBeNull();
    fireEvent.click(within(card).getByTestId('act-clear-request'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(text(dialog)).toContain('photo sent with it');
    // Cancel keeps everything.
    fireEvent.click(within(dialog).getByTestId('act-cancel-confirm'));
    expect(await core.store.get(`${paths.plantRequests}/r-dec`)).not.toBeNull();
    fireEvent.click(within(screen.getByTestId('request-r-dec')).getByTestId('act-clear-request'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(async () => expect(await core.store.get(`${paths.plantRequests}/r-dec`)).toBeNull());
    expect(await core.store.get(paths.photo(photoId))).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('request-r-dec')).toBeNull());
    expect(await core.store.get(`${paths.plantRequests}/r-new`)).not.toBeNull();
  });

  it('s39: accepted and added requests offer Clear too; clearRequest refuses a new one', async () => {
    const { core } = await make();
    await core.store.put(paths.plantRequests, req('r-acc', { name: 'Zzyzx unknown bush', status: 'accepted' }));
    await core.store.put(paths.plantRequests, req('r-add', { name: 'Tulsi', status: 'added', catalogId: 'tulsi', createdAt: NOW - 3 * DAY }));
    renderAdmin(core);
    expect(within(await screen.findByTestId('request-r-acc')).getByTestId('act-clear-request')).toBeTruthy();
    expect(within(screen.getByTestId('request-r-add')).getByTestId('act-clear-request')).toBeTruthy();
    await expect(clearRequest(core, req('r-x', { status: 'new' }))).rejects.toThrow();
  });

  it('s39: a request whose photo is already gone still clears (an earlier try stopped part way)', async () => {
    const { core } = await make();
    await core.store.put(paths.plantRequests, req('r1', { status: 'declined', photoId: `${MEMBER}_9` }));
    await clearRequest(core, req('r1', { status: 'declined', photoId: `${MEMBER}_9` }));
    expect(await core.store.get(`${paths.plantRequests}/r1`)).toBeNull();
  });
});

describe('Admin: reports', () => {
  async function seed(core: CoreServices) {
    const s = core.store;
    await s.put(paths.posts, { id: 'p1', by: MEMBER, byName: 'Ravi Test', text: 'Miracle powder, DM me', plantIds: [], hidden: false, createdAt: NOW });
    await s.put(paths.comments('p1'), { id: 'c1', by: MEMBER, byName: 'Ravi Test', text: 'Rude words here', hidden: false, createdAt: NOW });
    await s.put(paths.listings, { id: 'l1', seller: MEMBER, sellerName: 'Green Corner Test', title: 'Fake orchid', hidden: false });
    const rep = (id: string, f: Partial<Report>): Report => ({ id, by: ADMIN, targetType: 'post', targetId: 'p1', reason: 'Spam', status: 'open', createdAt: NOW, ...f });
    await s.put(paths.reports, rep('rp', {}));
    await s.put(paths.reports, rep('rc', { targetType: 'comment', targetId: 'p1/c1', reason: 'Rude' }));
    await s.put(paths.reports, rep('rl', { targetType: 'listing', targetId: 'l1', reason: 'Not a real plant' }));
    await s.put(paths.reports, rep('rg', { targetType: 'guide', targetId: 'tulsi', reason: 'Watering: says every day, too often in winter' }));
    await s.put(paths.reports, rep('ra', { targetType: 'guide', targetId: 'about', reason: 'The names are mixed up' }));
    await s.put(paths.reports, rep('rx', { reason: 'Old one', status: 'closed' }));
  }

  it('shows open reports grouped with their target; a guide report shows the plant and the topic', async () => {
    const { core } = await make();
    await seed(core);
    renderAdmin(core, '/admin?tab=reports');
    const post = await screen.findByTestId('report-rp');
    expect(text(await within(post).findByTestId('report-target'))).toContain('Miracle powder');
    expect(text(post)).toContain('Spam');
    expect(within(screen.getByTestId('reports-comment')).getByTestId('report-rc')).toBeTruthy();
    expect(text(await within(screen.getByTestId('report-rc')).findByTestId('report-target'))).toContain('Rude words here');
    expect(text(await within(screen.getByTestId('report-rl')).findByTestId('report-target'))).toContain('Fake orchid');
    const guide = screen.getByTestId('report-rg');
    expect(text(within(guide).getByTestId('report-target'))).toContain('Tulsi');
    expect(text(within(guide).getByTestId('report-topic'))).toContain('Watering');
    expect(text(within(screen.getByTestId('report-ra')).getByTestId('report-target'))).toBe('General');
    expect(screen.queryByTestId('report-rx')).toBeNull();
    expect(document.body.textContent?.toLowerCase()).not.toContain(['ai', 'drafted'].join('-'));
  });

  it('Hide sets hidden true and Restore sets it false, on a post, a comment and a listing', async () => {
    const { core } = await make();
    await seed(core);
    renderAdmin(core, '/admin?tab=reports');
    for (const [rid, path] of [
      ['rp', 'posts/p1'],
      ['rc', 'posts/p1/comments/c1'],
      ['rl', 'listings/l1'],
    ] as const) {
      const card = await screen.findByTestId(`report-${rid}`);
      fireEvent.click(await within(card).findByTestId('act-hide-content'));
      await waitFor(async () => expect((await core.store.get<{ hidden: boolean }>(path))?.hidden).toBe(true));
      fireEvent.click(await within(screen.getByTestId(`report-${rid}`)).findByTestId('act-restore-content'));
      await waitFor(async () => expect((await core.store.get<{ hidden: boolean }>(path))?.hidden).toBe(false));
    }
  });

  it('Close sets the report status "closed" and it leaves the queue', async () => {
    const { core } = await make();
    await seed(core);
    renderAdmin(core, '/admin?tab=reports');
    fireEvent.click(within(await screen.findByTestId('report-rg')).getByTestId('act-close-report'));
    await waitFor(async () => expect((await core.store.get<Report>('reports/rg'))?.status).toBe('closed'));
    await waitFor(() => expect(screen.queryByTestId('report-rg')).toBeNull());
  });

  it('s39: a closed report waits under Closed with Clear; after the confirm it is gone; open ones offer no Clear', async () => {
    const { core } = await make();
    await seed(core);
    renderAdmin(core, '/admin?tab=reports');
    const closed = await screen.findByTestId('closed-rx');
    expect(within(screen.getByTestId('reports-closed')).getByTestId('closed-rx')).toBeTruthy();
    expect(text(closed)).toContain('Old one');
    expect(within(await screen.findByTestId('report-rp')).queryByTestId('act-clear-report')).toBeNull();
    fireEvent.click(within(closed).getByTestId('act-clear-report'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(async () => expect(await core.store.get('reports/rx')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('closed-rx')).toBeNull());
    expect(await core.store.get('reports/rp')).not.toBeNull();
    await expect(clearReport(core, { id: 'rp', status: 'open' })).rejects.toThrow();
  });

  it('s39: Close then Clear: a report just closed moves under Closed and can be cleared', async () => {
    const { core } = await make();
    await seed(core);
    renderAdmin(core, '/admin?tab=reports');
    fireEvent.click(within(await screen.findByTestId('report-rg')).getByTestId('act-close-report'));
    const closed = await screen.findByTestId('closed-rg');
    fireEvent.click(within(closed).getByTestId('act-clear-report'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(async () => expect(await core.store.get('reports/rg')).toBeNull());
  });

  it('targetPath maps each target type', () => {
    expect(targetPath({ targetType: 'post', targetId: 'p' })).toBe('posts/p');
    expect(targetPath({ targetType: 'comment', targetId: 'p/c' })).toBe('posts/p/comments/c');
    expect(targetPath({ targetType: 'comment', targetId: 'posts/p/comments/c' })).toBe('posts/p/comments/c');
    expect(targetPath({ targetType: 'listing', targetId: 'l' })).toBe('listings/l');
    expect(targetPath({ targetType: 'guide', targetId: 'tulsi' })).toBeNull();
  });
});

describe('Admin: invites', () => {
  const CODE = new RegExp(`^[${INVITE_ALPHABET}]{8}$`);

  it('the code alphabet leaves out 0, O, 1, I and L', () => {
    for (const ch of ['0', 'O', '1', 'I', 'L']) expect(INVITE_ALPHABET).not.toContain(ch);
    const all = newInviteCode((n) => Array.from({ length: n }, (_, i) => i * 4));
    expect(all).toMatch(CODE);
    for (let i = 0; i < 50; i++) expect(newInviteCode()).toMatch(CODE);
  });

  it('New invite code writes invites/{code} with active true; Switch off sets it false', async () => {
    const { core } = await make();
    renderAdmin(core, '/admin?tab=invites');
    fireEvent.change(await screen.findByTestId('invite-note'), { target: { value: 'Balcony group' } });
    fireEvent.click(screen.getByTestId('act-new-invite'));
    const codeEl = await screen.findByTestId('invite-code');
    const code = text(codeEl);
    expect(code).toMatch(CODE);
    const inv = await core.store.get<{ active: boolean; note: string }>(paths.invite(code));
    expect(inv?.active).toBe(true);
    expect(inv?.note).toBe('Balcony group');
    expect(text(screen.getByTestId(`invite-${code}`))).toContain('Balcony group');

    fireEvent.click(screen.getByTestId('act-switch-off-invite'));
    await waitFor(async () => expect((await core.store.get<{ active: boolean }>(paths.invite(code)))?.active).toBe(false));
    expect(await screen.findByTestId('act-switch-on-invite')).toBeTruthy();
  });
});

describe('Admin: counts', () => {
  const today = '2026-12-07';

  async function seed(core: CoreServices) {
    const s = core.store;
    const st = (have: number, planned: number, gone: number, lastActiveDay: string): Stats => ({ have, planned, gone, lastActiveDay });
    await s.set(paths.stat('u1'), st(3, 1, 2, today));
    await s.set(paths.stat('u2'), st(1, 0, 1, '2026-12-01'));
    await s.set(paths.stat('u3'), st(2, 2, 0, '2026-11-20'));
    await s.set(paths.member('u1'), { code: 'X', joinedAt: NOW, uid: 'u1' });
    await s.set(paths.member('u2'), { code: 'X', joinedAt: NOW, uid: 'u2' });
    await s.set(paths.meterAllDay(TODAY), { count: 5 });
  }

  it('shows members, active people, plant totals, photo checks today and the paused state with Clear', async () => {
    const { core } = await make();
    await seed(core);
    await core.store.set(paths.appStateVision, { paused: 'credits', at: NOW - 2 * DAY } satisfies VisionState);
    renderAdmin(core, '/admin?tab=counts');
    // members: u1, u2 and the admin's own members document
    await waitFor(() => expect(text(screen.getByTestId('count-members'))).toContain('3'));
    expect(text(screen.getByTestId('count-active'))).toContain('2');
    expect(text(screen.getByTestId('count-have'))).toContain('6');
    expect(text(screen.getByTestId('count-planned'))).toContain('3');
    expect(text(screen.getByTestId('count-gone'))).toContain('3');
    await waitFor(() => expect(text(screen.getByTestId('count-photos'))).toContain('5'));
    expect(text(await screen.findByTestId('vision-paused-line'))).toBe('Photo help paused since 5 Dec: credits used up');

    fireEvent.click(screen.getByTestId('act-clear-vision'));
    await waitFor(async () => {
      const v = await core.store.get<VisionState>(paths.appStateVision);
      expect(v).toEqual({ paused: null, at: NOW });
    });
    expect(await screen.findByTestId('vision-ok')).toBeTruthy();
  });

  it('names a refused key', async () => {
    const { core } = await make();
    await core.store.set(paths.appStateVision, { paused: 'key', at: NOW } satisfies VisionState);
    renderAdmin(core, '/admin?tab=counts');
    expect(text(await screen.findByTestId('vision-paused-line'))).toContain('the key was refused');
  });

  it('"Clear counts older than 60 days" deletes only meter days older than 60 days', async () => {
    const { core } = await make();
    await seed(core);
    const days = [TODAY - 90, TODAY - 61, TODAY - 60, TODAY - 5, TODAY];
    for (const owner of ['_all', 'u1', 'u2']) for (const d of days) await core.store.set(paths.meterDay(owner, d), { count: 1 });
    renderAdmin(core, '/admin?tab=counts');
    fireEvent.click(await screen.findByTestId('act-clear-counts'));
    await waitFor(async () => expect(await core.store.get(paths.meterDay('u2', TODAY - 61))).toBeNull());
    for (const owner of ['_all', 'u1', 'u2']) {
      expect(await core.store.get(paths.meterDay(owner, TODAY - 90))).toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 61))).toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 60))).not.toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 5))).not.toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY))).not.toBeNull();
    }
    expect(document.body.textContent).toContain('Cleared 6 old days for the group total and 3 people');
  });

  it('s39 check 2: takes uids from members and _all, deletes every day older than 60 for each, with no listIds', async () => {
    const { core, calls } = await make();
    expect('listIds' in core.store).toBe(false);
    // u4: a member who uses Photo help and never sends a request or report (data-3, harm-1 part a).
    await core.store.set(paths.member('u4'), { code: 'X', joinedAt: NOW, uid: 'u4' });
    await core.store.set(paths.stat('u4'), { have: 1, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
    const old = [METER_FLOOR_DAY, METER_FLOOR_DAY + 1, TODAY - 90, TODAY - 85, TODAY - 71, TODAY - 61];
    for (const owner of ['_all', 'u4', ADMIN]) for (const d of [...old, TODAY - 60, TODAY]) await core.store.set(paths.meterDay(owner, d), { count: 4 });
    calls.length = 0;
    const owners = await meterOwners({ ...core, uid: ADMIN });
    expect(owners.uids.sort()).toEqual([ADMIN, 'u4'].sort());
    expect(owners.missing).toBe(0);
    const n = await clearOldMeters(core, owners.uids);
    const made = [...calls];
    expect(n).toBe(old.length * 3);
    for (const owner of ['_all', 'u4', ADMIN]) {
      for (const d of old) expect(await core.store.get(paths.meterDay(owner, d))).toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 60))).toEqual({ count: 4 });
      expect(await core.store.get(paths.meterDay(owner, TODAY))).toEqual({ count: 4 });
    }
    // The owners come from members alone; the days are found with counts, never one get per day.
    expect(made.filter((c) => c.startsWith('list '))).toEqual([`list ${paths.members}`]);
    expect(made.some((c) => c.includes(paths.plantRequests) || c.includes(paths.reports))).toBe(false);
    expect(made.filter((c) => c.startsWith('get '))).toEqual([]);
    expect(made.filter((c) => c.startsWith('count meters/')).length).toBeLessThan(80);
  });

  it('s39: the cleanup scans each member from the floor, whenever they were first seen (no per-phone cutoff)', async () => {
    const { core } = await make();
    await core.store.set(paths.member('u5'), { code: 'X', joinedAt: NOW, uid: 'u5' });
    await clearOldMeters(core, (await meterOwners(core)).uids);
    // A later member with an old day (data-3 point 5): the second run still reaches it.
    await core.store.set(paths.member('u6'), { code: 'X', joinedAt: NOW, uid: 'u6' });
    await core.store.set(paths.meterDay('u6', TODAY - 95), { count: 2 });
    expect(await clearOldMeters(core, (await meterOwners(core)).uids)).toBe(1);
    expect(await core.store.get(paths.meterDay('u6', TODAY - 95))).toBeNull();
  });

  it('s39: a members document without a uid is counted as missing, and the toast says so', async () => {
    const { core } = await make();
    await core.store.set(paths.member('u8'), { code: 'X', joinedAt: NOW });
    expect((await meterOwners(core)).missing).toBe(1);
    renderAdmin(core, '/admin?tab=counts');
    fireEvent.click(await screen.findByTestId('act-clear-counts'));
    await waitFor(() => expect(document.body.textContent).toContain('1 member joined before the app kept their id, so their counts were not checked'));
  });

  it('s44: the cleanup deletes the day a person deleted their account, then the marker; a marker for today waits', async () => {
    const { core, calls } = await make();
    // u7 deleted their account 3 days ago, u9 today; u8 is a member whose days stay.
    await core.store.set(paths.leaver('u7'), { uid: 'u7', day: String(TODAY - 3) });
    await core.store.set(paths.meterDay('u7', TODAY - 3), { count: 5 });
    await core.store.set(paths.leaver('u9'), { uid: 'u9', day: String(TODAY) });
    await core.store.set(paths.meterDay('u9', TODAY), { count: 2 });
    await core.store.set(paths.meterDay('u8', TODAY - 3), { count: 1 });
    calls.length = 0;
    expect(await clearLeftDays(core)).toBe(1);
    expect(calls.filter((c) => c.startsWith('list '))).toEqual([`list ${paths.left}`]);
    expect(await core.store.get(paths.meterDay('u7', TODAY - 3))).toBeNull();
    expect(await core.store.get(paths.leaver('u7'))).toBeNull();
    expect(await core.store.get(paths.meterDay('u9', TODAY))).toEqual({ count: 2 });
    expect(await core.store.get(paths.leaver('u9'))).toEqual({ uid: 'u9', day: String(TODAY) });
    expect(await core.store.get(paths.meterDay('u8', TODAY - 3))).toEqual({ count: 1 });
    expect(await clearLeftDays(core)).toBe(0);
  });

  it('s44: "Clear counts older than 60 days" also clears past left markers and the toast says how many', async () => {
    const { core } = await make();
    await seed(core);
    // s48: a marker waits until its day plus one has passed (the phone's clock may be a day out), so
    // these markers are two days old; at one day old (the s44 version of this test) they wait.
    for (const u of ['u7', 'u10']) {
      await core.store.set(paths.leaver(u), { uid: u, day: String(TODAY - 2) });
      await core.store.set(paths.meterDay(u, TODAY - 2), { count: 3 });
    }
    renderAdmin(core, '/admin?tab=counts');
    const button = await screen.findByTestId('act-clear-counts');
    expect(document.body.textContent).toContain("clears the counts of anyone who deleted their account");
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toContain("Cleared the counts of 2 deleted accounts"));
    for (const u of ['u7', 'u10']) {
      expect(await core.store.get(paths.meterDay(u, TODAY - 2))).toBeNull();
      expect(await core.store.get(paths.leaver(u))).toBeNull();
    }
  });

  it('s39: "Clear answered items older than 60 days" removes old decided requests with photos and old closed reports', async () => {
    const { core } = await make();
    const old = NOW - (ANSWERED_KEEP_DAYS + 1) * DAY;
    const recent = NOW - 10 * DAY;
    const pid = `${MEMBER}_5`;
    await core.store.set(paths.photo(pid), { id: pid, owner: MEMBER, kind: 'request', visibility: 'private', createdAt: old });
    await core.store.put(paths.plantRequests, req('q-old', { status: 'declined', photoId: pid, createdAt: old, updatedAt: old }));
    await core.store.put(paths.plantRequests, req('q-added', { status: 'added', createdAt: old, updatedAt: old }));
    await core.store.put(paths.plantRequests, req('q-recent', { status: 'declined', createdAt: old, updatedAt: recent }));
    await core.store.put(paths.plantRequests, req('q-new', { status: 'new', createdAt: old, updatedAt: old }));
    const rep = (id: string, status: Report['status'], createdAt: Ms): Report => ({ id, by: MEMBER, targetType: 'guide', targetId: 'tulsi', reason: 'Watering: too much', status, createdAt });
    await core.store.put(paths.reports, rep('p-old', 'closed', old));
    await core.store.put(paths.reports, rep('p-recent', 'closed', recent));
    await core.store.put(paths.reports, rep('p-open', 'open', old));

    renderAdmin(core, '/admin?tab=counts');
    fireEvent.click(await screen.findByTestId('act-clear-answered'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(() => expect(document.body.textContent).toContain('Cleared 2 requests and 1 report'));
    for (const gone of ['plantRequests/q-old', 'plantRequests/q-added', `photos/${pid}`, 'reports/p-old']) expect(await core.store.get(gone)).toBeNull();
    for (const kept of ['plantRequests/q-recent', 'plantRequests/q-new', 'reports/p-recent', 'reports/p-open']) expect(await core.store.get(kept)).not.toBeNull();
    expect(await clearOldAnswered(core)).toEqual({ requests: 0, reports: 0 });
  });

  it('s39: the privacy rows promise what Admin can clear', () => {
    const asked = PRIVACY_ROWS.find((r) => r.what.startsWith('Plant requests'));
    const counts = PRIVACY_ROWS.find((r) => r.what.includes('daily photo counts'));
    // Requests: cleared once answered (Clear on any non-new request, with its photo). Reports: once closed.
    expect(asked?.kept).toContain('the owner clears it, once the request is answered or the report closed');
    expect(asked?.kept).toContain("a request's photo goes with it");
    // Counts: the cleanup keeps METER_KEEP_DAYS and reaches every member.
    expect(METER_KEEP_DAYS).toBe(60);
    expect(counts?.kept).toContain(`Counts: ${METER_KEEP_DAYS} days`);
    expect(counts?.kept).toContain('for every member');
  });

  it('sumStats counts active people over the last 7 days, today included', () => {
    const t = sumStats(
      [
        { have: 1, planned: 0, gone: 0, lastActiveDay: '2026-12-01' },
        { have: 0, planned: 0, gone: 0, lastActiveDay: '2026-11-30' },
      ],
      NOW,
    );
    expect(t).toEqual({ people: 2, active7: 1, have: 1, planned: 0, gone: 0 });
  });
});

describe('s48: the left marker on a retried Delete and a phone clock near midnight', () => {
  const LEAVER = 'u-leaver-48';
  const OTHER = 'u-member-48';
  const D = epochDay(NOW);
  const at = (day: number) => day * DAY + 10 * 3_600_000; // 10:00 UTC on that meter day

  /**
   * A store that stands in for the rules this test needs: the marker's day must be within one day of
   * the server's (the clock here), and the members delete can be made to fail once.
   */
  function setup() {
    let now = at(D);
    const clock = { now: () => now };
    const gate = { memberFails: false };
    const store = createLocalStore({
      persist: false,
      refuse: (op, path, doc) => {
        if (op !== 'write') return false;
        if (path === paths.member(LEAVER) && gate.memberFails) return true;
        if (path.startsWith('left/') && doc) {
          const day = Number((doc as { day?: unknown }).day);
          return !(Math.abs(day - epochDay(now)) <= 1);
        }
        return false;
      },
    });
    const auth = Object.assign(createLocalAuth({ user: { uid: LEAVER, displayName: 'Tara Test' }, persistKey: null }), {
      signedInAt: async () => now - 1000,
    });
    return { store, auth, clock, gate, setNow: (ms: number) => (now = ms) };
  }

  it('check 3: a Delete retried on a later day moves the marker there, and the cleanup two days later leaves no meter day', async () => {
    __resetDeleteForTest();
    const { store, auth, clock, gate, setNow } = setup();
    await store.set(paths.member(LEAVER), { code: 'X', joinedAt: at(D) - 5 * DAY, uid: LEAVER });
    await store.set(paths.member(OTHER), { code: 'X', joinedAt: at(D) - 5 * DAY, uid: OTHER });
    await store.set(paths.meterDay(LEAVER, D - 1), { count: 2 });
    await store.set(paths.meterDay(LEAVER, D), { count: 1 });
    await store.set(paths.meterDay(OTHER, D), { count: 4 });

    // Run 1 on day D stops once the marker is written: the membership delete fails.
    gate.memberFails = true;
    const first = await deleteEverything({ store, auth, clock, uid: LEAVER });
    expect(first).toMatchObject({ ok: false, failedAt: 'member' });
    expect(await store.get(paths.leaver(LEAVER))).toEqual({ uid: LEAVER, day: String(D) });
    expect(await store.get(paths.member(LEAVER))).not.toBeNull();

    // Three days on, still a member, the person used Photo help and then retries Delete.
    const later = D + 3;
    setNow(at(later));
    await store.set(paths.meterDay(LEAVER, later), { count: 3 });
    gate.memberFails = false;
    __resetDeleteForTest();
    expect(await deleteEverything({ store, auth, clock, uid: LEAVER })).toEqual({ ok: true });
    expect(await store.get(paths.leaver(LEAVER))).toEqual({ uid: LEAVER, day: String(later) });
    expect(await store.get(paths.member(LEAVER))).toBeNull();
    expect(await store.get(paths.meterDay(LEAVER, later))).toEqual({ count: 3 });

    // The admin's cleanup the next day waits: the marker's day plus one has not passed.
    const admin = { store, clock };
    setNow(at(later + 1));
    expect(await clearLeftDays(admin)).toBe(0);
    expect(await store.get(paths.meterDay(LEAVER, later))).toEqual({ count: 3 });

    // Two days later it clears every day of that uid, then the marker.
    setNow(at(later + 2));
    expect(await clearLeftDays(admin)).toBe(1);
    expect(await store.list(paths.meterDays(LEAVER))).toEqual([]);
    expect(await store.get(paths.leaver(LEAVER))).toBeNull();
    expect(await store.get(paths.meterDay(OTHER, D))).toEqual({ count: 4 });
    __resetDeleteForTest();
  });

  it('a phone clock a day behind the server still marks the run; a clock two days out is refused and the run goes on', async () => {
    __resetDeleteForTest();
    const { store, auth, clock } = setup();
    await store.set(paths.member(LEAVER), { code: 'X', joinedAt: at(D) - 5 * DAY, uid: LEAVER });
    // The phone reads 23:50 UTC on D - 1; the server (the refuse gate's clock) is on D.
    const phone = { now: () => (D - 1) * DAY + 23 * 3_600_000 + 50 * 60_000 };
    expect(await deleteEverything({ store, auth: Object.assign(auth, { signedInAt: async () => phone.now() - 1000 }), clock: phone, uid: LEAVER })).toEqual({ ok: true });
    expect(await store.get(paths.leaver(LEAVER))).toEqual({ uid: LEAVER, day: String(D - 1) });
    void clock;

    __resetDeleteForTest();
    const two = setup();
    await two.store.set(paths.member(LEAVER), { code: 'X', joinedAt: at(D) - 5 * DAY, uid: LEAVER });
    const off = { now: () => at(D + 2) };
    expect(await deleteEverything({ store: two.store, auth: Object.assign(two.auth, { signedInAt: async () => off.now() - 1000 }), clock: off, uid: LEAVER })).toEqual({ ok: true });
    expect(await two.store.get(paths.leaver(LEAVER))).toBeNull();
    expect(await two.store.get(paths.member(LEAVER))).toBeNull();
    __resetDeleteForTest();
  });

  it('check 4: clearLeftDays removes every meter day of a uid with a past marker, its own day included, and leaves members alone', async () => {
    // A plain store: the markers are seeded as the rules wrote them on their own days.
    const store = createLocalStore({ persist: false });
    const clock = { now: () => at(D) };
    // u-a: the phone wrote day D - 3 a minute before UTC midnight; the server counted D - 2 as well.
    await store.set(paths.leaver('u-a'), { uid: 'u-a', day: String(D - 3) });
    for (const d of [METER_FLOOR_DAY, D - 40, D - 3, D - 2]) await store.set(paths.meterDay('u-a', d), { count: 1 });
    // u-b: a marker from yesterday waits (its day plus one is today).
    await store.set(paths.leaver('u-b'), { uid: 'u-b', day: String(D - 1) });
    await store.set(paths.meterDay('u-b', D - 1), { count: 2 });
    // u-c: a member again (or a Delete that stopped before the membership went): days and marker stay.
    await store.set(paths.member('u-c'), { code: 'X', joinedAt: at(D) - 9 * DAY, uid: 'u-c' });
    await store.set(paths.leaver('u-c'), { uid: 'u-c', day: String(D - 5) });
    for (const d of [D - 5, D]) await store.set(paths.meterDay('u-c', d), { count: 3 });
    // u-d: a member with no marker.
    for (const d of [D - 3, D]) await store.set(paths.meterDay('u-d', d), { count: 5 });
    await store.set(paths.meterDay('_all', D - 3), { count: 9 });

    expect(await clearLeftDays({ store, clock })).toBe(1);
    expect(await store.list(paths.meterDays('u-a'))).toEqual([]);
    expect(await store.get(paths.leaver('u-a'))).toBeNull();
    expect(await store.get(paths.meterDay('u-b', D - 1))).toEqual({ count: 2 });
    expect(await store.get(paths.leaver('u-b'))).not.toBeNull();
    expect(await store.list(paths.meterDays('u-c'))).toHaveLength(2);
    expect(await store.get(paths.leaver('u-c'))).not.toBeNull();
    expect(await store.list(paths.meterDays('u-d'))).toHaveLength(2);
    expect(await store.get(paths.meterDay('_all', D - 3))).toEqual({ count: 9 });
  });
});

/* ---------- s61: the cleanup of leavers also removes their feedback count ---------- */

const FB_NOW = Date.UTC(2026, 11, 12, 6, 0, 0);

/** Records every remove and lets a test make one call fail as the adapter would. */
function failingStore(inner: Store, fail?: { fn: ((op: string, path: string) => unknown) | null }) {
  const removes: string[] = [];
  const handler: ProxyHandler<Store> = {
    get(t, k, r) {
      const v = Reflect.get(t, k, r) as unknown;
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        const err = fail?.fn?.(String(k), String(a[0]));
        if (err) return Promise.reject(err);
        if (k === 'remove') removes.push(String(a[0]));
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  };
  return { store: new Proxy(inner, handler), removes };
}

describe("The admin's cleanup of leavers removes the feedback count (s61)", () => {
  const D = epochDay(FB_NOW);
  const NOW = FB_NOW;
  const clock = { now: () => FB_NOW };
  it('a past marker: meter days, the feedback count, then the marker go; a member keeps the count', async () => {
    const store = createLocalStore({ persist: false });
    await store.set(paths.leaver('u-a'), { uid: 'u-a', day: String(D - 3) });
    await store.set(paths.meterDay('u-a', D - 3), { count: 1 });
    await store.set(paths.feedbackRate('u-a'), { last: NOW - 3 * 86_400_000, day: 0, n: 1, id: 'AAAAAAAAAAAAAAAAAAA1' });
    // u-b left too, with no count: nothing to remove is fine.
    await store.set(paths.leaver('u-b'), { uid: 'u-b', day: String(D - 4) });
    // u-c is a member: its count stays.
    await store.set(paths.member('u-c'), { code: 'X', joinedAt: NOW - 9 * 86_400_000, uid: 'u-c' });
    await store.set(paths.leaver('u-c'), { uid: 'u-c', day: String(D - 5) });
    await store.set(paths.feedbackRate('u-c'), { last: NOW, day: 0, n: 1, id: 'AAAAAAAAAAAAAAAAAAA2' });
    const { store: spied, removes } = failingStore(store);
    expect(await clearLeftDays({ store: spied, clock })).toBe(2);
    expect(await store.get(paths.feedbackRate('u-a'))).toBeNull();
    expect(await store.get(paths.leaver('u-a'))).toBeNull();
    expect(removes.indexOf(paths.feedbackRate('u-a'))).toBeLessThan(removes.indexOf(paths.leaver('u-a')));
    expect(await store.get(paths.feedbackRate('u-c'))).not.toBeNull();
  });

  it('a count already gone (not-found) does not stop the cleanup; another refusal does, and the marker stays', async () => {
    const store = createLocalStore({ persist: false });
    await store.set(paths.leaver('u-a'), { uid: 'u-a', day: String(D - 3) });
    const fail = { fn: (op: string, path: string) => (op === 'remove' && path === paths.feedbackRate('u-a') ? new StoreError('not-found') : null) as unknown };
    expect(await clearLeftDays({ store: failingStore(store, fail).store, clock })).toBe(1);

    await store.set(paths.leaver('u-a'), { uid: 'u-a', day: String(D - 3) });
    fail.fn = (op, path) => (op === 'remove' && path === paths.feedbackRate('u-a') ? new StoreError('permission-denied') : null);
    await expect(clearLeftDays({ store: failingStore(store, fail).store, clock })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await store.get(paths.leaver('u-a'))).not.toBeNull();
  });
});
