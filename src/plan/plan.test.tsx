import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed } from '../analytics/core/gate';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { Photos } from '../data/core/store';
import type { Ms, PlantEntry, Profile, Space } from '../domain/types';
import { ToastProvider } from '../ui';
import { adoptLoose, placeArea, putInSpace, setPlanPhoto } from './actions';
import { DEFAULT_AREA, fitMarkers } from './areas';
import { DEMO_NAME_BOXES, DEMO_PLAN_AREA, DEMO_PLAN_POS, DEMO_PLAN_SIZE, demoPlanSvg } from './demoPlan';
import { layoutPlan as layoutFrom, plantCount } from './drawing';
import { PlanPreview, missingText } from './PlanPreview';
import { adoptedText, adoptText, DROP_MISS_TEXT, HINTS, layoutPlan, pinLetters, PLAN_EMPTY_TEXT, PlanScreen } from './PlanScreen';

const UID = 'u-plan-1';
const T0: Ms = Date.UTC(2026, 11, 1, 6);

type Sent = { name: string; params: Record<string, unknown> };

async function recordEvents(): Promise<Sent[]> {
  __resetForTest();
  const sent: Sent[] = [];
  __setSinkForTest({ start: async () => true, send: (name, params) => void sent.push({ name, params }), stop: () => {} });
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
  return sent;
}

type Saved = { photoId: string; kind: string; visibility: string };

/** Photos that write a Photo document (no image decoding), so the store shows what was kept. */
function storePhotos(core: CoreServices): Photos & { saved: Saved[]; removed: string[] } {
  const saved: Saved[] = [];
  const removed: string[] = [];
  return {
    saved,
    removed,
    async save(_file, kind, visibility) {
      const photoId = `${UID}_${saved.length}`;
      await core.store.put(paths.photos, { id: photoId, owner: UID, kind, visibility, bytes: new Uint8Array([1]), w: 10, h: 10, createdAt: T0 });
      saved.push({ photoId, kind, visibility });
      return { photoId, thumb: 'data:image/jpeg;base64,AAAA' };
    },
    async url(id) {
      return `data:image/png;base64,${id}`;
    },
    async remove(id) {
      removed.push(id);
      await core.store.remove(paths.photo(id));
    },
    async forVision() {
      return { mediaType: 'image/jpeg' as const, data: '' };
    },
  };
}

async function makeServices(opts: { demo?: boolean; planPhotoId?: string } = {}) {
  const base = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => T0 }, demo: opts.demo });
  const core = { ...base } as CoreServices & { photos: ReturnType<typeof storePhotos> };
  core.photos = storePhotos(base);
  const profile: Profile = { uid: UID, displayName: 'Meera Test', city: null, consentAt: T0, analyticsOn: true, isSeller: false, createdAt: T0, ...(opts.planPhotoId ? { planPhotoId: opts.planPhotoId } : {}) };
  await core.store.set(paths.user(UID), profile);
  return core;
}

const space = (id: string, over: Partial<Space> = {}): Space => ({ id, name: `Space ${id}`, kind: 'balcony', facing: 'N', openness: 'open', createdAt: T0, updatedAt: T0, ...over });
const plant = (id: string, over: Partial<PlantEntry> = {}): PlantEntry => ({ id, catalogId: null, customName: `Plant ${id}`, status: 'have', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0, ...over });

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}</p>;
}

function show(core: CoreServices, path: string | string[] = '/garden/plan') {
  const entries = Array.isArray(path) ? path : [path];
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/garden/plan" element={<PlanScreen />} />
            <Route path="/garden/plant/:id" element={<Where />} />
            <Route path="/space/:id" element={<Where />} />
            <Route path="/garden" element={<Where />} />
            <Route path="/elsewhere" element={<Where />} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const BOARD = { left: 0, top: 100, width: 300, height: 200, right: 300, bottom: 300, x: 0, y: 100, toJSON: () => ({}) };
function sizeBoard() {
  const el = screen.getByTestId('plan-board');
  el.getBoundingClientRect = () => BOARD as DOMRect;
  return el;
}

const pngFile = () => new File([new Uint8Array([137, 80, 78, 71])], 'plan.png', { type: 'image/png' });

afterEach(() => {
  cleanup();
  __resetForTest();
  vi.restoreAllMocks();
});

const spaceDoc = (core: CoreServices, id: string) => core.store.get<Space>(`${paths.spaces(UID)}/${id}`);
const plantDoc = (core: CoreServices, id: string) => core.store.get<PlantEntry>(`${paths.plants(UID)}/${id}`);
const settle = () => act(async () => new Promise((r) => setTimeout(r, 10)));

/** Makes the plan board measure 300x200 px (jsdom measures every box as 0). */
function measureBoard() {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('plan-board') ? 300 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('plan-board') ? 200 : 0;
  });
}

describe('uploading a plan (R-23, R-54)', () => {
  it('with no plan the screen asks for a picture; choosing one stores a private "plan" photo, sets planPhotoId and fires floor_plan_set', async () => {
    const sent = await recordEvents();
    const core = await makeServices();
    show(core);
    expect((await screen.findByTestId('plan-empty')).textContent).toContain(PLAN_EMPTY_TEXT);

    fireEvent.change(screen.getByTestId('input-library-plan'), { target: { files: [pngFile()] } });

    expect(await screen.findByTestId('plan-image')).toBeTruthy();
    expect(core.photos.saved).toEqual([{ photoId: `${UID}_0`, kind: 'plan', visibility: 'private' }]);
    const photo = await core.store.get<{ kind: string; visibility: string }>(paths.photo(`${UID}_0`));
    expect(photo).toMatchObject({ kind: 'plan', visibility: 'private' });
    expect((await core.store.get<Profile>(paths.user(UID)))?.planPhotoId).toBe(`${UID}_0`);
    await waitFor(() => expect(sent.filter((e) => e.name === 'floor_plan_set')).toHaveLength(1));
    expect(sent.find((e) => e.name === 'floor_plan_set')!.params).toMatchObject({ replaced: false });
    expect(JSON.stringify(sent)).not.toContain(UID);
  });

  it('replacing the plan removes the old photo and fires floor_plan_set with replaced true', async () => {
    const sent = await recordEvents();
    const core = await makeServices();
    await setPlanPhoto({ ...core, uid: UID }, pngFile());
    show(core);
    fireEvent.click(await screen.findByTestId('act-change-plan'));
    const sheet = await screen.findByTestId('sheet-change-plan');
    fireEvent.change(within(sheet).getByTestId('input-library-plan'), { target: { files: [pngFile()] } });

    await waitFor(async () => expect((await core.store.get<Profile>(paths.user(UID)))?.planPhotoId).toBe(`${UID}_1`));
    await waitFor(() => expect(core.photos.removed).toEqual([`${UID}_0`]));
    expect(await core.store.get(paths.photo(`${UID}_0`))).toBeNull();
    expect(await core.store.get(paths.photo(`${UID}_1`))).not.toBeNull();
    await waitFor(() => expect(sent.filter((e) => e.name === 'floor_plan_set').map((e) => e.params.replaced)).toEqual([false, true]));
  });
});

describe('spaces are marked areas (R-23, s56)', () => {
  it('a space with only an old planPos shows a default area round it, and resizing writes planArea and planPos', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.5, y: 0.5 } }));
    show(core, '/garden/plan?arrange=1');
    await screen.findByTestId('plan-space-s1');
    // The wrapper is the area's box, in % of the picture.
    const box = screen.getByTestId('plan-space-s1').parentElement!;
    expect(box.getAttribute('style')).toContain('left: 41%');
    expect(box.getAttribute('style')).toContain(`width: ${DEFAULT_AREA.w * 100}%`);
    sizeBoard();
    const handle = screen.getByTestId('plan-resize-s1');
    expect(handle.getAttribute('aria-label')).toBe('Resize Space s1');
    fireEvent.pointerDown(handle, { clientX: 177, clientY: 300, button: 0, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientX: 190, clientY: 310 });
    fireEvent.pointerMove(window, { clientX: 207, clientY: 320 });
    fireEvent.pointerUp(window, { clientX: 207, clientY: 320 });
    await waitFor(async () => expect((await spaceDoc(core, 's1'))?.planArea).toEqual({ x: 0.41, y: 0.435, w: 0.28, h: 0.23 }));
    expect((await spaceDoc(core, 's1'))?.planPos).toEqual({ x: 0.55, y: 0.55 });
    expect((await spaceDoc(core, 's1'))?.updatedAt).toBe(T0);
  });

  it('resizing stops at 28 px each way and at the picture edge', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0.5, y: 0.5, w: 0.3, h: 0.3 } }));
    show(core, '/garden/plan?arrange=1');
    const handle = await screen.findByTestId('plan-resize-s1');
    sizeBoard();
    fireEvent.pointerDown(handle, { clientX: 240, clientY: 260, button: 0 });
    fireEvent.pointerMove(window, { clientX: 0, clientY: 0 });
    fireEvent.pointerUp(window, { clientX: 0, clientY: 0 });
    await waitFor(async () => expect((await spaceDoc(core, 's1'))?.planArea).toEqual({ x: 0.5, y: 0.5, w: 0.0933, h: 0.14 }));
    fireEvent.pointerDown(screen.getByTestId('plan-resize-s1'), { clientX: 178, clientY: 228, button: 0 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 900 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 900 });
    await waitFor(async () => expect((await spaceDoc(core, 's1'))?.planArea).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }));
  });

  it('dragging an area moves it inside the picture; a press without a move writes nothing', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }));
    show(core, '/garden/plan?arrange=1');
    const area = await screen.findByTestId('plan-space-s1');
    sizeBoard();
    fireEvent.pointerDown(area, { clientX: 60, clientY: 140, button: 0 });
    fireEvent.pointerUp(window, { clientX: 61, clientY: 140 });
    await settle();
    expect((await spaceDoc(core, 's1'))?.planArea).toEqual({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 });

    fireEvent.pointerDown(screen.getByTestId('plan-space-s1'), { clientX: 60, clientY: 140, button: 0 });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 160 });
    // While it moves, the area is drawn at its live place.
    await waitFor(() => expect(screen.getByTestId('plan-space-s1').parentElement!.getAttribute('style')).toContain('left: 20%'));
    fireEvent.pointerUp(window, { clientX: 90, clientY: 160 });
    await waitFor(async () => expect((await spaceDoc(core, 's1'))?.planArea).toEqual({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }));
    expect((await spaceDoc(core, 's1'))?.planPos).toEqual({ x: 0.3, y: 0.3 });

    // Far past the edge, it stops at the edge.
    fireEvent.pointerDown(screen.getByTestId('plan-space-s1'), { clientX: 90, clientY: 160, button: 0 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 900 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 900 });
    await waitFor(async () => expect((await spaceDoc(core, 's1'))?.planArea).toEqual({ x: 0.8, y: 0.8, w: 0.2, h: 0.2 }));
  });

  it('a tray space tapped and then the plan tapped gets a default area centred there, clamped inside', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s2'));
    await core.store.put(paths.plants(UID), plant('e1', { spaceId: 's2' }));
    await core.store.put(paths.plants(UID), plant('e2', { spaceId: 's2' }));
    show(core);
    const chip = await screen.findByTestId('tray-space-s2');
    await waitFor(() => expect(chip.textContent).toBe('Space s2· 2'));
    // Plants of a space that is not on the plan come with it: they are not listed on their own.
    expect(screen.queryByTestId('tray-plant-e1')).toBeNull();
    fireEvent.click(chip);
    expect(screen.getByTestId('tray-space-s2').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('plan-hint').textContent).toBe(HINTS.space);
    const board = sizeBoard();
    fireEvent.click(board, { clientX: 150, clientY: 200 });
    await waitFor(async () => expect((await spaceDoc(core, 's2'))?.planArea).toEqual({ x: 0.41, y: 0.435, w: 0.18, h: 0.13 }));
    expect((await spaceDoc(core, 's2'))?.planPos).toEqual({ x: 0.5, y: 0.5 });
    const area = await screen.findByTestId('plan-space-s2');
    expect(area.getAttribute('data-plants')).toBe('2');
    expect(screen.getByTestId('plan-hint').textContent).toBe(HINTS.view);

    // A tap at the far corner keeps the whole area inside.
    const core2 = await makeServices({ planPhotoId: 'p0' });
    cleanup();
    await core2.store.put(paths.spaces(UID), space('s3'));
    show(core2);
    fireEvent.click(await screen.findByTestId('tray-space-s3'));
    fireEvent.click(sizeBoard(), { clientX: 300, clientY: 300 });
    await waitFor(async () => expect((await spaceDoc(core2, 's3'))?.planArea).toEqual({ x: 0.82, y: 0.87, w: 0.18, h: 0.13 }));
  });

  it('a tray plant tapped and then a space\'s area tapped gets that spaceId and loses planPos', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0, y: 0, w: 0.5, h: 0.5 } }));
    await core.store.put(paths.spaces(UID), space('s2', { planArea: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }));
    await core.store.put(paths.plants(UID), plant('e1', { spaceId: 'gone-space' }));
    show(core);
    fireEvent.click(await screen.findByTestId('tray-plant-e1'));
    expect(screen.getByTestId('plan-hint').textContent).toBe(HINTS.plant);
    sizeBoard();
    // Tapping the area itself: the board catches it before the area's link opens the space.
    fireEvent.click(screen.getByTestId('plan-space-s2'), { clientX: 250, clientY: 250 });
    await waitFor(async () => expect((await plantDoc(core, 'e1'))?.spaceId).toBe('s2'));
    expect(screen.queryByTestId('where')).toBeNull();
    expect(await screen.findByTestId('plan-plant-e1')).toBeTruthy();
    expect(screen.queryByTestId('tray-plant-e1')).toBeNull();
    expect(screen.getByTestId('plan-space-s2').getAttribute('data-plants')).toBe('1');
  });

  it('putInSpace clears an old planPos', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), plant('e1', { planPos: { x: 0.2, y: 0.2 } }));
    await putInSpace({ ...core, uid: UID }, 'e1', 's9');
    const doc = await plantDoc(core, 'e1');
    expect(doc?.spaceId).toBe('s9');
    expect(doc && 'planPos' in doc ? doc.planPos : undefined).toBeUndefined();
  });

  it('a tap outside every area writes nothing and says so', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0, y: 0, w: 0.3, h: 0.3 } }));
    await core.store.put(paths.plants(UID), plant('e1'));
    show(core);
    fireEvent.click(await screen.findByTestId('tray-plant-e1'));
    fireEvent.click(sizeBoard(), { clientX: 250, clientY: 250 });
    expect((await screen.findByTestId('toast')).textContent).toContain(DROP_MISS_TEXT);
    await settle();
    const doc = await plantDoc(core, 'e1');
    expect(doc?.spaceId).toBeNull();
    expect(doc?.updatedAt).toBe(T0);
  });

  it('while arranging, a tray plant dragged onto an area joins it; dropped outside every area it stays', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0, y: 0, w: 0.5, h: 0.5 } }));
    await core.store.put(paths.plants(UID), plant('e1'));
    await core.store.put(paths.plants(UID), plant('e2'));
    show(core, '/garden/plan?arrange=1');
    const chip = await screen.findByTestId('tray-plant-e2');
    sizeBoard();
    fireEvent.pointerDown(chip, { clientX: 50, clientY: 500, button: 0 });
    fireEvent.pointerMove(window, { clientX: 250, clientY: 280 });
    fireEvent.pointerUp(window, { clientX: 250, clientY: 280 });
    expect((await screen.findByTestId('toast')).textContent).toContain(DROP_MISS_TEXT);
    fireEvent.pointerDown(screen.getByTestId('tray-plant-e1'), { clientX: 50, clientY: 500, button: 0 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 300 });
    fireEvent.pointerUp(window, { clientX: 75, clientY: 150 });
    await waitFor(async () => expect((await plantDoc(core, 'e1'))?.spaceId).toBe('s1'));
    expect((await plantDoc(core, 'e2'))?.spaceId).toBeNull();
  });

  it('"Put them in" moves each loose plant to its nearest space', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0, y: 0, w: 0.3, h: 0.3 } }));
    await core.store.put(paths.spaces(UID), space('s2', { planArea: { x: 0.6, y: 0.6, w: 0.3, h: 0.3 } }));
    await core.store.put(paths.plants(UID), plant('e1', { planPos: { x: 0.35, y: 0.1 } }));
    await core.store.put(paths.plants(UID), plant('e2', { planPos: { x: 0.7, y: 0.95 } }));
    await core.store.put(paths.plants(UID), plant('e3', { planPos: { x: 0.2, y: 0.2 }, spaceId: 'missing' }));
    // A plant in a space on the plan is drawn in its area, whatever old position it has.
    await core.store.put(paths.plants(UID), plant('e4', { planPos: { x: 0.9, y: 0.1 }, spaceId: 's1' }));
    show(core);
    const card = await screen.findByTestId('plan-adopt');
    await waitFor(() => expect(card.textContent).toContain(adoptText(3)));
    expect(adoptText(3)).toBe('3 plants sit on the plan outside a space. Put each into the space nearest to it?');
    for (const id of ['e1', 'e2', 'e3']) {
      const dot = screen.getByTestId(`plan-loose-${id}`);
      expect(dot.getAttribute('aria-hidden')).toBe('true');
      expect(dot.tagName).toBe('SPAN');
      expect(screen.getByTestId(`tray-plant-${id}`)).toBeTruthy();
    }
    expect(screen.queryByTestId('plan-loose-e4')).toBeNull();
    expect(screen.getByTestId('plan-space-s1').getAttribute('data-plants')).toBe('1');

    fireEvent.click(screen.getByTestId('act-adopt-plants'));
    expect((await screen.findByTestId('toast')).textContent).toContain(adoptedText(3));
    expect(adoptedText(3)).toBe('3 plants are in their spaces now. Change any of them from its page.');
    expect((await plantDoc(core, 'e1'))?.spaceId).toBe('s1');
    expect((await plantDoc(core, 'e2'))?.spaceId).toBe('s2');
    expect((await plantDoc(core, 'e3'))?.spaceId).toBe('s1');
    for (const id of ['e1', 'e2', 'e3']) expect((await plantDoc(core, id))?.planPos).toBeUndefined();
    await waitFor(() => expect(screen.queryByTestId('plan-adopt')).toBeNull());
  });

  it('adoptLoose stops at a failed write and leaves the rest as they are', async () => {
    const core = await makeServices();
    await core.store.put(paths.plants(UID), plant('e1', { planPos: { x: 0.1, y: 0.1 } }));
    await core.store.put(paths.plants(UID), plant('e3', { planPos: { x: 0.1, y: 0.1 } }));
    const areas = [{ id: 's1', area: { x: 0, y: 0, w: 0.3, h: 0.3 } }];
    // e2 is not in the store, so its write fails.
    await expect(
      adoptLoose({ ...core, uid: UID }, [{ id: 'e1', pos: { x: 0.1, y: 0.1 } }, { id: 'e2', pos: { x: 0.1, y: 0.1 } }, { id: 'e3', pos: { x: 0.1, y: 0.1 } }], areas),
    ).rejects.toThrow();
    expect((await plantDoc(core, 'e1'))?.spaceId).toBe('s1');
    expect((await plantDoc(core, 'e3'))?.spaceId).toBeNull();
    expect((await plantDoc(core, 'e3'))?.planPos).toEqual({ x: 0.1, y: 0.1 });
  });

  it('placeArea writes planArea and its centre as planPos in one patch', async () => {
    const core = await makeServices();
    await core.store.put(paths.spaces(UID), space('s1'));
    await placeArea({ ...core, uid: UID }, 's1', { x: 0.9, y: 0.2, w: 0.2, h: 0.4 });
    const doc = await spaceDoc(core, 's1');
    expect(doc?.planArea).toEqual({ x: 0.8, y: 0.2, w: 0.2, h: 0.4 });
    expect(doc?.planPos).toEqual({ x: 0.9, y: 0.4 });
  });

  it('a new space made in the tray is chosen, ready to be placed', async () => {
    const sent = await recordEvents();
    const core = await makeServices({ planPhotoId: 'p0' });
    show(core);
    fireEvent.click(await screen.findByTestId('act-new-space-plan'));
    const sheet = await screen.findByTestId('sheet-new-space');
    const name = within(sheet).getByTestId('input-space-name');
    expect(name.getAttribute('maxlength')).toBe('40');
    expect(name.getAttribute('enterkeyhint')).toBe('next');
    expect((within(sheet).getByTestId('input-space-kind') as HTMLSelectElement).value).toBe('balcony');
    fireEvent.change(name, { target: { value: 'Utility' } });
    fireEvent.change(within(sheet).getByTestId('input-space-kind'), { target: { value: 'window' } });
    fireEvent.click(within(sheet).getByTestId('act-save-space'));
    await waitFor(() => expect(screen.queryByTestId('sheet-new-space')).toBeNull());
    const all = await core.store.list<Space>(paths.spaces(UID));
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: 'Utility', kind: 'window', facing: null, openness: 'window' });
    expect(screen.getByTestId('plan-hint').textContent).toBe(HINTS.space);
    const chip = await screen.findByTestId(`tray-space-${all[0]!.id}`);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(sent.filter((e) => e.name === 'space_created')).toHaveLength(1));
  });
});

describe('plants inside their area (R-23, s56)', () => {
  it('unmeasured (jsdom), every plant is a 14 px dot inside its area, hidden from taps and readers', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }));
    for (const k of ['a', 'b', 'c']) await core.store.put(paths.plants(UID), plant(`e${k}`, { spaceId: 's1' }));
    show(core);
    const dot = await screen.findByTestId('plan-plant-ec');
    expect(dot.getAttribute('data-size')).toBe('14');
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    expect(dot.tagName).toBe('SPAN');
    const box = screen.getByTestId('plan-space-s1').parentElement!;
    for (const k of ['a', 'b', 'c']) expect(box.contains(screen.getByTestId(`plan-plant-e${k}`))).toBe(true);
  });

  it('measured, one plant in a roomy area is a 44 px thumb that is not a link (the area is the one target there); many in a small area are dots with a "+N" when some do not fit', async () => {
    measureBoard();
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('big', { name: 'Living balcony', planArea: { x: 0, y: 0, w: 0.6, h: 0.6 } }));
    await core.store.put(paths.spaces(UID), space('tiny', { name: 'Kitchen sill', planArea: { x: 0.9, y: 0.9, w: 0.0667, h: 0.1 } }));
    await core.store.put(paths.plants(UID), plant('e1', { spaceId: 'big' }));
    for (let i = 0; i < 40; i++) await core.store.put(paths.plants(UID), plant(`t${String(i).padStart(2, '0')}`, { spaceId: 'tiny' }));
    show(core);
    const mark = await screen.findByTestId('plan-plant-e1');
    await waitFor(() => expect(mark.getAttribute('data-size')).toBe('44'));
    expect(mark.getAttribute('style')).toContain('left: 90px');
    expect(mark.getAttribute('style')).toContain('top: 60px');
    // Wave 24: a 44 px plant link sat on top of its area's link (an overlap fault at 430 px). The
    // marker is now drawn only: a span hidden from readers, with no link or button in or around it.
    expect(mark.tagName).toBe('SPAN');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.hasAttribute('href')).toBe(false);
    expect(mark.closest('a, button')).toBeNull();
    expect(mark.querySelector('a, button')).toBeNull();
    expect(mark.querySelector('.ui-thumb')).not.toBeNull();
    const board = screen.getByTestId('plan-board');
    expect([...board.querySelectorAll('a, button')].map((el) => el.getAttribute('data-testid'))).toEqual(['plan-space-big', 'plan-space-tiny']);
    expect(board.querySelector('a[href^="/garden/plant/"]')).toBeNull();
    // 20x20 px holds four 7 px dots; the rest are counted on the tag.
    const fit = fitMarkers({ width: 20, height: 20 }, 40);
    expect(screen.getAllByTestId(/^plan-plant-t/)).toHaveLength(fit.points.length);
    expect(screen.getByTestId('plan-space-tiny').parentElement!.textContent).toBe(`KS+${fit.hidden}`);
    expect(screen.getByTestId('plan-space-tiny').hasAttribute('data-tap-ok')).toBe(true);
    expect(screen.getByTestId('plan-space-big').hasAttribute('data-tap-ok')).toBe(false);
    // A tap on the thumb passes through to the area (pointer-events none in plan.css): the space opens.
    fireEvent.click(screen.getByTestId('plan-space-big'));
    expect((await screen.findByTestId('where')).textContent).toBe('/space/big');
  });

  it('the stylesheet keeps every plant marker out of pointer events, at every size', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'plan', 'plan.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = css
      .split('}')
      .map((chunk) => chunk.split('{'))
      .filter((p): p is [string, string] => p.length === 2)
      .map(([sel, body]) => ({ sel: sel.trim(), body }));
    const base = rules.find((r) => r.sel === '.plan-marker');
    expect(base?.body).toMatch(/pointer-events:\s*none/);
    for (const r of rules.filter((x) => x.sel.includes('plan-marker'))) expect(r.body, r.sel).not.toMatch(/pointer-events:\s*(auto|all|visible)/);
  });

  it('with Arrange on, markers are never links and each area has its resize handle', async () => {
    measureBoard();
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('big', { planArea: { x: 0, y: 0, w: 0.6, h: 0.6 } }));
    await core.store.put(paths.plants(UID), plant('e1', { spaceId: 'big' }));
    show(core, '/garden/plan?arrange=1');
    const mark = await screen.findByTestId('plan-plant-e1');
    await waitFor(() => expect(mark.getAttribute('data-size')).toBe('44'));
    expect(mark.tagName).toBe('SPAN');
    expect(screen.getByTestId('plan-space-big').tagName).toBe('DIV');
    expect(screen.getByTestId('plan-hint').textContent).toBe(HINTS.arrange);
    expect(screen.getByTestId('plan-resize-big')).toBeTruthy();
  });
});

describe('the tray, the legend and the links (R-23)', () => {
  it('spaces with no area and plants with no space sit in the tray; planned and gone plants are not on the plan', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    await core.store.put(paths.spaces(UID), space('s2'));
    await core.store.put(paths.plants(UID), plant('e2', { spaceId: 's1' }));
    await core.store.put(paths.plants(UID), plant('e3', { spaceId: 's2' }));
    await core.store.put(paths.plants(UID), plant('e4'));
    await core.store.put(paths.plants(UID), plant('e5', { status: 'planned', spaceId: 's1' }));
    await core.store.put(paths.plants(UID), plant('e6', { status: 'gone', planPos: { x: 0.5, y: 0.5 } }));
    show(core);

    const tray = await screen.findByTestId('plan-tray');
    await waitFor(() => expect(within(tray).queryByTestId('tray-plant-e4')).not.toBeNull());
    expect(within(tray).getByTestId('tray-space-s2')).toBeTruthy();
    expect(within(tray).queryByTestId('tray-plant-e3')).toBeNull();
    expect(within(tray).queryByTestId('tray-space-s1')).toBeNull();
    expect(within(tray).queryByTestId('tray-plant-e2')).toBeNull();
    expect(screen.queryByTestId('tray-plant-e5')).toBeNull();
    expect(screen.queryByTestId('plan-plant-e5')).toBeNull();
    expect(screen.queryByTestId('plan-plant-e6')).toBeNull();
    expect(screen.queryByTestId('plan-loose-e6')).toBeNull();
    expect(within(screen.getByTestId('plan-space-s1').parentElement!).getByTestId('plan-plant-e2')).toBeTruthy();
    expect(within(tray).getByTestId('act-new-space-plan').textContent).toBe('New space');
  });

  it('tapping an area opens /space/:id; the legend row names it with its plant count and opens it too', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { name: 'Living balcony', planArea: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }));
    await core.store.put(paths.spaces(UID), space('s2', { name: 'Utility', planArea: { x: 0.6, y: 0.1, w: 0.3, h: 0.3 } }));
    for (const k of ['a', 'b', 'c']) await core.store.put(paths.plants(UID), plant(`e${k}`, { spaceId: 's1' }));
    show(core);
    const area = await screen.findByTestId('plan-space-s1');
    expect(area.getAttribute('href')).toBe('/space/s1');
    expect(area.getAttribute('aria-label')).toBe('Living balcony');
    expect(area.parentElement!.textContent).toBe('LB');
    await waitFor(() => expect(screen.getByTestId('plan-legend-s1').textContent).toBe('LBLiving balcony· 3 plants'));
    expect(screen.getByTestId('plan-legend-s2').textContent).toBe('UtUtility· No plants yet');
    expect(screen.getByTestId('plan-legend-s1').getAttribute('href')).toBe('/space/s1');
    expect(within(screen.getByTestId('plan-board')).queryByText('Living balcony')).toBeNull();
    fireEvent.click(area);
    expect((await screen.findByTestId('where')).textContent).toBe('/space/s1');
  });

  it('with Arrange on, a tap on an area does not leave the plan; the switch is kept in the address', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }));
    show(core);
    const sw = await screen.findByTestId('act-arrange-plan');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(screen.getByTestId('act-arrange-plan').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('plan-space-s1'));
    expect(screen.queryByTestId('where')).toBeNull();
    expect(screen.getByTestId('plan-board').className).toContain('plan-board--arrange');
  });

  it('pin letters come from the first two words; counts read naturally', () => {
    expect(pinLetters('Living balcony')).toBe('LB');
    expect(pinLetters('Guest room balcony')).toBe('GR');
    expect(pinLetters('Living-dining')).toBe('LD');
    expect(pinLetters('kitchen')).toBe('Ki');
    expect(pinLetters('  ')).toBe('?');
    expect([0, 1, 4].map(plantCount)).toEqual(['No plants yet', '1 plant', '4 plants']);
    expect([1, 2].map(missingText)).toEqual(['1 space is not on the plan yet.', '2 spaces are not on the plan yet.']);
  });

  it('layoutPlan sorts the same way without a screen', () => {
    const l = layoutPlan(
      [space('a', { planPos: { x: 0.1, y: 0.1 } }), space('b'), space('c', { planArea: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 } })],
      [plant('p1', { spaceId: 'a' }), plant('p2', { spaceId: 'b' }), plant('p3'), plant('p4', { planPos: { x: 0.9, y: 0.9 } }), plant('p5', { spaceId: 'c' })],
    );
    expect(l.placed.map((p) => [p.space.id, p.plants.map((e) => e.id)])).toEqual([['a', ['p1']], ['c', ['p5']]]);
    expect(l.traySpaces.map((s) => [s.space.id, s.count])).toEqual([['b', 1]]);
    expect(l.trayPlants.map((p) => p.id)).toEqual(['p3', 'p4']);
    expect(l.loose.map((p) => p.entry.id)).toEqual(['p4']);
  });
});

describe('back (owner feedback, 12 Dec)', () => {
  it('goes back in history when there is history', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    show(core, ['/elsewhere', '/garden/plan']);
    await screen.findByTestId('plan-board');
    fireEvent.click(screen.getByTestId('act-go-back'));
    expect((await screen.findByTestId('where')).textContent).toBe('/elsewhere');
  });

  it('opened directly, it goes to My garden', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    show(core);
    await screen.findByTestId('plan-board');
    fireEvent.click(screen.getByTestId('act-go-back'));
    expect((await screen.findByTestId('where')).textContent).toBe('/garden');
  });

  it('the empty state goes back in history too', async () => {
    const core = await makeServices();
    show(core, ['/elsewhere', '/garden/plan']);
    await screen.findByTestId('plan-empty');
    fireEvent.click(screen.getByTestId('act-go-back'));
    expect((await screen.findByTestId('where')).textContent).toBe('/elsewhere');
  });
});

describe('the preview for My garden (slot plan.preview)', () => {
  function showPreview(core: CoreServices) {
    return render(
      <MemoryRouter initialEntries={['/garden']}>
        <ServicesProvider core={core}>
          <ToastProvider>
            <PlanPreview />
          </ToastProvider>
        </ServicesProvider>
      </MemoryRouter>,
    );
  }

  it('renders nothing without a plan picture outside the demo', async () => {
    const core = await makeServices();
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    showPreview(core);
    await settle();
    expect(screen.queryByTestId('plan-preview')).toBeNull();
    expect(screen.queryByTestId('act-open-plan')).toBeNull();
  });

  it('with a picture: one link to the plan, areas and markers that are not links, Arrange, and the spaces not on it yet', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planArea: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }));
    await core.store.put(paths.spaces(UID), space('s2'));
    await core.store.put(paths.spaces(UID), space('s3'));
    await core.store.put(paths.plants(UID), plant('e1', { spaceId: 's1' }));
    showPreview(core);
    const card = await screen.findByTestId('plan-preview');
    const open = within(card).getByTestId('act-open-plan');
    expect(open.getAttribute('href')).toBe('/garden/plan');
    expect(open.getAttribute('aria-label')).toBe('Open the floor plan');
    await waitFor(() => expect(within(open).getByTestId('plan-space-s1')).toBeTruthy());
    expect(within(open).getByTestId('plan-space-s1').tagName).toBe('SPAN');
    expect(within(open).getByTestId('plan-plant-e1').tagName).toBe('SPAN');
    expect(open.querySelectorAll('a')).toHaveLength(0);
    expect(open.querySelector('[data-testid^="plan-resize-"]')).toBeNull();
    expect(within(card).getByTestId('act-arrange-from-garden').getAttribute('href')).toBe('/garden/plan?arrange=1');
    expect(within(card).getByTestId('act-arrange-from-garden').textContent).toBe('Arrange');
    await waitFor(() => expect(within(card).getByTestId('plan-preview-missing').textContent).toBe('2 spaces are not on the plan yet.'));
    expect(card.querySelector('[data-testid="plan-tray"], [data-testid="plan-hint"]')).toBeNull();
    // The frame keeps a shape before the picture loads, at most 280 px tall.
    const frame = within(card).getByTestId('plan-preview-frame');
    expect(frame.getAttribute('style')).toContain('aspect-ratio');
    expect(frame.className).toContain('plan-preview__frame--loading');
  });

  it('in the demo it shows the drawn sample with the demo rooms, and keeps the demo in its links', async () => {
    const core = await makeServices({ demo: true });
    await core.store.put(paths.spaces(UID), space('living-balcony', { name: 'Living balcony', planPos: DEMO_PLAN_POS['living-balcony'] }));
    showPreview(core);
    const card = await screen.findByTestId('plan-preview');
    expect(within(card).getByTestId('act-open-plan').getAttribute('href')).toBe('/garden/plan?demo=1');
    expect(within(card).getByTestId('act-arrange-from-garden').getAttribute('href')).toBe('/garden/plan?arrange=1&demo=1');
    expect(within(card).getByTestId('plan-preview-image').getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    const area = await within(card).findByTestId('plan-space-living-balcony');
    expect(area.parentElement!.getAttribute('style')).toContain(`left: ${Math.round(DEMO_PLAN_AREA['living-balcony']!.x * 1_000_000) / 10_000}%`);
    expect(within(card).getByTestId('plan-preview-frame').getAttribute('style')).toContain(`${Math.round((280 * DEMO_PLAN_SIZE.width) / DEMO_PLAN_SIZE.height)}px`);
  });
});

describe('the demo', () => {
  it('shows the drawn sample layout with each demo balcony as its drawn room, over the seed\'s old pin', async () => {
    const core = await makeServices({ demo: true });
    await core.store.put(paths.spaces(UID), space('living-balcony', { name: 'Living balcony', planPos: DEMO_PLAN_POS['living-balcony'] }));
    await core.store.put(paths.plants(UID), plant('demo-1', { spaceId: 'living-balcony' }));
    show(core);
    const img = await screen.findByTestId('plan-image');
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    const area = await screen.findByTestId('plan-space-living-balcony');
    const a = DEMO_PLAN_AREA['living-balcony']!;
    const style = area.parentElement!.getAttribute('style') ?? '';
    expect(style).toContain(`left: ${Math.round(a.x * 1_000_000) / 10_000}%`);
    expect(style).toContain(`width: ${Math.round(a.w * 1_000_000) / 10_000}%`);
    expect(area.getAttribute('href')).toBe('/space/living-balcony?demo=1');
    expect(screen.getByTestId('plan-legend-living-balcony').getAttribute('href')).toBe('/space/living-balcony?demo=1');
    expect(screen.getByTestId('plan-plant-demo-1')).toBeTruthy();
  });

  it('a demo space with an area of its own keeps it', () => {
    const own = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
    const l = layoutFrom([space('living-balcony', { planArea: own, planPos: { x: 0.6, y: 0.6 } })], [], DEMO_PLAN_AREA);
    expect(l.placed[0]!.area).toEqual(own);
  });
});

describe('the demo drawing: names and areas (R-23)', () => {
  const units = (b: { x: number; y: number; w: number; h: number }, size: { width: number; height: number }) => ({
    left: b.x * size.width,
    top: b.y * size.height,
    right: (b.x + b.w) * size.width,
    bottom: (b.y + b.h) * size.height,
  });
  const hits = (a: ReturnType<typeof units>, b: ReturnType<typeof units>) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

  it('names the middle balcony "Guest room balcony", as the demo space is called', () => {
    expect(DEMO_NAME_BOXES.map((b) => b.name)).toEqual(expect.arrayContaining(['Living balcony', 'Guest room balcony', 'Master balcony']));
    expect(DEMO_NAME_BOXES.map((b) => b.name)).not.toContain('Guest balcony');
    expect(demoPlanSvg()).toMatch(/>Guest room<\/tspan><tspan[^>]*>balcony<\/tspan>/);
    for (const b of DEMO_NAME_BOXES) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1);
      expect(b.y + b.h).toBeLessThanOrEqual(1);
    }
  });

  it('every demo area lies inside the drawing, and DEMO_PLAN_POS is each area\'s centre', () => {
    for (const [id, a] of Object.entries(DEMO_PLAN_AREA)) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(1);
      expect(a.y + a.h).toBeLessThanOrEqual(1);
      expect(DEMO_PLAN_POS[id]!.x).toBeCloseTo(a.x + a.w / 2, 9);
      expect(DEMO_PLAN_POS[id]!.y).toBeCloseTo(a.y + a.h / 2, 9);
    }
  });

  // Board widths: 360 and 390 px phones (16 px padding, 1 px border each side), and the 430 px column.
  for (const width of [326, 356, 396]) {
    it(`at ${width} px no area, tag or plant marker covers a drawn name, and the seed's plants fit inside their balconies`, () => {
      const size = { width, height: (width * DEMO_PLAN_SIZE.height) / DEMO_PLAN_SIZE.width };
      const names = DEMO_NAME_BOXES.map((b) => ({ name: b.name, box: units(b, size) }));
      const seed: Record<string, number> = { 'living-balcony': 3, 'guest-balcony': 2, 'master-balcony': 2, 'living-room': 1, 'kitchen-window': 1 };
      for (const [id, a] of Object.entries(DEMO_PLAN_AREA)) {
        const box = units(a, size);
        // The tag: 18 px high, at most 40 px wide with a "+N".
        const tag = { left: box.left, top: box.top, right: box.left + 40, bottom: box.top + 18 };
        for (const n of names) {
          expect(hits(box, n.box), `${id} area over "${n.name}"`).toBe(false);
          expect(hits(tag, n.box), `${id} tag over "${n.name}"`).toBe(false);
        }
        const fit = fitMarkers({ width: box.right - box.left, height: box.bottom - box.top }, seed[id]!);
        expect(fit.hidden).toBe(0);
        if (id.endsWith('balcony')) expect(fit.size).toBeGreaterThanOrEqual(28);
      }
    });
  }

  it('the demo screen lays an invisible box over each drawn name', async () => {
    const core = await makeServices({ demo: true });
    await core.store.put(paths.spaces(UID), space('guest-balcony', { name: 'Guest room balcony' }));
    show(core);
    await screen.findByTestId('plan-space-guest-balcony');
    const named = screen.getAllByTestId('plan-name-box');
    expect(named).toHaveLength(DEMO_NAME_BOXES.length);
    const guest = named.find((el) => el.getAttribute('data-name') === 'Guest room balcony')!;
    expect(guest.getAttribute('aria-hidden')).toBe('true');
    expect(guest.className).toBe('plan-namebox');
  });

  it("a person's own plan picture has no name boxes", async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    show(core);
    await screen.findByTestId('plan-space-s1');
    expect(screen.queryAllByTestId('plan-name-box')).toHaveLength(0);
  });
});
