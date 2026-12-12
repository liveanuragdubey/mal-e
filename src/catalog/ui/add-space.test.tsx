// s58: every add asks "Where does it live?" through the space picker, which can make a space on the spot.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { __resetForTest } from '../../analytics/core/gate';
import { __resetSlotsForTest, hasSlot, registerSlot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import { rememberedSpace, rememberSpace } from '../../domain/spaces';
import type { Ms, PlantEntry, Profile, Space } from '../../domain/types';
import { SpacePicker } from '../../light/ui';
import { ToastProvider } from '../../ui';
import { PlantPage } from './PlantPage';
import { PlantsScreen } from './PlantsScreen';
import { __resetTimerForTest } from './shared';

const UID = 'u-add-space-1';
const T0: Ms = new Date(2026, 0, 20, 10, 0, 0).getTime();

async function makeServices(spaces: Space[] = []): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Tara Example' }, clock: { now: () => T0 } });
  const profile: Profile = { uid: UID, displayName: 'Tara Example', city: { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' }, consentAt: T0, analyticsOn: true, isSeller: false, createdAt: T0 };
  await core.store.set(paths.user(UID), profile);
  for (const s of spaces) await core.store.put(paths.spaces(UID), s);
  return core;
}

const space = (id: string, name: string, createdAt: Ms, over: Partial<Space> = {}): Space => ({ id, name, kind: 'balcony', facing: 'E', openness: 'covered', createdAt, updatedAt: createdAt, ...over });
const HALL = space('sp-hall', 'Hall window', T0 - 3000, { kind: 'window', openness: 'window' });
const BACK = space('sp-back', 'Back balcony', T0 - 2000);

function show(core: CoreServices, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/plants" element={<PlantsScreen />} />
            <Route path="/plants/:catalogId" element={<PlantPage />} />
            <Route path="*" element={<div data-testid="elsewhere" />} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const entries = (core: CoreServices) => core.store.list<PlantEntry>(paths.plants(UID));
const chosen = (el: HTMLElement) => within(el).getAllByRole('radio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-testid'));
const pills = (el: HTMLElement) => within(el).getAllByRole('radio').map((b) => b.textContent);

async function openAddSheet() {
  fireEvent.click(await screen.findByTestId('act-add-garden'));
  return screen.findByTestId('sheet-add');
}

beforeEach(() => {
  __resetTimerForTest();
  sessionStorage.clear();
  if (!hasSlot('space.picker')) registerSlot('space.picker', SpacePicker);
});
afterEach(() => cleanup());
afterAll(() => {
  __resetForTest();
  __resetSlotsForTest();
});

describe('Add to my garden asks the space (s58 check 2)', () => {
  it('opens sheet-add with the picker and saves nothing until act-save-add', async () => {
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    expect(sheet.textContent).toContain('Where does it live?');
    expect(sheet.textContent).toContain('Each pot keeps its own space, light check and tasks.');
    expect(within(sheet).getByTestId('space-picker')).toBeTruthy();
    await waitFor(() => expect(pills(sheet)).toEqual(['Hall window', 'Back balcony', 'Not sure yet']));
    expect(chosen(sheet)).toEqual(['space-opt-none']); // two spaces and none remembered: Not sure yet
    expect(within(sheet).getByTestId('act-save-add').textContent).toBe('Add to my garden');
    expect(sheet.closest('form')).toBeNull();

    fireEvent.click(within(sheet).getByTestId('space-opt-sp-back'));
    await new Promise((r) => setTimeout(r, 30));
    expect(await entries(core)).toHaveLength(0);
    expect(screen.getByTestId('act-add-garden')).toBeTruthy();

    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
  });

  it('the second tap of a double tap lands on the scrim and the sheet stays open', async () => {
    const core = await makeServices([HALL]);
    show(core, '/plants/tulsi');
    await openAddSheet();
    fireEvent.click(document.querySelector('.ui-scrim')!);
    expect(screen.getByTestId('sheet-add')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 450));
    fireEvent.click(document.querySelector('.ui-scrim')!);
    expect(screen.queryByTestId('sheet-add')).toBeNull();
    expect(await entries(core)).toHaveLength(0);
  });

  it('a chosen pill is saved as the entry’s spaceId, remembered, and named in the toast', async () => {
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    fireEvent.click(await within(sheet).findByTestId('space-opt-sp-hall'));
    expect(chosen(sheet)).toEqual(['space-opt-sp-hall']);
    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ catalogId: 'tulsi', status: 'have', spaceId: 'sp-hall' });
    expect((await screen.findByTestId('toast')).textContent).toContain('Added to Hall window. Its care shows on Today.');
    expect(rememberedSpace()).toBe('sp-hall');
    await waitFor(() => expect(screen.queryByTestId('sheet-add')).toBeNull());
    expect((await screen.findByTestId('plant-added')).textContent).toBe('In your garden.');
  });

  it('Not sure yet saves no space and forgets the remembered one', async () => {
    rememberSpace('sp-back');
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    await waitFor(() => expect(chosen(sheet)).toEqual(['space-opt-sp-back']));
    fireEvent.click(within(sheet).getByTestId('space-opt-none'));
    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]!.spaceId).toBeNull();
    expect((await screen.findByTestId('toast')).textContent).toContain('Added to your garden. Its care shows on Today.');
    expect(rememberedSpace()).toBeNull();
  });

  it('a space made in the sheet is selected and saved on the entry', async () => {
    const core = await makeServices([HALL]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    await waitFor(() => expect(chosen(sheet)).toEqual(['space-opt-sp-hall'])); // the only space
    fireEvent.click(within(sheet).getByTestId('space-opt-new'));
    fireEvent.change(within(sheet).getByTestId('input-new-space-name'), { target: { value: 'Study window' } });
    fireEvent.change(within(sheet).getByTestId('input-new-space-kind'), { target: { value: 'window' } });
    fireEvent.click(within(sheet).getByTestId('act-create-space'));
    await waitFor(() => expect(within(sheet).queryByTestId('input-new-space-name')).toBeNull());
    const made = (await core.store.list<Space>(paths.spaces(UID))).find((s) => s.name === 'Study window')!;
    expect(made).toMatchObject({ kind: 'window', openness: 'window', facing: null });
    await waitFor(() => expect(chosen(sheet)).toEqual([`space-opt-${made.id}`]));
    expect(await entries(core)).toHaveLength(0); // making the space adds no plant

    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ catalogId: 'tulsi', spaceId: made.id });
    expect((await screen.findByTestId('toast')).textContent).toContain('Added to Study window. Its care shows on Today.');
  });

  it('Plan to buy uses the same picker and saves the chosen space', async () => {
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/curry-leaf');
    fireEvent.click(await screen.findByTestId('act-plan-plant'));
    const sheet = await screen.findByTestId('sheet-plan');
    expect(sheet.textContent).toContain('Where would it go?');
    fireEvent.click(await within(sheet).findByTestId('space-opt-sp-back'));
    fireEvent.click(within(sheet).getByTestId('act-save-plan'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]).toMatchObject({ status: 'planned', spaceId: 'sp-back' });
    expect((await screen.findByTestId('toast')).textContent).toContain('On your list to buy.');
  });
});

describe('where an add starts (s58 check 3)', () => {
  it('the remembered space is preselected', async () => {
    rememberSpace('sp-back');
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    await waitFor(() => expect(chosen(sheet)).toEqual(['space-opt-sp-back']));
    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]!.spaceId).toBe('sp-back');
  });

  it('a remembered space that was deleted is ignored: Not sure yet with two spaces', async () => {
    rememberSpace('sp-deleted');
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    await waitFor(() => expect(pills(sheet)).toHaveLength(3));
    expect(chosen(sheet)).toEqual(['space-opt-none']);
    expect(within(sheet).queryByTestId('space-opt-sp-deleted')).toBeNull();
  });

  it('a remembered space that was deleted is ignored: the only space with one', async () => {
    rememberSpace('sp-deleted');
    const core = await makeServices([BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    await waitFor(() => expect(chosen(sheet)).toEqual(['space-opt-sp-back']));
  });

  it('with no spaces it starts on Not sure yet', async () => {
    const core = await makeServices();
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    expect(pills(sheet)).toEqual(['Not sure yet']);
    expect(chosen(sheet)).toEqual(['space-opt-none']);
  });
});

describe('a plant from outside the list (s58, RequestSheet)', () => {
  it('Add it for now asks Where does it live? and saves the chosen space', async () => {
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    fireEvent.change(screen.getByTestId('input-plant-search'), { target: { value: 'Zorblax moonvine' } });
    fireEvent.click(await screen.findByTestId('act-request-plant'));
    fireEvent.click(within(await screen.findByTestId('request-sheet')).getByTestId('act-send-request'));
    const sent = await screen.findByTestId('request-sent');
    expect(sent.textContent).toContain('Where does it live?');
    const picker = within(sent).getByTestId('space-picker');
    await waitFor(() => expect(pills(picker)).toEqual(['Hall window', 'Back balcony', 'Not sure yet']));
    expect(chosen(picker)).toEqual(['space-opt-none']);
    // the picker sits under the type
    const type = within(sent).getByTestId('input-custom-type');
    expect(type.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.change(type, { target: { value: 'succulent' } });
    fireEvent.click(within(picker).getByTestId('space-opt-sp-hall'));
    fireEvent.click(within(sent).getByTestId('act-add-custom'));
    await screen.findByTestId('request-added');
    const es = await entries(core);
    expect(es).toHaveLength(1);
    expect(es[0]).toMatchObject({ catalogId: null, customName: 'Zorblax moonvine', customGroup: 'succulent', status: 'have', spaceId: 'sp-hall' });
    expect(rememberedSpace()).toBe('sp-hall');
  });

  it('starts on the remembered space', async () => {
    rememberSpace('sp-back');
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants');
    await screen.findByTestId('screen-plants');
    fireEvent.change(screen.getByTestId('input-plant-search'), { target: { value: 'Zorblax moonvine' } });
    fireEvent.click(await screen.findByTestId('act-request-plant'));
    fireEvent.click(within(await screen.findByTestId('request-sheet')).getByTestId('act-send-request'));
    const sent = await screen.findByTestId('request-sent');
    await waitFor(() => expect(chosen(sent)).toEqual(['space-opt-sp-back']));
    fireEvent.click(within(sent).getByTestId('act-add-custom'));
    await screen.findByTestId('request-added');
    expect((await entries(core))[0]!.spaceId).toBe('sp-back');
  });
});

describe('without the space.picker slot', () => {
  it('the sheet falls back to a select of the spaces', async () => {
    __resetSlotsForTest();
    const core = await makeServices([HALL, BACK]);
    show(core, '/plants/tulsi');
    const sheet = await openAddSheet();
    const select = within(sheet).getByTestId('input-space') as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.textContent)).toEqual(['Not sure yet', 'Hall window', 'Back balcony']));
    fireEvent.change(select, { target: { value: 'sp-back' } });
    fireEvent.click(within(sheet).getByTestId('act-save-add'));
    await waitFor(async () => expect(await entries(core)).toHaveLength(1));
    expect((await entries(core))[0]!.spaceId).toBe('sp-back');
  });
});
