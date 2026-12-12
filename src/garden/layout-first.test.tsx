// s57: My garden leads with the layout and the spaces; a new balcony starts as covered; the plant page's
// space row opens the move sheet.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetSlotsForTest, registerSlot } from '../app/slots';
import { registerExtra } from '../catalog/core';
import { at, fixtureEntry, fixturePlant } from '../care/fixtures';
import { paths } from '../data/core/paths';
import { PhotoTooLarge } from '../data/core/photos';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { Photos } from '../data/core/store';
import { rememberedSpace, rememberSpace } from '../domain/spaces';
import type { PlantEntry, Profile, Space } from '../domain/types';
import { ToastProvider } from '../ui';
import { GardenScreen } from './GardenScreen';
import { PlantScreen } from './PlantScreen';
import { noPlanKey, planPromptBody } from './text';

const UID = 'u-garden-layout';
const NOW = at(2026, 1, 20);

beforeAll(() => registerExtra([fixturePlant()]));
beforeEach(() => {
  localStorage.clear();
  rememberSpace(null);
});
afterEach(() => {
  cleanup();
  __resetSlotsForTest();
  vi.restoreAllMocks();
});

/** Photos that keep nothing: each save hands back the next slot, or throws `fail` when given. */
function fakePhotos(fail?: Error): Photos & { saved: string[] } {
  const saved: string[] = [];
  return {
    saved,
    async save() {
      if (fail) throw fail;
      const photoId = `${UID}_${saved.length}`;
      saved.push(photoId);
      return { photoId, thumb: 'data:image/jpeg;base64,AAAA' };
    },
    async url() {
      return '';
    },
    async remove() {},
    async forVision() {
      return { mediaType: 'image/jpeg' as const, data: '' };
    },
  };
}

async function seed(opts: { entries?: PlantEntry[]; spaces?: Space[]; planPhotoId?: string; demo?: boolean; photos?: Photos } = {}): Promise<CoreServices> {
  const base = createLocalServices({ user: { uid: UID, displayName: 'Tara Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Tara Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW, ...(opts.planPhotoId ? { planPhotoId: opts.planPhotoId } : {}) };
  await base.store.set(paths.user(UID), profile);
  for (const e of opts.entries ?? []) await base.store.put(paths.plants(UID), e);
  for (const s of opts.spaces ?? []) await base.store.put(paths.spaces(UID), s);
  return { ...base, photos: opts.photos ?? fakePhotos(), demo: !!opts.demo };
}

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

function show(core: CoreServices, entries: string[] = ['/garden']) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/garden" element={<GardenScreen />} />
            <Route path="/garden/plant/:id" element={<PlantScreen />} />
            <Route path="/garden/plan" element={<p>Plan screen</p>} />
            <Route path="/plants" element={<p>Plants tab</p>} />
          </Routes>
          <Where />
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const where = () => screen.getByTestId('where').textContent;
const space = (id: string, name: string, kind: Space['kind'] = 'balcony'): Space => ({ id, name, kind, facing: null, openness: 'covered', createdAt: NOW + id.length, updatedAt: NOW });
const fern = (id: string, over: Partial<PlantEntry> = {}) => fixtureEntry({ id, createdAt: at(2026, 1, 1) + id.length, ...over });
const png = () => new File(['x'], 'plan.png', { type: 'image/png' });

describe('the layout card (R-23)', () => {
  it('with no picture and no spaces asks for the layout first, with the plain-paper hint', async () => {
    const core = await seed();
    show(core);
    const card = await screen.findByTestId('garden-plan-prompt');
    expect(card.textContent).toContain("Start with your home's layout");
    expect(card.textContent).toContain("the builder's floor plan, or a sketch on paper");
    expect(within(card).getByTestId('act-take-plan').textContent).toContain('Take a photo of it');
    expect(within(card).getByTestId('act-choose-plan').textContent).toContain('Choose a picture');
    expect(within(card).getByTestId('act-skip-plan').textContent).toBe("I don't have one");
    expect(screen.queryByTestId('act-add-plan')).toBeNull();
  });

  it('names the count of spaces: "your 2 spaces", and "your space" for one', async () => {
    const core = await seed({ spaces: [space('s1', 'Living balcony'), space('s22', 'Kitchen window', 'window')] });
    show(core);
    await waitFor(() => expect(screen.getByTestId('garden-plan-prompt').textContent).toContain('then mark your 2 spaces on it.'));
    expect(planPromptBody(1)).toBe("Add a picture of your flat's layout, then mark your space on it.");
    expect(planPromptBody(0)).toContain('Then mark your balconies and windows on it');
  });

  it('sits first under the header, above the Plants / Planned switch', async () => {
    const core = await seed();
    show(core);
    const card = await screen.findByTestId('garden-plan-prompt');
    const seg = screen.getByRole('radiogroup', { name: 'Show' });
    expect(card.compareDocumentPosition(seg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Planned' }));
    expect(await screen.findByTestId('garden-plan-prompt')).toBeTruthy();
  });

  it('"I don\'t have one" hides it, leaves "Add a floor plan" under the rows, and survives a remount', async () => {
    const core = await seed({ entries: [fern('a1')] });
    const view = show(core);
    fireEvent.click(await screen.findByTestId('act-skip-plan'));
    expect(screen.queryByTestId('garden-plan-prompt')).toBeNull();
    expect(localStorage.getItem(noPlanKey(UID))).toBe('1');
    const link = await screen.findByTestId('act-add-plan');
    expect(link.getAttribute('href')).toBe('/garden/plan');
    expect(link.textContent).toBe('Add a floor plan');
    // Under the rows, above the room kept for Add a plant.
    const rows = screen.getAllByTestId('garden-row');
    expect(rows[rows.length - 1]!.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(screen.getByTestId('garden-fab-room')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    view.unmount();

    show(core);
    await screen.findAllByTestId('garden-row');
    expect(screen.queryByTestId('garden-plan-prompt')).toBeNull();
    expect(screen.getByTestId('act-add-plan')).toBeTruthy();
  });

  it('with no storage the skip lasts for the visit', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('no storage');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('no storage');
    });
    const core = await seed();
    show(core);
    fireEvent.click(await screen.findByTestId('act-skip-plan'));
    expect(screen.queryByTestId('garden-plan-prompt')).toBeNull();
    expect(screen.getByTestId('act-add-plan')).toBeTruthy();
  });

  it('with a plan picture renders the plan.preview slot and no card', async () => {
    registerSlot('plan.preview', () => <div data-testid="slot-plan-preview">plan</div>);
    const core = await seed({ planPhotoId: `${UID}_4` });
    show(core);
    expect(await screen.findByTestId('slot-plan-preview')).toBeTruthy();
    expect(screen.queryByTestId('garden-plan-prompt')).toBeNull();
    expect(screen.queryByTestId('act-add-plan')).toBeNull();
    const seg = screen.getByRole('radiogroup', { name: 'Show' });
    expect(screen.getByTestId('slot-plan-preview').compareDocumentPosition(seg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('with a picture and no slot registered shows nothing in its place', async () => {
    const core = await seed({ planPhotoId: `${UID}_4`, entries: [fern('a1')] });
    show(core);
    await screen.findAllByTestId('garden-row');
    expect(screen.queryByTestId('garden-plan-prompt')).toBeNull();
    expect(screen.queryByTestId('act-add-plan')).toBeNull();
  });

  it('in the demo renders the preview, never the card', async () => {
    registerSlot('plan.preview', () => <div data-testid="slot-plan-preview">plan</div>);
    const core = await seed({ demo: true });
    show(core, ['/garden?demo=1']);
    expect(await screen.findByTestId('slot-plan-preview')).toBeTruthy();
    expect(screen.queryByTestId('garden-plan-prompt')).toBeNull();
  });

  it('a picked picture is saved as the plan and opens the plan to arrange', async () => {
    const photos = fakePhotos();
    const core = await seed({ photos });
    show(core);
    await screen.findByTestId('garden-plan-prompt');
    fireEvent.change(screen.getByTestId('input-library-plan'), { target: { files: [png()] } });
    await waitFor(() => expect(where()).toBe('/garden/plan?arrange=1'));
    expect(photos.saved).toEqual([`${UID}_0`]);
    expect((await core.store.get<Profile>(paths.user(UID)))!.planPhotoId).toBe(`${UID}_0`);
  });

  it('a picture that fails says why and keeps the card', async () => {
    const core = await seed({ photos: fakePhotos(new PhotoTooLarge()) });
    show(core);
    await screen.findByTestId('garden-plan-prompt');
    fireEvent.change(screen.getByTestId('input-library-plan'), { target: { files: [png()] } });
    expect(await screen.findByTestId('toast')).toBeTruthy();
    expect(where()).toBe('/garden');
    expect(screen.getByTestId('act-take-plan')).toBeTruthy();
    expect((await core.store.get<Profile>(paths.user(UID)))!.planPhotoId).toBeUndefined();
  });
});

describe('spaces lead the list (R-3)', () => {
  it('two spaces and no plants show both sections with "Add a plant here", and no empty state', async () => {
    const core = await seed({ spaces: [space('s1', 'Living balcony'), space('s22', 'Kitchen window', 'window')] });
    show(core);
    const groups = await screen.findAllByTestId('garden-group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Living balcony', 'Kitchen window']);
    for (const g of groups) expect(g.textContent).toContain('No plants here yet.');
    expect(screen.queryByTestId('garden-empty')).toBeNull();
    expect(screen.getByTestId('act-new-space')).toBeTruthy();
    // No plant, so no group switch.
    expect(screen.queryByRole('radiogroup', { name: 'Group' })).toBeNull();

    const add = screen.getByTestId('act-add-here-s22');
    expect(add.textContent).toBe('Add a plant here');
    expect(add.getAttribute('href')).toBe('/plants');
    fireEvent.click(add);
    await waitFor(() => expect(where()).toBe('/plants'));
    expect(rememberedSpace()).toBe('s22');
  });

  it('"Add a plant here" keeps the demo in the address', async () => {
    const core = await seed({ demo: true, spaces: [space('s1', 'Living balcony')] });
    show(core, ['/garden?demo=1']);
    expect((await screen.findByTestId('act-add-here-s1')).getAttribute('href')).toBe('/plants?demo=1');
  });

  it('By space is the default with a space; ?group=all is flat; the Plan option is gone', async () => {
    const core = await seed({ entries: [fern('a1', { spaceId: 's1' }), fern('b22')], spaces: [space('s1', 'Living balcony'), space('s333', 'Empty terrace', 'terrace')] });
    const view = show(core);
    const groups = await screen.findAllByTestId('garden-group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Living balcony', 'Empty terrace', 'No space yet']);
    expect(screen.getByRole('radio', { name: 'By space' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('act-add-here-s333')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Plan' })).toBeNull();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Plants', 'Planned', 'All', 'By space']);

    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    await waitFor(() => expect(where()).toBe('/garden?group=all'));
    expect(screen.queryAllByTestId('garden-group')).toHaveLength(0);
    expect(screen.getAllByTestId('garden-row')).toHaveLength(2);
    view.unmount();

    show(core, ['/garden?group=all']);
    await screen.findAllByTestId('garden-row');
    expect(screen.queryAllByTestId('garden-group')).toHaveLength(0);
    expect(screen.getByRole('radio', { name: 'All' }).getAttribute('aria-checked')).toBe('true');
    cleanup();

    show(core, ['/garden?group=space']);
    expect(await screen.findAllByTestId('garden-group')).toHaveLength(3);
  });

  it('with no spaces the list is flat with no group switch', async () => {
    const core = await seed({ entries: [fern('a1'), fern('b22')] });
    show(core);
    await screen.findAllByTestId('garden-row');
    expect(screen.queryAllByTestId('garden-group')).toHaveLength(0);
    expect(screen.queryByRole('radiogroup', { name: 'Group' })).toBeNull();
  });

  it('an old ?view=plan link falls back to Plants', async () => {
    const core = await seed({ entries: [fern('a1')] });
    show(core, ['/garden?view=plan']);
    await screen.findAllByTestId('garden-row');
    expect(screen.getByRole('radio', { name: 'Plants' }).getAttribute('aria-checked')).toBe('true');
    expect(where()).toBe('/garden?view=plan');
  });

  it('"No plants yet" shows only with no plants and no spaces', async () => {
    const core = await seed();
    show(core);
    expect((await screen.findByTestId('garden-empty')).textContent).toContain('No plants yet');
  });
});

describe('the quick New space (R-3, R-19)', () => {
  async function addSpace(kind: Space['kind'], name: string) {
    fireEvent.click(await screen.findByTestId('act-new-space'));
    fireEvent.change(screen.getByTestId('input-space-name'), { target: { value: name } });
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: kind } });
    fireEvent.click(screen.getByTestId('act-save-space'));
  }

  it('a balcony starts covered; without a plan the toast says only "Space added."', async () => {
    const core = await seed();
    show(core);
    await addSpace('balcony', 'Living balcony');
    await waitFor(async () => expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(1));
    expect((await core.store.list<Space>(paths.spaces(UID)))[0]).toMatchObject({ kind: 'balcony', openness: 'covered' });
    expect((await screen.findByTestId('toast')).textContent).toBe('Space added.');
    // The new space has its section at once, and the card now counts it.
    expect((await screen.findAllByTestId('garden-group')).map((g) => g.getAttribute('aria-label'))).toEqual(['Living balcony']);
    await waitFor(() => expect(screen.getByTestId('garden-plan-prompt').textContent).toContain('then mark your space on it.'));
  });

  it('a terrace starts open; with a plan the toast points to it', async () => {
    const core = await seed({ planPhotoId: `${UID}_1` });
    show(core);
    await addSpace('terrace', 'Roof terrace');
    await waitFor(async () => expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(1));
    expect((await core.store.list<Space>(paths.spaces(UID)))[0]).toMatchObject({ kind: 'terrace', openness: 'open' });
    expect((await screen.findByTestId('toast')).textContent).toBe('Space added. Mark it on your floor plan.');
  });
});

describe("the plant page's space row (R-3)", () => {
  it('"Change" next to the space opens the move sheet, titled "Which space is it in?"', async () => {
    const core = await seed({ entries: [fern('a1', { spaceId: 's1' })], spaces: [space('s1', 'Living balcony'), space('s22', 'Kitchen window', 'window')] });
    show(core, ['/garden/plant/a1']);
    const change = await screen.findByTestId('act-change-space');
    await waitFor(() => expect(change.textContent).toBe('Change'));
    expect(within(screen.getByTestId('plant-space')).getByTestId('plant-space-link').getAttribute('href')).toBe('/space/s1');
    fireEvent.click(change);
    const sheet = await screen.findByTestId('sheet-move');
    expect(sheet.textContent).toContain('Which space is it in?');
    fireEvent.change(within(sheet).getByTestId('input-space'), { target: { value: 's22' } });
    await waitFor(async () => expect((await core.store.get<PlantEntry>(`${paths.plants(UID)}/a1`))!.spaceId).toBe('s22'));
    // The move in the actions card stays.
    expect(screen.getByTestId('act-move-plant').textContent).toBe('Move to another space');
  });

  it('"Choose a space" for a plant with none, using the space.picker slot when it is there', async () => {
    registerSlot('space.picker', ({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) => (
      <div data-testid="space-picker" role="radiogroup">
        <button type="button" role="radio" aria-checked={value === 's1'} data-testid="space-opt-s1" onClick={() => onChange('s1')}>
          Living balcony
        </button>
      </div>
    ));
    const core = await seed({ entries: [fern('a1')], spaces: [space('s1', 'Living balcony')] });
    show(core, ['/garden/plant/a1']);
    const choose = await screen.findByTestId('act-change-space');
    expect(choose.textContent).toBe('Choose a space');
    expect(screen.getByTestId('plant-space').textContent).toContain('No space yet');
    fireEvent.click(choose);
    fireEvent.click(within(await screen.findByTestId('sheet-move')).getByTestId('space-opt-s1'));
    await waitFor(async () => expect((await core.store.get<PlantEntry>(`${paths.plants(UID)}/a1`))!.spaceId).toBe('s1'));
    await waitFor(() => expect(screen.getByTestId('act-change-space').textContent).toBe('Change'));
  });

  it('a plant that is gone has no Change', async () => {
    const core = await seed({ entries: [fern('a1', { status: 'gone', goneReason: 'Not sure', spaceId: 's1' })], spaces: [space('s1', 'Living balcony')] });
    show(core, ['/garden/plant/a1']);
    await screen.findByTestId('plant-gone');
    expect(screen.queryByTestId('act-change-space')).toBeNull();
  });
});
