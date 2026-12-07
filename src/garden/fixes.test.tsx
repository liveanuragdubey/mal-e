// s33 (wave 12 review fixes): Remove, the back arrow, "Use it" and room for the floating Add button.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { registerExtra } from '../catalog/core';
import { at, ev, fixtureEntry, fixturePlant } from '../care/fixtures';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { CareEvent, PlantEntry, PlantRequest, Profile, Space, Stats } from '../domain/types';
import { ToastProvider } from '../ui';
import { writeStats } from './actions';
import { GardenScreen } from './GardenScreen';
import { PlantScreen } from './PlantScreen';

const UID = 'u-garden-fix';
const NOW = at(2026, 1, 20);

beforeAll(() => registerExtra([fixturePlant()]));
afterEach(() => cleanup());

async function seed(entries: PlantEntry[], extra: { events?: CareEvent[]; spaces?: Space[]; requests?: PlantRequest[] } = {}): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Ravi Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Ravi Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };
  await core.store.set(paths.user(UID), profile);
  for (const e of entries) await core.store.put(paths.plants(UID), e);
  for (const e of extra.events ?? []) await core.store.put(paths.events(UID), e);
  for (const s of extra.spaces ?? []) await core.store.put(paths.spaces(UID), s);
  for (const r of extra.requests ?? []) await core.store.put(paths.plantRequests, r);
  await writeStats({ store: core.store, uid: UID, clock: core.clock });
  return core;
}

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

function show(core: CoreServices, entries: string[]) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/garden" element={<GardenScreen />} />
            <Route path="/garden/plant/:id" element={<PlantScreen />} />
          </Routes>
          <Where />
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const fern = (id: string, over: Partial<PlantEntry> = {}) => fixtureEntry({ id, createdAt: at(2026, 1, 1) + id.length, ...over });
const space = (id: string, name: string): Space => ({ id, name, kind: 'balcony', facing: null, openness: 'open', createdAt: NOW, updatedAt: NOW });
const getEntry = (core: CoreServices, id: string) => core.store.get<PlantEntry>(`${paths.plants(UID)}/${id}`);
const stats = (core: CoreServices) => core.store.get<Stats>(paths.stat(UID));
const where = () => screen.getByTestId('where').textContent;

describe('Remove a plant (requirements-1)', () => {
  it('a planned entry goes with its photo, planned drops by one, stats.gone stays, and back lands on Planned', async () => {
    const core = await seed([fern('p1', { status: 'planned', photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AA' }), fern('h1'), fern('g1', { status: 'gone', goneReason: 'Not sure' })]);
    await core.store.put(paths.photos, { id: `${UID}_0`, owner: UID, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: NOW });
    expect(await stats(core)).toMatchObject({ have: 1, planned: 1, gone: 1 });
    show(core, ['/garden?view=planned']);
    fireEvent.click(await screen.findByTestId('open-plant-p1'));
    await screen.findByTestId('plant-head');
    expect(screen.queryByTestId('act-gone-plant')).toBeNull();
    fireEvent.click(screen.getByTestId('act-remove-plant'));
    const dialog = screen.getByTestId('confirm-dialog');
    expect(dialog.textContent).toContain('Remove Test fern?');
    fireEvent.click(within(dialog).getByTestId('act-confirm'));
    await waitFor(async () => expect(await getEntry(core, 'p1')).toBeNull());
    expect(await core.store.get(paths.photo(`${UID}_0`))).toBeNull();
    await waitFor(async () => expect(await stats(core)).toMatchObject({ have: 1, planned: 0, gone: 1 }));
    await waitFor(() => expect(where()).toBe('/garden?view=planned'));
    expect(await screen.findByTestId('garden-planned-empty')).toBeTruthy();
  });

  it('a have entry goes with its care log; have drops by one and stats.gone stays', async () => {
    const core = await seed([fern('h1'), fern('h22'), fern('g1', { status: 'gone' })], { events: [ev('h1', 'water', NOW - 1000, 'e1'), ev('h22', 'water', NOW - 1000, 'e2')] });
    show(core, ['/garden', '/garden/plant/h1']);
    fireEvent.click(await screen.findByTestId('act-remove-plant'));
    expect(screen.getByTestId('confirm-dialog').textContent).toContain("Its care log and photo go too. Use Didn't make it if the plant died.");
    fireEvent.click(screen.getByTestId('act-confirm'));
    await waitFor(async () => expect(await getEntry(core, 'h1')).toBeNull());
    await waitFor(async () => expect(await stats(core)).toMatchObject({ have: 1, planned: 0, gone: 1 }));
    expect((await core.store.list<CareEvent>(paths.events(UID))).map((e) => e.id)).toEqual(['e2']);
    await waitFor(() => expect(where()).toBe('/garden'));
  });

  it('Cancel keeps the plant', async () => {
    const core = await seed([fern('h1')]);
    show(core, ['/garden/plant/h1']);
    fireEvent.click(await screen.findByTestId('act-remove-plant'));
    fireEvent.click(screen.getByTestId('act-cancel-confirm'));
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
    expect(await getEntry(core, 'h1')).not.toBeNull();
  });

  it('"Didn\'t make it" still adds one to stats.gone, and a gone plant offers no Remove', async () => {
    const core = await seed([fern('h1')]);
    show(core, ['/garden/plant/h1']);
    fireEvent.click(await screen.findByTestId('act-gone-plant'));
    fireEvent.click(screen.getByRole('button', { name: 'Pests or disease' }));
    fireEvent.click(screen.getByTestId('act-archive-plant'));
    await waitFor(async () => expect(await stats(core)).toMatchObject({ have: 0, gone: 1 }));
    await screen.findByTestId('plant-gone');
    expect(screen.queryByTestId('act-remove-plant')).toBeNull();
  });

  it('the plant photo can be removed after a confirm, and the plant stays', async () => {
    const core = await seed([fern('h1', { photoId: `${UID}_2`, thumb: 'data:image/jpeg;base64,AA', heightCm: 30 })]);
    await core.store.put(paths.photos, { id: `${UID}_2`, owner: UID, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: NOW });
    show(core, ['/garden/plant/h1']);
    fireEvent.click(await screen.findByTestId('act-set-photo'));
    fireEvent.click(screen.getByTestId('act-remove-plant-photo'));
    expect(screen.getByTestId('confirm-dialog').textContent).toContain('Remove this photo?');
    fireEvent.click(screen.getByTestId('act-confirm'));
    await waitFor(async () => expect((await getEntry(core, 'h1'))!.photoId).toBeUndefined());
    expect((await getEntry(core, 'h1'))!.heightCm).toBe(30);
    expect(await core.store.get(paths.photo(`${UID}_2`))).toBeNull();
  });
});

describe('Edit patches only what changed (data-7)', () => {
  it('saving the edit form sends only the changed field', async () => {
    const core = await seed([fern('h1', { heightCm: 30, nickname: 'Fernando' })]);
    show(core, ['/garden/plant/h1']);
    fireEvent.click(await screen.findByTestId('act-edit-plant'));
    // Another phone moves the plant while this form is open.
    await core.store.patch(`${paths.plants(UID)}/h1`, { spaceId: 's9', potCm: 20 });
    fireEvent.change(screen.getByTestId('input-height'), { target: { value: '45' } });
    fireEvent.click(screen.getByTestId('act-save-plant'));
    await waitFor(async () => expect((await getEntry(core, 'h1'))!.heightCm).toBe(45));
    expect(await getEntry(core, 'h1')).toMatchObject({ nickname: 'Fernando', spaceId: 's9', potCm: 20 });
  });
});

describe('The back arrow (requirements-8)', () => {
  it('Planned stays Planned', async () => {
    const core = await seed([fern('p1', { status: 'planned' })]);
    show(core, ['/garden?view=planned']);
    fireEvent.click(await screen.findByTestId('open-plant-p1'));
    await screen.findByTestId('plant-head');
    expect(where()).toBe('/garden/plant/p1');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden?view=planned'));
    expect(await screen.findByTestId('act-bought-plant')).toBeTruthy();
  });

  it('the group-by stays', async () => {
    const core = await seed([fern('a1', { spaceId: 's1' }), fern('b22')], { spaces: [space('s1', 'Living balcony')] });
    show(core, ['/garden']);
    await screen.findAllByTestId('garden-row');
    fireEvent.click(screen.getByRole('radio', { name: 'By space' }));
    await waitFor(() => expect(where()).toBe('/garden?group=space'));
    fireEvent.click(await screen.findByTestId('open-plant-a1'));
    await screen.findByTestId('plant-head');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden?group=space'));
    expect((await screen.findAllByTestId('garden-group')).map((g) => g.getAttribute('aria-label'))).toEqual(['Living balcony', 'No space yet']);
  });

  it('a page opened straight from a link goes back to My garden', async () => {
    const core = await seed([fern('a1')]);
    show(core, ['/garden/plant/a1']);
    fireEvent.click(await screen.findByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden'));
  });
});

describe('Custom plant to guide (requirements-10 b, Flow D step 3)', () => {
  const request = (over: Partial<PlantRequest> = {}): PlantRequest => ({ id: 'r1', by: UID, name: 'aunt lila cutting', status: 'added', catalogId: 'fixture-fern', createdAt: NOW, updatedAt: NOW, ...over });
  const custom = () => fern('c1', { catalogId: null, customName: 'Aunt Lila  Cutting', customGroup: 'succulent', spaceId: 's1' });

  it('shows "Use it" and switches the entry to the guide, keeping name, space and log', async () => {
    const core = await seed([custom()], { spaces: [space('s1', 'Living balcony')], events: [ev('c1', 'water', NOW - 1000, 'e1')], requests: [request()] });
    show(core, ['/garden/plant/c1']);
    const card = await screen.findByTestId('plant-guide-ready');
    // s48: the wording drops "now": the catalogue may have had the guide all along.
    expect(card.textContent).toContain('Mal-E has a guide for this plant');
    fireEvent.click(within(card).getByRole('button', { name: 'Use it' }));
    await waitFor(async () => expect((await getEntry(core, 'c1'))!.catalogId).toBe('fixture-fern'));
    expect(await getEntry(core, 'c1')).toMatchObject({ customName: 'Aunt Lila  Cutting', spaceId: 's1', status: 'have' });
    expect((await core.store.list<CareEvent>(paths.events(UID))).map((e) => e.id)).toEqual(['e1']);
    await waitFor(() => expect(screen.queryByTestId('plant-guide-ready')).toBeNull());
  });

  it('offers nothing while the request is still open, or for another person\'s request', async () => {
    const core = await seed([custom()], { requests: [request({ status: 'accepted' }), request({ id: 'r2', by: 'someone-else' })] });
    show(core, ['/garden/plant/c1']);
    await screen.findByTestId('plant-head');
    expect(screen.getByTestId('plant-general')).toBeTruthy();
    expect(screen.queryByTestId('plant-guide-ready')).toBeNull();
  });
});

describe('Room for the floating Add button (wave 6 integrator)', () => {
  it('the empty state and the list each end with the button\'s room', async () => {
    const empty = await seed([]);
    show(empty, ['/garden']);
    await screen.findByTestId('garden-empty');
    const body = screen.getByTestId('garden-fab-room').parentElement!;
    expect(body.lastElementChild).toBe(screen.getByTestId('garden-fab-room'));
    expect(screen.getByTestId('garden-empty').compareDocumentPosition(screen.getByTestId('garden-fab-room')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();

    const core = await seed([fern('a1'), fern('b22')]);
    show(core, ['/garden']);
    const rows = await screen.findAllByTestId('garden-row');
    const room = screen.getByTestId('garden-fab-room');
    expect(room.parentElement!.lastElementChild).toBe(room);
    expect(rows[rows.length - 1]!.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
