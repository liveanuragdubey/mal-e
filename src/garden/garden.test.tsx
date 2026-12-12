import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { __resetSlotsForTest, registerSlot } from '../app/slots';
import { registerExtra } from '../catalog/core';
import { at, DAY, ev, fixtureEntry, fixturePlant } from '../care/fixtures';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { CareEvent, PlantEntry, Profile, Space } from '../domain/types';
import { ToastProvider } from '../ui';
import { GardenScreen } from './GardenScreen';
import { PlantScreen } from './PlantScreen';

const UID = 'u-garden-ui';
const NOW = at(2026, 1, 20);
const plant = fixturePlant(); // water every 3 days in every season

beforeAll(() => registerExtra([plant]));
afterEach(() => cleanup());
afterAll(() => __resetSlotsForTest());

async function seed(entries: PlantEntry[], events: CareEvent[] = [], spaces: Space[] = []): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Meera Test', city: { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' }, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };
  await core.store.set(paths.user(UID), profile);
  for (const e of entries) await core.store.put(paths.plants(UID), e);
  for (const e of events) await core.store.put(paths.events(UID), e);
  for (const s of spaces) await core.store.put(paths.spaces(UID), s);
  return core;
}

function show(core: CoreServices, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/garden" element={<GardenScreen />} />
            <Route path="/garden/plant/:id" element={<PlantScreen />} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const space = (id: string, name: string): Space => ({ id, name, kind: 'balcony', facing: null, openness: 'open', createdAt: NOW, updatedAt: NOW });
const fern = (id: string, over: Partial<PlantEntry> = {}) => fixtureEntry({ id, createdAt: at(2026, 1, 1) + id.length, ...over });
const rowOf = (id: string) => screen.getAllByTestId('garden-row').find((r) => r.getAttribute('data-entry') === id)!;
const getEntry = (core: CoreServices, id: string) => core.store.get<PlantEntry>(`${paths.plants(UID)}/${id}`);

describe('My garden list (R-1, R-2)', () => {
  it('says what to do when empty, and keeps Add a plant', async () => {
    const core = await seed([]);
    show(core, '/garden');
    expect((await screen.findByTestId('garden-empty')).textContent).toContain('No plants yet');
    expect(screen.getByText('Add the ones you have at home, even the one that is not looking great.')).toBeTruthy();
    expect(screen.getByTestId('act-add-plant').getAttribute('href')).toBe('/plants');
  });

  it('with no spaces lists every plant with its next task from nextDue', async () => {
    const core = await seed([fern('a1', { nickname: 'Fernando' }), fern('b22')], [ev('b22', 'water', NOW - DAY)]);
    show(core, '/garden');
    await screen.findAllByTestId('garden-row');
    expect(screen.getAllByTestId('garden-row')).toHaveLength(2);
    expect(within(rowOf('a1')).getByText(/Fernando/)).toBeTruthy();
    expect(within(rowOf('a1')).getByTestId('garden-next').textContent).toBe('Check soil today');
    expect(within(rowOf('b22')).getByText(/Test fern/)).toBeTruthy();
    expect(within(rowOf('b22')).getByText('परीक्षा')).toBeTruthy();
    expect(within(rowOf('b22')).getByTestId('garden-next').textContent).toBe('Water in 2 days');
    expect(screen.queryByText('No space yet')).toBeNull();
  });

  it('"By space" groups plants under their space and unplaced ones under "No space yet"', async () => {
    const core = await seed([fern('a1', { spaceId: 's1' }), fern('b22', { spaceId: 's2' }), fern('c333')], [], [space('s1', 'Living balcony'), space('s2', 'Kitchen window')]);
    show(core, '/garden');
    await screen.findAllByTestId('garden-row');
    fireEvent.click(screen.getByRole('radio', { name: 'By space' }));
    const groups = await screen.findAllByTestId('garden-group');
    const named = (n: string) => groups.find((g) => g.getAttribute('aria-label') === n)!;
    expect(within(named('Living balcony')).getAllByTestId('garden-row').map((r) => r.getAttribute('data-entry'))).toEqual(['a1']);
    expect(within(named('Kitchen window')).getAllByTestId('garden-row').map((r) => r.getAttribute('data-entry'))).toEqual(['b22']);
    expect(within(named('No space yet')).getAllByTestId('garden-row').map((r) => r.getAttribute('data-entry'))).toEqual(['c333']);
    expect(screen.getByTestId('open-space-s1').getAttribute('href')).toBe('/space/s1');
  });

  it('New space writes a space with facing null and the openness of its kind', async () => {
    const core = await seed([fern('a1')]);
    show(core, '/garden');
    fireEvent.click(await screen.findByTestId('act-new-space'));
    fireEvent.change(screen.getByTestId('input-space-name'), { target: { value: 'Bedroom window' } });
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: 'window' } });
    fireEvent.click(screen.getByTestId('act-save-space'));
    await waitFor(async () => expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(1));
    expect((await core.store.list<Space>(paths.spaces(UID)))[0]).toMatchObject({ name: 'Bedroom window', kind: 'window', facing: null, openness: 'window' });
  });
});

describe('Planned and Didn\'t make it (R-3, R-4)', () => {
  it('"I bought it" moves a planned plant to have and keeps its space', async () => {
    const core = await seed([fern('p1', { status: 'planned', spaceId: 's1' })], [], [space('s1', 'Living balcony')]);
    show(core, '/garden?view=planned');
    fireEvent.click(await screen.findByTestId('act-bought-plant'));
    await waitFor(async () => expect((await getEntry(core, 'p1'))!.status).toBe('have'));
    expect((await getEntry(core, 'p1'))!.spaceId).toBe('s1');
    expect(await screen.findByTestId('garden-planned-empty')).toBeTruthy();
  });

  it('"Didn\'t make it" asks for a reason, sets gone, leaves the default list, and the page still opens', async () => {
    const core = await seed([fern('g1'), fern('k22')]);
    const view = show(core, '/garden/plant/g1');
    fireEvent.click(await screen.findByTestId('act-gone-plant'));
    const save = screen.getByTestId('act-archive-plant') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText('It happens to everyone. Thanks for telling us; it helps the next one.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Too much water' }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(async () => expect(await getEntry(core, 'g1')).toMatchObject({ status: 'gone', goneReason: 'Too much water' }));
    expect((await screen.findByTestId('plant-gone')).textContent).toContain('Too much water');
    view.unmount();

    show(core, '/garden');
    await screen.findAllByTestId('garden-row');
    expect(screen.getAllByTestId('garden-row').map((r) => r.getAttribute('data-entry'))).toEqual(['k22']);
    cleanup();

    show(core, '/garden/plant/g1');
    expect(await screen.findByTestId('plant-head')).toBeTruthy();
    expect(screen.getByTestId('plant-gone')).toBeTruthy();
  });
});

describe('The plant page (R-5, R-6)', () => {
  it('renders the slots with the entry id, in order', async () => {
    for (const name of ['plant.expect', 'guide', 'plant.log', 'plant.health', 'fit.badge']) {
      registerSlot(name, (p: { entryId?: string; catalogId?: string }) => (
        <div data-testid={`slot-${name}`}>
          {p.entryId}
          {p.catalogId ? `|${p.catalogId}` : ''}
        </div>
      ));
    }
    const core = await seed([fern('e1')]);
    show(core, '/garden/plant/e1');
    await screen.findByTestId('plant-head');
    for (const name of ['plant.expect', 'plant.log', 'plant.health', 'fit.badge']) expect(screen.getByTestId(`slot-${name}`).textContent).toBe('e1');
    expect(screen.getByTestId('slot-guide').textContent).toBe('e1|fixture-fern');
    const order = ['plant.expect', 'guide', 'plant.log', 'plant.health'].map((n) => screen.getByTestId(`slot-${n}`));
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    __resetSlotsForTest();
  });

  it('Edit accepts empty values and rejects a negative or huge height and age', async () => {
    const core = await seed([fern('e1', { heightCm: 40, ageMonthsAtAdd: 6 })]);
    show(core, '/garden/plant/e1');
    fireEvent.click(await screen.findByTestId('act-edit-plant'));
    const height = screen.getByTestId('input-height');
    const age = screen.getByTestId('input-age');

    fireEvent.change(height, { target: { value: '-4' } });
    fireEvent.click(screen.getByTestId('act-save-plant'));
    expect(await screen.findByText('This cannot be below zero.')).toBeTruthy();

    fireEvent.change(height, { target: { value: '3001' } });
    fireEvent.change(age, { target: { value: '1201' } });
    fireEvent.click(screen.getByTestId('act-save-plant'));
    expect(await screen.findByText(/Over 30 metres/)).toBeTruthy();
    expect(screen.getByText(/over 100 years/)).toBeTruthy();
    expect((await getEntry(core, 'e1'))!.heightCm).toBe(40);

    fireEvent.change(height, { target: { value: '' } });
    fireEvent.change(age, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('act-save-plant'));
    await waitFor(async () => expect((await getEntry(core, 'e1'))!.heightCm).toBeUndefined());
    expect((await getEntry(core, 'e1'))!.ageMonthsAtAdd).toBeUndefined();
  });

  it('a custom plant shows its name and the general-care note; Move uses the plain select', async () => {
    const core = await seed([fern('c1', { catalogId: null, customName: 'Aunt Lila’s cutting', customGroup: 'succulent' })], [], [space('s1', 'Living balcony')]);
    show(core, '/garden/plant/c1');
    expect((await screen.findByTestId('plant-head')).textContent).toContain('Aunt Lila’s cutting');
    expect(screen.getByTestId('plant-general').textContent).toContain('general care for a succulent applies');
    fireEvent.click(screen.getByTestId('act-move-plant'));
    fireEvent.change(screen.getByTestId('input-space'), { target: { value: 's1' } });
    await waitFor(async () => expect((await getEntry(core, 'c1'))!.spaceId).toBe('s1'));
    expect((await screen.findByTestId('plant-space-link')).textContent).toBe('Living balcony');
    expect(screen.getByTestId('act-change-space').textContent).toBe('Change');
  });

  it('a missing plant says so', async () => {
    const core = await seed([]);
    show(core, '/garden/plant/nope');
    expect(await screen.findByText('This plant is not in your garden')).toBeTruthy();
  });
});
