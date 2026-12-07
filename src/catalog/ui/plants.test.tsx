import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed, type Sink } from '../../analytics/core/gate';
import { __resetSlotsForTest, registerSlot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Ms, Photo, PlantEntry, PlantRequest, Profile, Space } from '../../domain/types';
import { GardenScreen } from '../../garden';
import { FitBadge } from '../../light/ui/slots';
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
  return (
    <>
      <div data-testid="where">{loc.pathname}</div>
      <div data-testid="where-search">{loc.search}</div>
    </>
  );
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
            <Route path="/garden" element={<GardenScreen />} />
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

    // s34: once added, the bar says so and offers Open it; the add buttons are gone, so no second add.
    // (Before s34 this test tapped Plan to buy after the add and expected a second entry: the review's
    // requirements-1 finding names that duplicate as the bug.)
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
    expect(screen.getByTestId('act-open-entry').getAttribute('href')).toBe(`/garden/plant/${(await entries(core))[0]!.id}`);
    expect(screen.queryByTestId('act-add-garden')).toBeNull();
    expect(screen.queryByTestId('act-plan-plant')).toBeNull();
    expect(await entries(core)).toHaveLength(1);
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
    fireEvent.click(within(await screen.findByTestId('sheet-plan')).getByTestId('act-save-plan'));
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
    // s34: R-10 says a new request reads "Sent" (the review's requirements-10 finding; it read "Waiting").
    expect(within(list[0]!).getByTestId('request-status').textContent).toBe('Sent');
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

const space = (id: string, name: string, over: Partial<Space> = {}): Space => ({ id, name, kind: 'balcony', facing: 'N', openness: 'inside', createdAt: T0, updatedAt: T0, ...over });

describe('the plant page action bar (s34 check 2)', () => {
  it('the actions sit in a bar fixed to the app column, outside the scrolling body', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    const bar = await screen.findByTestId('plant-actions');
    expect(bar.classList.contains('cat-bar')).toBe(true);
    expect(bar.classList.contains('ui-col-fixed')).toBe(true);
    expect(bar.closest('.ui-body')).toBeNull();
    expect(within(bar).getByTestId('act-add-garden')).toBeTruthy();
    expect(within(bar).getByTestId('act-plan-plant')).toBeTruthy();
    expect(screen.getByTestId('screen-plant').querySelector('.cat-page--bar')).toBeTruthy();
  });

  it('two quick taps on Add to my garden add one entry', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    const btn = await screen.findByTestId('act-add-garden');
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
    await new Promise((r) => setTimeout(r, 20));
    expect(await entries(core)).toHaveLength(1);
    expect(events('plant_added')).toHaveLength(1);
  });

  it('a plant already planned opens showing Planned with Open it, and offers no add', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), { id: 'e-old', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0 } satisfies PlantEntry);
    show(core, '/plants/tulsi');
    expect((await screen.findByTestId('plant-added')).textContent).toBe('Planned.');
    expect(screen.getByTestId('act-open-entry').getAttribute('href')).toBe('/garden/plant/e-old');
    expect(screen.queryByTestId('act-add-garden')).toBeNull();
    expect(screen.queryByTestId('act-plan-plant')).toBeNull();
  });

  it('a plant that did not make it can be added again', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), { id: 'e-gone', catalogId: 'tulsi', status: 'gone', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0 } satisfies PlantEntry);
    show(core, '/plants/tulsi');
    await screen.findByTestId('screen-plant');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('act-add-garden')).toBeTruthy();
    expect(screen.queryByTestId('plant-added')).toBeNull();
  });
});

describe('Plan to buy asks the space (s34 check 3)', () => {
  afterEach(() => __resetSlotsForTest());

  it('the sheet lists Not sure yet and the spaces; the entry saves with the space; the Planned row shows the fit badge', async () => {
    registerSlot('fit.badge', FitBadge);
    const core = await makeServices();
    await core.store.put(paths.spaces(UID), space('sp-hall', 'Hall window', { kind: 'window', createdAt: T0 - 2000 }));
    await core.store.put(paths.spaces(UID), space('sp-study', 'Study corner', { kind: 'room', createdAt: T0 - 1000 }));
    show(core, '/plants/curry-leaf');
    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    const sheet = await screen.findByTestId('sheet-plan');
    expect(sheet.textContent).toContain('Where would it go?');
    const select = within(sheet).getByTestId('input-space') as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.textContent)).toEqual(['Not sure yet', 'Hall window', 'Study corner']));
    expect(select.value).toBe('');
    expect(await entries(core)).toHaveLength(0); // nothing saved until the space is chosen

    fireEvent.change(select, { target: { value: 'sp-study' } });
    fireEvent.click(within(sheet).getByTestId('act-save-plan'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    const [entry] = await entries(core);
    expect(entry).toMatchObject({ catalogId: 'curry-leaf', status: 'planned', spaceId: 'sp-study' });
    expect((await screen.findByTestId('plant-added')).textContent).toBe('Planned.');
    expect(screen.queryByTestId('sheet-plan')).toBeNull();
    expect(screen.queryByTestId('act-plan-plant')).toBeNull();
    await waitFor(() => expect(events('plant_added')).toEqual([expect.objectContaining({ status: 'planned' })]));
    cleanup();

    // My garden > Planned: the row carries the fit badge without opening the entry.
    show(core, '/garden?view=planned');
    const row = await waitFor(() => {
      const r = screen.getAllByTestId('garden-row').find((x) => x.getAttribute('data-entry') === entry!.id);
      expect(r).toBeTruthy();
      return r!;
    });
    const badge = await within(row).findByTestId('fit-badge');
    expect(badge.getAttribute('data-level')).toBe('poor');
  });

  it('Not sure yet saves the entry with no space; a person with no spaces is told where to add one', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    const sheet = await screen.findByTestId('sheet-plan');
    const select = within(sheet).getByTestId('input-space') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Not sure yet']);
    expect(sheet.textContent).toContain('New space');
    fireEvent.submit(select.closest('form')!);
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ status: 'planned', spaceId: null });
  });

  it('closing the sheet saves nothing', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    const sheet = await screen.findByTestId('sheet-plan');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('sheet-plan')).toBeNull();
    expect(await entries(core)).toHaveLength(0);
    expect(screen.getByTestId('act-add-garden')).toBeTruthy();
  });
});

describe('Back keeps the search and filters (s34 check 4)', () => {
  it('Low light and Easy, open the first plant, Back: the filters and the count are as they were', async () => {
    const core = await makeServices();
    show(core, '/plants?l=low&f=easy');
    await screen.findByTestId('screen-plants');
    const count = screen.getByTestId('browse-count').textContent;
    expect(count).not.toBe('200 plants');
    fireEvent.click(screen.getAllByTestId('plant-row')[0]!.querySelector('a')!);
    await screen.findByTestId('screen-plant');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await screen.findByTestId('screen-plants');
    expect(screen.getByTestId('where').textContent).toBe('/plants');
    const back = new URLSearchParams(screen.getByTestId('where-search').textContent!);
    expect(back.get('l')).toBe('low');
    expect(back.get('f')).toBe('easy');
    expect(screen.getByTestId('browse-count').textContent).toBe(count);
  });

  it('a typed search comes back after Back', async () => {
    const core = await makeServices();
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    fireEvent.change(search(), { target: { value: 'tulsi' } });
    fireEvent.click(screen.getByTestId('open-plant-tulsi'));
    await screen.findByTestId('screen-plant');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await screen.findByTestId('screen-plants');
    expect(search().value).toBe('tulsi');
    expect(rows()[0]).toBe('tulsi');
  });

  it('a plant page opened straight from a link goes back to the last Plants address', async () => {
    const core = await makeServices();
    show(core, '/plants?q=rose&g=flowering');
    await screen.findByTestId('screen-plants');
    cleanup();
    show(core, '/plants/tulsi');
    await screen.findByTestId('screen-plant');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await screen.findByTestId('screen-plants');
    const back = new URLSearchParams(screen.getByTestId('where-search').textContent!);
    expect(back.get('q')).toBe('rose');
    expect(back.get('g')).toBe('flowering');
    expect(search().value).toBe('rose');
  });
});

describe('My requests: Sent and Withdraw (s34 check 4)', () => {
  it('a request sent from the sheet reads Sent', async () => {
    const core = await makeServices();
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    fireEvent.change(search(), { target: { value: 'Zorblax moonvine' } });
    fireEvent.click(await screen.findByTestId('act-request-plant'));
    fireEvent.click(within(await screen.findByTestId('request-sheet')).getByTestId('act-send-request'));
    await screen.findByTestId('request-sent');
    cleanup();
    show(core, '/requests');
    await screen.findByTestId('requests-list');
    expect(screen.getByTestId('request-status').textContent).toBe('Sent');
  });

  it('Withdraw asks first, then deletes the request and its photo', async () => {
    const core = await makeServices();
    const photoId = `${UID}_3`;
    const photo: Photo = { id: photoId, owner: UID, kind: 'request', visibility: 'private', bytes: new Uint8Array([1, 2, 3]), w: 10, h: 10, createdAt: T0 };
    await core.store.put(paths.photos, photo);
    await core.store.put(paths.plantRequests, { id: 'r-mine', by: UID, name: 'Zorblax moonvine', photoId, status: 'new', createdAt: T0, updatedAt: T0 } satisfies PlantRequest);
    await core.store.put(paths.plantRequests, { id: 'r-keep', by: UID, name: 'Glimmer fern', status: 'declined', createdAt: T0 - 5000, updatedAt: T0 } satisfies PlantRequest);
    show(core, '/requests');
    await screen.findByTestId('requests-list');
    const row = screen.getAllByTestId('request-row').find((r) => r.getAttribute('data-request') === 'r-mine')!;
    expect(row.textContent).toContain('with a photo');
    fireEvent.click(within(row).getByTestId('act-withdraw-request'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog.textContent).toContain('its photo is deleted');

    // Cancel keeps both.
    fireEvent.click(within(dialog).getByTestId('act-cancel-confirm'));
    expect(await core.store.get(`${paths.plantRequests}/r-mine`)).not.toBeNull();

    fireEvent.click(within(row).getByTestId('act-withdraw-request'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(async () => expect(await core.store.get(`${paths.plantRequests}/r-mine`)).toBeNull());
    await waitFor(async () => expect(await core.store.get(paths.photo(photoId))).toBeNull());
    expect(await core.store.get(`${paths.plantRequests}/r-keep`)).not.toBeNull();
    await waitFor(() => expect(screen.getAllByTestId('request-row')).toHaveLength(1));
    expect(screen.queryByText('Zorblax moonvine')).toBeNull();
  });
});
