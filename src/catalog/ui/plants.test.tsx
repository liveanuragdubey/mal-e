import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed, type Sink } from '../../analytics/core/gate';
import { __resetSlotsForTest, registerSlot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Ms, PlantEntry, PlantRequest, Profile } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { allPlants, getPlant, isStub, NAMES, registerPhotos, type CatalogPlant } from '../core';
import { PlantPage } from './PlantPage';
import { PlantsScreen } from './PlantsScreen';
import { RequestsScreen } from './RequestsScreen';
import { __resetTimerForTest, matchesFilter, matchesLight } from './shared';

const UID = 'u-plants-1';
const T0: Ms = new Date(2026, 0, 20, 10, 0, 0).getTime();
let t: Ms = T0;

type Sent = { name: string; params: Record<string, unknown> };
let sent: Sent[] = [];

async function recordEvents(): Promise<void> {
  __resetForTest();
  sent = [];
  const sink: Sink = { start: async () => true, send: (name, params) => void sent.push({ name, params: params as Record<string, unknown> }), stop: () => {} };
  __setSinkForTest(sink);
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
}
const events = (name: string) => sent.filter((e) => e.name === name).map((e) => e.params);

async function makeServices(): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Rina Example' }, clock: { now: () => t } });
  const profile: Profile = { uid: UID, displayName: 'Rina Example', city: { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' }, consentAt: T0, analyticsOn: true, isSeller: false, createdAt: T0 };
  await core.store.set(paths.user(UID), profile);
  return core;
}

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}</div>;
}

function show(core: CoreServices, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/plants" element={<PlantsScreen />} />
            <Route path="/plants/:catalogId" element={<PlantPage />} />
            <Route path="/requests" element={<RequestsScreen />} />
            <Route path="*" element={<div data-testid="elsewhere" />} />
          </Routes>
          <Where />
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const search = () => screen.getByTestId('input-plant-search') as HTMLInputElement;
const rows = () => screen.getAllByTestId('plant-row').map((r) => r.getAttribute('data-plant'));
const entries = (core: CoreServices) => core.store.list<PlantEntry>(paths.plants(UID));

beforeEach(async () => {
  t = T0;
  __resetTimerForTest();
  await recordEvents();
});
afterEach(() => cleanup());
afterAll(() => {
  __resetForTest();
  __resetSlotsForTest();
});

describe('search to plant page to add (check 2)', () => {
  it('"tulsi" lists Tulsi first; the pause fires plant_search with no query; open and add fire their events', async () => {
    registerSlot('guide', (p: { catalogId: string }) => <div data-testid="slot-guide">{p.catalogId}</div>);
    const core = await makeServices();
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    expect(search().closest('form')).toBeTruthy();
    expect(search().getAttribute('enterkeyhint')).toBe('search');

    fireEvent.change(search(), { target: { value: 'tulsi' } });
    expect(rows()[0]).toBe('tulsi');
    expect(events('plant_search')).toHaveLength(0); // never per key
    await waitFor(() => expect(events('plant_search')).toHaveLength(1), { timeout: 2500 });
    expect(events('plant_search')[0]).toMatchObject({ result_count: expect.any(Number), script: 'latin' });
    expect(events('plant_search')[0]!.result_count).toBeGreaterThan(0);
    expect(events('plant_search')[0]).not.toHaveProperty('query');

    fireEvent.click(screen.getByTestId('open-plant-tulsi'));
    expect(await screen.findByTestId('screen-plant')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/plants/tulsi');
    expect(events('plant_opened')).toEqual([expect.objectContaining({ from: 'search' })]);
    expect(screen.getByTestId('slot-guide').textContent).toBe('tulsi');

    t = T0 + 12_345;
    fireEvent.click(screen.getByTestId('act-add-garden'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ catalogId: 'tulsi', status: 'have', spaceId: null });
    await waitFor(() => expect(events('plant_added')).toHaveLength(1));
    expect(events('plant_added')[0]).toMatchObject({ source: 'search', status: 'have', ms_since_plants: 12_345 });

    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    await waitFor(async () => expect((await entries(core)).map((e) => e.status).sort()).toEqual(['have', 'planned']));
    await waitFor(() => expect(events('plant_added')[1]).toMatchObject({ source: 'search', status: 'planned' }));
    __resetSlotsForTest();
  });

  it('"तुलसी" lists Tulsi first and the submit fires plant_search with script devanagari', async () => {
    const core = await makeServices();
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    fireEvent.change(search(), { target: { value: 'तुलसी' } });
    expect(rows()[0]).toBe('tulsi');
    fireEvent.submit(search().closest('form')!);
    expect(events('plant_search')).toHaveLength(1);
    expect(events('plant_search')[0]).toMatchObject({ script: 'devanagari' });
    expect(events('plant_search')[0]).not.toHaveProperty('query');
    // the pause after a submit does not fire the same search again
    await new Promise((r) => setTimeout(r, 1200));
    expect(events('plant_search')).toHaveLength(1);
  });

  it('a browse tap fires plant_opened from browse and the add carries source browse', async () => {
    const core = await makeServices();
    show(core, '/plants');
    fireEvent.click(await screen.findByTestId('open-plant-tulsi'));
    expect(events('plant_opened')).toEqual([expect.objectContaining({ from: 'browse' })]);
    fireEvent.click(await screen.findByTestId('act-add-garden'));
    await waitFor(() => expect(events('plant_added')[0]).toMatchObject({ source: 'browse', status: 'have' }));
  });

  it('?from=photo fires plant_opened from photo and times the add from the page', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi?from=photo');
    await screen.findByTestId('screen-plant');
    expect(events('plant_opened')).toEqual([expect.objectContaining({ from: 'photo' })]);
    t = T0 + 4_000;
    fireEvent.click(screen.getByTestId('act-plan-plant'));
    await waitFor(() => expect(events('plant_added')[0]).toMatchObject({ source: 'photo', status: 'planned', ms_since_plants: 4_000 }));
  });

  it('a stub plant says the guide is coming and still adds', async () => {
    const stub = NAMES.map((n) => getPlant(n.id)!).find((p) => isStub(p));
    if (!stub) return; // every listed plant has data
    const core = await makeServices();
    show(core, `/plants/${stub.id}`);
    expect((await screen.findByTestId('plant-stub')).textContent).toContain('Care guide coming soon');
    fireEvent.click(screen.getByTestId('act-add-garden'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
  });
});

describe('browse filters (check 3)', () => {
  it('Low light and Easy together list only plants matching both; Clear restores; groups show counts', async () => {
    const core = await makeServices();
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    const total = rows().length;
    expect(total).toBeGreaterThanOrEqual(200);
    expect(screen.getByTestId('chip-group-foliage').textContent).toContain('40');

    fireEvent.click(screen.getByTestId('chip-light-low'));
    fireEvent.click(screen.getByTestId('chip-filter-easy'));
    const expected = allPlants().filter((p: CatalogPlant) => matchesLight(p, 'low') && matchesFilter(p, 'easy')).map((p) => p.id);
    const listed = screen.queryAllByTestId('plant-row').map((r) => r.getAttribute('data-plant'));
    expect(listed).toEqual(expected);
    for (const id of listed) {
      const p = getPlant(id!) as CatalogPlant;
      expect(p.easy).toBe(1);
      expect(p.light.need === 'low' || p.light.ok.includes('low')).toBe(true);
    }
    const foliageNow = expected.filter((id) => getPlant(id)!.group === 'foliage').length;
    expect(screen.getByTestId('chip-group-foliage').textContent).toContain(String(foliageNow));

    fireEvent.click(screen.getByTestId('act-clear-filters'));
    expect(rows()).toHaveLength(total);
  });

  it('a group chip lists only that group', async () => {
    const core = await makeServices();
    show(core, '/plants');
    fireEvent.click(await screen.findByTestId('chip-group-edible'));
    expect(rows().every((id) => getPlant(id!)!.group === 'edible')).toBe(true);
    expect(rows()).toHaveLength(40);
  });
});

describe('requests (check 4)', () => {
  it('no result offers Request this plant; sending writes a new request; Add it for now adds a custom plant', async () => {
    const core = await makeServices();
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    const long = 'Zorblax moonvine from the corner nursery by the old terrace garden';
    fireEvent.change(search(), { target: { value: long } });
    expect(await screen.findByTestId('search-empty')).toBeTruthy();
    fireEvent.submit(search().closest('form')!);
    expect(events('plant_search')[0]).toMatchObject({ result_count: 0, script: 'latin', query: long.slice(0, 40) });

    fireEvent.click(screen.getByTestId('act-request-plant'));
    const sheet = await screen.findByTestId('request-sheet');
    expect(sheet.textContent).toContain('The admin sees this photo to add the plant.');
    const name = within(sheet).getByTestId('input-request-name') as HTMLInputElement;
    expect(name.value).toBe(long.slice(0, 60).trim());
    fireEvent.change(name, { target: { value: 'Zorblax moonvine' } });
    fireEvent.change(within(sheet).getByTestId('input-request-note'), { target: { value: 'Purple leaves' } });
    fireEvent.click(within(sheet).getByTestId('act-send-request'));
    await screen.findByTestId('request-sent');
    const reqs = await core.store.list<PlantRequest>(paths.plantRequests);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ by: UID, name: 'Zorblax moonvine', note: 'Purple leaves', status: 'new', createdAt: T0 });
    expect(events('request_plant')).toEqual([expect.objectContaining({ with_image: false })]);

    fireEvent.change(screen.getByTestId('input-custom-type'), { target: { value: 'succulent' } });
    fireEvent.click(screen.getByTestId('act-add-custom'));
    await screen.findByTestId('request-added');
    const es = await entries(core);
    expect(es).toHaveLength(1);
    expect(es[0]).toMatchObject({ catalogId: null, customName: 'Zorblax moonvine', customGroup: 'succulent', status: 'have' });
    expect(events('plant_added')[0]).toMatchObject({ source: 'request', status: 'have' });
  });

  it('/requests lists the user’s requests with status and admin note', async () => {
    const core = await makeServices();
    const req = (id: string, over: Partial<PlantRequest>): PlantRequest => ({ id, by: UID, name: 'Plant ' + id, status: 'new', createdAt: T0, updatedAt: T0, ...over });
    await core.store.put(paths.plantRequests, req('r1', { status: 'declined', adminNote: 'That one is a weed, sorry.', createdAt: T0 - 1000 }));
    await core.store.put(paths.plantRequests, req('r2', { status: 'new' }));
    await core.store.put(paths.plantRequests, req('r3', { by: 'someone-else', name: 'Not mine' }));
    show(core, '/requests');
    await screen.findByTestId('requests-list');
    const list = screen.getAllByTestId('request-row');
    expect(list).toHaveLength(2);
    expect(list[0]!.textContent).toContain('Plant r2');
    expect(within(list[0]!).getByTestId('request-status').textContent).toBe('Waiting');
    expect(within(list[1]!).getByTestId('request-status').textContent).toBe('Declined');
    expect(within(list[1]!).getByTestId('request-note').textContent).toContain('That one is a weed, sorry.');
    expect(screen.queryByText('Not mine')).toBeNull();
  });

  it('/requests with none says what to do', async () => {
    const core = await makeServices();
    show(core, '/requests');
    expect(await screen.findByTestId('requests-empty')).toBeTruthy();
  });
});

describe('pictures (check 5)', () => {
  it('no photo shows the drawn placeholder; a registered photo shows with its credit line', async () => {
    const core = await makeServices();
    const [a, b] = allPlants().filter((p) => p.id !== 'tulsi');
    show(core, `/plants/${a!.id}`);
    expect(await screen.findByTestId('plant-placeholder')).toBeTruthy();
    expect(screen.queryByTestId('plant-photo')).toBeNull();
    cleanup();

    act(() => registerPhotos({ [b!.id]: { url: 'https://example.org/leaf.jpg', credit: 'Dev Example', licence: 'CC BY 4.0', source: 'https://example.org/leaf' } }));
    show(core, `/plants/${b!.id}`);
    const img = (await screen.findByTestId('plant-photo')) as HTMLImageElement;
    expect(img.src).toBe('https://example.org/leaf.jpg');
    expect(screen.getByTestId('photo-credit').textContent).toContain('Dev Example');
    expect(screen.getByTestId('photo-credit').textContent).toContain('CC BY 4.0');
    expect(screen.queryByTestId('plant-placeholder')).toBeNull();
  });
});
