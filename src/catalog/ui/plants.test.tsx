import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed, type Sink } from '../../analytics/core/gate';
import { __resetSlotsForTest, registerSlot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Ms, Photo, PlantEntry, PlantRequest, Profile, Space } from '../../domain/types';
import { GardenScreen } from '../../garden';
import { FitBadge, SpacePicker } from '../../light/ui/slots';
import { ToastProvider } from '../../ui';
import { allPlants, getPlant, isStub, NAMES, registerExtra, registerPhotos, type CatalogPlant } from '../core';
import { clearRequest } from '../../admin/actions';
import { fixturePlant } from '../../care/fixtures';
import { PlantScreen } from '../../garden/PlantScreen';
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
            <Route path="/garden/plant/:id" element={<PlantScreen />} />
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
  sessionStorage.clear(); // the space remembered by the last add (s58)
  // s58: the sheets use the real space picker, as the app does. Some tests reset the slots afterwards.
  registerSlot('space.picker', SpacePicker);
  await recordEvents();
});

/** s58: Add to my garden opens "Where does it live?"; save it as it starts (Not sure yet with no spaces). */
async function addThroughSheet() {
  fireEvent.click(await screen.findByTestId('act-add-garden'));
  const sheet = await screen.findByTestId('sheet-add');
  fireEvent.click(within(sheet).getByTestId('act-save-add'));
  return sheet;
}
const pills = (sheet: HTMLElement) => within(sheet).getAllByRole('radio').map((b) => b.textContent);
const chosen = (sheet: HTMLElement) => within(sheet).getAllByRole('radio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-testid'));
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
    // s58: the add asks the space first and saves nothing until its save.
    fireEvent.click(screen.getByTestId('act-add-garden'));
    const sheet = await screen.findByTestId('sheet-add');
    expect(sheet.textContent).toContain('Where does it live?');
    expect(await entries(core)).toHaveLength(0);
    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ catalogId: 'tulsi', status: 'have', spaceId: null });
    await waitFor(() => expect(events('plant_added')).toHaveLength(1));
    expect(events('plant_added')[0]).toMatchObject({ source: 'search', status: 'have', ms_since_plants: 12_345 });
    expect((await screen.findByTestId('toast')).textContent).toContain('Added to your garden. Its care shows on Today.');

    // s34: once added, the bar says so and offers Open it; the first add buttons are gone, so no second add.
    // (Before s34 this test tapped Plan to buy after the add and expected a second entry: the review's
    // requirements-1 finding names that duplicate as the bug.) s46: a second pot now goes through Add another
    // and Plan another, which rest for a second after the add (requirements-r2-1).
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
    expect(screen.getByTestId('act-open-entry').getAttribute('href')).toBe(`/garden/plant/${(await entries(core))[0]!.id}`);
    expect(screen.queryByTestId('act-add-garden')).toBeNull();
    expect(screen.queryByTestId('act-plan-plant')).toBeNull();
    expect((screen.getByTestId('act-add-another') as HTMLButtonElement).disabled).toBe(true);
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
    await addThroughSheet();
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
    await addThroughSheet();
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

  // s58: Add to my garden opens the space sheet, so the double tap moves to the sheet's save.
  it('two quick taps on Add to my garden open one sheet, and two on its save add one entry', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    const btn = await screen.findByTestId('act-add-garden');
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(screen.getAllByTestId('sheet-add')).toHaveLength(1);
    const save = within(screen.getByTestId('sheet-add')).getByTestId('act-save-add');
    fireEvent.click(save);
    fireEvent.click(save);
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
    await new Promise((r) => setTimeout(r, 20));
    expect(await entries(core)).toHaveLength(1);
    expect(events('plant_added')).toHaveLength(1);
  });

  // s46 changes this decision (requirements-r2-1): the first add buttons stay gone, and Add another and
  // Plan another are offered for a second pot. The old title said "offers no add".
  it('a plant already planned opens showing Planned with Open it; the first add is gone and Add another is offered', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), { id: 'e-old', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0 } satisfies PlantEntry);
    show(core, '/plants/tulsi');
    expect((await screen.findByTestId('plant-added')).textContent).toBe('Planned.');
    expect(screen.getByTestId('act-open-entry').getAttribute('href')).toBe('/garden/plant/e-old');
    expect(screen.queryByTestId('act-add-garden')).toBeNull();
    expect(screen.queryByTestId('act-plan-plant')).toBeNull();
    expect((screen.getByTestId('act-add-another') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('act-plan-another') as HTMLButtonElement).disabled).toBe(false);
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
    expect(sheet.textContent).toContain("My garden then shows if that space's light suits this plant.");
    // s58: pills, oldest first, then Not sure yet (the select of s34 is gone).
    await waitFor(() => expect(pills(sheet)).toEqual(['Hall window', 'Study corner', 'Not sure yet']));
    expect(chosen(sheet)).toEqual(['space-opt-none']);
    expect(await entries(core)).toHaveLength(0); // nothing saved until the space is chosen

    fireEvent.click(within(sheet).getByTestId('space-opt-sp-study'));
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

  // s58: a person with no spaces makes one right in the sheet with + New space (add-space.test.tsx).
  it('Not sure yet saves the entry with no space; a person with no spaces is offered New space', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    const sheet = await screen.findByTestId('sheet-plan');
    expect(pills(sheet)).toEqual(['Not sure yet']);
    expect(within(sheet).getByTestId('space-opt-new').textContent).toBe('+ New space');
    fireEvent.click(within(sheet).getByTestId('act-save-plan'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ status: 'planned', spaceId: null });
  });

  it('closing the sheet saves nothing', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    const sheet = await screen.findByTestId('sheet-plan');
    await new Promise((r) => setTimeout(r, 450)); // s58: a sheet ignores a close in its first 400 ms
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

describe('a second pot of a plant (s46, requirements-r2-1)', () => {
  const have = (id: string, over: Partial<PlantEntry> = {}): PlantEntry => ({ id, catalogId: 'money-plant', nickname: 'Goldie', status: 'have', spaceId: 'sp-east', waterAdjDays: 0, createdAt: T0 - 1000, updatedAt: T0 - 1000, ...over });

  it('with a have entry for money-plant the bar offers Add another and Plan another; each makes a second entry with its own space', async () => {
    const core = await makeServices();
    await core.store.put(paths.spaces(UID), space('sp-east', 'East balcony', { createdAt: T0 - 3000 }));
    await core.store.put(paths.spaces(UID), space('sp-bed', 'Bedroom window', { kind: 'window', createdAt: T0 - 2000 }));
    await core.store.put(paths.plants(UID), have('e-goldie'));
    show(core, '/plants/money-plant');
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
    const bar = screen.getByTestId('plant-actions');
    expect(bar.classList.contains('cat-bar--two')).toBe(true);
    expect(within(bar).getByTestId('act-open-entry').getAttribute('href')).toBe('/garden/plant/e-goldie');
    expect(within(bar).getByTestId('act-add-another').textContent).toBe('Add another');
    expect(within(bar).getByTestId('act-plan-another').textContent).toBe('Plan another');
    expect(screen.getByTestId('screen-plant').querySelector('.cat-page--bar2')).toBeTruthy();

    // Add another asks the space, like Plan to buy.
    fireEvent.click(within(bar).getByTestId('act-add-another'));
    const sheet = await screen.findByTestId('sheet-add');
    expect(sheet.textContent).toContain('Where does the new one live?');
    await waitFor(() => expect(pills(sheet)).toEqual(['East balcony', 'Bedroom window', 'Not sure yet']));
    fireEvent.click(within(sheet).getByTestId('space-opt-sp-bed'));
    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(2));
    const second = (await entries(core)).find((e) => e.id !== 'e-goldie')!;
    expect(second).toMatchObject({ catalogId: 'money-plant', status: 'have', spaceId: 'sp-bed' });
    expect(await core.store.get(`${paths.plants(UID)}/e-goldie`)).toMatchObject({ spaceId: 'sp-east', nickname: 'Goldie' });
    await waitFor(() => expect(screen.queryByTestId('sheet-add')).toBeNull());
    await waitFor(() => expect(events('plant_added')).toEqual([expect.objectContaining({ status: 'have' })]));

    // Plan another: a planned entry for another balcony, once the rest after the add is over.
    await waitFor(() => expect((screen.getByTestId('act-plan-another') as HTMLButtonElement).disabled).toBe(false), { timeout: 2500 });
    fireEvent.click(screen.getByTestId('act-plan-another'));
    const plan = await screen.findByTestId('sheet-plan');
    await waitFor(() => expect(chosen(plan)).toEqual(['space-opt-sp-bed'])); // s58: starts on the space just chosen
    fireEvent.click(within(plan).getByTestId('space-opt-sp-east'));
    fireEvent.click(within(plan).getByTestId('act-save-plan'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(3));
    expect((await entries(core)).filter((e) => e.status === 'planned')).toEqual([expect.objectContaining({ catalogId: 'money-plant', spaceId: 'sp-east' })]);
    expect((await screen.findByTestId('plant-added')).textContent).toBe('2 in your garden.'); // Open it still goes to the oldest
    expect(screen.getByTestId('act-open-entry').getAttribute('href')).toBe('/garden/plant/e-goldie');
  });

  it('a double tap on the sheet\'s save during one add still makes one entry', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), have('e-goldie'));
    show(core, '/plants/money-plant');
    fireEvent.click(await screen.findByTestId('act-add-another'));
    const save = within(await screen.findByTestId('sheet-add')).getByTestId('act-save-add');
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(async () => expect(await entries(core)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 30));
    expect(await entries(core)).toHaveLength(2);
    expect(events('plant_added')).toHaveLength(1);
  });

  // s58: the first add goes through the sheet, so the double tap lands on its save.
  it('a double tap on the first add\'s save makes one entry, and Add another ignores the second tap', async () => {
    const core = await makeServices();
    show(core, '/plants/money-plant');
    fireEvent.click(await screen.findByTestId('act-add-garden'));
    const save = within(await screen.findByTestId('sheet-add')).getByTestId('act-save-add');
    fireEvent.click(save);
    fireEvent.click(save);
    const another = (await screen.findByTestId('act-add-another')) as HTMLButtonElement;
    expect(another.disabled).toBe(true); // resting: the finger that just tapped lands on nothing new
    fireEvent.click(another);
    expect(screen.queryByTestId('sheet-add')).toBeNull();
    // Open it sits where Add to my garden was: the bar's second row.
    const rowsInBar = screen.getByTestId('plant-actions').querySelectorAll('.cat-bar__row');
    expect(within(rowsInBar[1] as HTMLElement).getByTestId('act-open-entry')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30));
    expect(await entries(core)).toHaveLength(1);
    expect(events('plant_added')).toHaveLength(1);
    await waitFor(() => expect(another.disabled).toBe(false), { timeout: 2500 });
  });
});

describe('a custom plant meets its catalogue page (s46, requirements-r2-4)', () => {
  const custom = (id: string, name: string, over: Partial<PlantEntry> = {}): PlantEntry => ({ id, catalogId: null, customName: name, customGroup: 'flowering', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: T0 - 5000, updatedAt: T0 - 5000, ...over });
  const showPlant = (core: CoreServices, id: string) => show(core, `/garden/plant/${id}`);

  it('"Rangoon creeper" shows Use it on its own page with the request, after the admin clears it and after the person removes it', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), custom('c-rc', 'Rangoon creeper'));
    const req: PlantRequest = { id: 'r-rc', by: UID, name: 'Rangoon creeper', status: 'added', catalogId: 'madhumalti', createdAt: T0, updatedAt: T0 };
    await core.store.put(paths.plantRequests, req);

    showPlant(core, 'c-rc');
    expect(await screen.findByTestId('act-use-guide')).toBeTruthy();
    cleanup();

    await clearRequest({ store: core.store, clock: core.clock }, req);
    expect(await core.store.list(paths.plantRequests)).toHaveLength(0);
    showPlant(core, 'c-rc');
    expect(await screen.findByTestId('act-use-guide')).toBeTruthy();
    cleanup();

    // The person's Remove on My requests.
    await core.store.put(paths.plantRequests, req);
    show(core, '/requests');
    fireEvent.click(await screen.findByTestId('act-withdraw-request'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    await waitFor(async () => expect(await core.store.list(paths.plantRequests)).toHaveLength(0));
    cleanup();
    showPlant(core, 'c-rc');
    fireEvent.click(await screen.findByTestId('act-use-guide'));
    await waitFor(async () => expect(await core.store.get(`${paths.plants(UID)}/c-rc`)).toMatchObject({ catalogId: 'madhumalti', customName: 'Rangoon creeper' }));
  });

  it('a made-up custom plant shows Use it only once a catalogue plant has its name', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), custom('c-glim', 'Glimmer fern'));
    showPlant(core, 'c-glim');
    await screen.findByTestId('plant-head');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('act-use-guide')).toBeNull();
    cleanup();
    act(() => registerExtra([fixturePlant({ id: 'glimmer-fern', english: 'Glimmer fern', hinglish: ['glimmer fern'], botanical: 'Glimmeria lucens' })]));
    showPlant(core, 'c-glim');
    expect(await screen.findByTestId('act-use-guide')).toBeTruthy();
  });

  it('on the catalogue page the bar offers to switch the custom entry before Add another', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), custom('c-rc', 'rangoon  creeper', { spaceId: 'sp-1' }));
    await core.store.put(paths.plants(UID), custom('c-other', 'Glimmer fern'));
    show(core, '/plants/madhumalti');
    const match = await screen.findByTestId('plant-custom-match');
    expect(match.getAttribute('data-entry')).toBe('c-rc');
    expect(match.textContent).toBe('Your rangoon  creeper is on general care.');
    const bar = screen.getByTestId('plant-actions');
    const buttons = [...bar.querySelectorAll('button, a')].map((b) => b.getAttribute('data-testid'));
    expect(buttons).toContain('act-switch-custom');
    expect(screen.queryByTestId('act-add-garden')).toBeNull(); // no blind add while a matching custom plant is waiting
    fireEvent.click(screen.getByTestId('act-switch-custom'));
    await waitFor(async () => expect(await core.store.get(`${paths.plants(UID)}/c-rc`)).toMatchObject({ catalogId: 'madhumalti', customName: 'rangoon  creeper', spaceId: 'sp-1' }));
    expect(await core.store.get(`${paths.plants(UID)}/c-other`)).toMatchObject({ catalogId: null });
    expect(await entries(core)).toHaveLength(2); // switched, nothing added
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
    expect(screen.getByTestId('act-open-entry').getAttribute('href')).toBe('/garden/plant/c-rc');
    expect(screen.queryByTestId('plant-custom-match')).toBeNull();
  });

  it('a custom plant whose shipped request names this plant is offered the switch too, whatever its name', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), custom('c-aunt', 'Aunt Lila cutting'));
    await core.store.put(paths.plantRequests, { id: 'r-aunt', by: UID, name: 'Aunt Lila cutting', status: 'added', catalogId: 'tulsi', createdAt: T0, updatedAt: T0 } satisfies PlantRequest);
    show(core, '/plants/tulsi');
    expect((await screen.findByTestId('plant-custom-match')).getAttribute('data-entry')).toBe('c-aunt');
    cleanup();
    show(core, '/plants/money-plant');
    await screen.findByTestId('act-add-garden');
    expect(screen.queryByTestId('plant-custom-match')).toBeNull();
  });
});
