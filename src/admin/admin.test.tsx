import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getPlant, isStub } from '../catalog/core';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { Photos, Store } from '../data/core/store';
import { epochDay } from '../domain/dates';
import type { Ms, PlantRequest, Report, Stats, VisionState } from '../domain/types';
import { ToastProvider } from '../ui';
import { AdminScreen, INVITE_ALPHABET, checkDraft, clearOldMeters, newInviteCode, sumStats, targetPath } from './index';

const ADMIN = 'u-admin-1';
const MEMBER = 'u-member-2';
const NOW: Ms = new Date(2026, 11, 7, 10, 0).getTime();
const TODAY = epochDay(NOW);
const DAY = 86_400_000;

const text = (el: Element | null | undefined) => el?.textContent ?? '';

/** A store that records every call and can list document ids (the requested `listIds`). */
function spyStore(inner: Store, withIds: boolean) {
  const calls: string[] = [];
  const docs = new Set<string>();
  const handler: ProxyHandler<Store> = {
    get(t, k, r) {
      if (k === 'listIds') {
        if (!withIds) return undefined;
        return async (col: string) => {
          calls.push(`listIds ${col}`);
          return [...docs].filter((p) => p.startsWith(col + '/') && !p.slice(col.length + 1).includes('/')).map((p) => p.slice(col.length + 1));
        };
      }
      const v = Reflect.get(t, k, r) as unknown;
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        calls.push(`${String(k)} ${String(a[0])}`);
        if (k === 'set') docs.add(a[0] as string);
        if (k === 'put') docs.add(`${a[0] as string}/${(a[1] as { id: string }).id}`);
        if (k === 'remove') docs.delete(a[0] as string);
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

async function make(opts: { admin?: boolean; withIds?: boolean } = {}): Promise<Made> {
  const uid = opts.admin === false ? MEMBER : ADMIN;
  const base = createLocalServices({ user: { uid, displayName: 'Asha Test' }, clock: { now: () => NOW } });
  const { store, calls } = spyStore(base.store, opts.withIds ?? true);
  await store.set(paths.user(uid), { uid, displayName: 'Asha Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW });
  await store.set(paths.member(uid), { code: 'TESTCODE', joinedAt: NOW });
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
    await s.set(paths.member('u1'), { code: 'X', joinedAt: NOW });
    await s.set(paths.member('u2'), { code: 'X', joinedAt: NOW });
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
    for (const owner of ['_all', 'u1', 'u3']) for (const d of days) await core.store.set(paths.meterDay(owner, d), { count: 1 });
    renderAdmin(core, '/admin?tab=counts');
    fireEvent.click(await screen.findByTestId('act-clear-counts'));
    await waitFor(async () => expect(await core.store.get(paths.meterDay('u3', TODAY - 61))).toBeNull());
    for (const owner of ['_all', 'u1', 'u3']) {
      expect(await core.store.get(paths.meterDay(owner, TODAY - 90))).toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 61))).toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 60))).not.toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY - 5))).not.toBeNull();
      expect(await core.store.get(paths.meterDay(owner, TODAY))).not.toBeNull();
    }
  });

  it('without listIds it probes the days for _all and the people seen in requests', async () => {
    const { core } = await make({ withIds: false });
    await core.store.put(paths.plantRequests, req('r1', { by: 'u7' }));
    for (const owner of ['_all', 'u7']) for (const d of [TODAY - 61, TODAY - 60]) await core.store.set(paths.meterDay(owner, d), { count: 2 });
    const n = await clearOldMeters(core, ['u7']);
    expect(n).toBe(2);
    expect(await core.store.get(paths.meterDay('_all', TODAY - 61))).toBeNull();
    expect(await core.store.get(paths.meterDay('u7', TODAY - 61))).toBeNull();
    expect(await core.store.get(paths.meterDay('_all', TODAY - 60))).not.toBeNull();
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
