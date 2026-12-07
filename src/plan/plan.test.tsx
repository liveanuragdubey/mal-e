import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed } from '../analytics/core/gate';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { Photos } from '../data/core/store';
import type { Ms, PlantEntry, Profile, Space } from '../domain/types';
import { ToastProvider } from '../ui';
import { placePlant, placeSpace, setPlanPhoto } from './actions';
import { DEMO_NAME_BOXES, DEMO_PLAN_POS, DEMO_PLAN_SIZE, demoPlanSvg } from './demoPlan';
import { layoutPlan, markerNudges, pinLetters, PLAN_EMPTY_TEXT, PlanScreen } from './PlanScreen';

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

function show(core: CoreServices, path = '/garden/plan') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/garden/plan" element={<PlanScreen />} />
            <Route path="/garden/plant/:id" element={<Where />} />
            <Route path="/space/:id" element={<Where />} />
            <Route path="/garden" element={<Where />} />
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
});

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

describe('placing spaces and plants (R-23)', () => {
  it('dragging a placed marker saves planPos on the Space', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.1, y: 0.1 } }));
    show(core, '/garden/plan?arrange=1');
    const pin = await screen.findByTestId('plan-space-s1');
    sizeBoard();
    fireEvent.pointerDown(pin, { clientX: 30, clientY: 120, button: 0, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 150, clientY: 200 });
    await waitFor(async () => expect((await core.store.get<Space>(`${paths.spaces(UID)}/s1`))?.planPos).toEqual({ x: 0.5, y: 0.5 }));
  });

  it('dragging a plant from the tray onto the plan saves planPos on the PlantEntry', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.plants(UID), plant('e1'));
    show(core, '/garden/plan?arrange=1');
    const item = await screen.findByTestId('tray-plant-e1');
    sizeBoard();
    fireEvent.pointerDown(item, { clientX: 50, clientY: 500, button: 0, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 300 });
    fireEvent.pointerUp(window, { clientX: 75, clientY: 150 });
    await waitFor(async () => expect((await core.store.get<PlantEntry>(`${paths.plants(UID)}/e1`))?.planPos).toEqual({ x: 0.25, y: 0.25 }));
    expect(await screen.findByTestId('plan-plant-e1')).toBeTruthy();
    expect(screen.queryByTestId('tray-plant-e1')).toBeNull();
  });

  it('a drop outside the plan saves nothing', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.plants(UID), plant('e1'));
    show(core, '/garden/plan?arrange=1');
    const item = await screen.findByTestId('tray-plant-e1');
    sizeBoard();
    fireEvent.pointerDown(item, { clientX: 50, clientY: 500, button: 0 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 450 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 450 });
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect((await core.store.get<PlantEntry>(`${paths.plants(UID)}/e1`))?.planPos).toBeUndefined();
  });

  it('tapping a tray item and then the plan places it, with Arrange off', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s2'));
    show(core);
    fireEvent.click(await screen.findByTestId('tray-space-s2'));
    expect(screen.getByTestId('tray-space-s2').getAttribute('aria-pressed')).toBe('true');
    const board = sizeBoard();
    fireEvent.click(board, { clientX: 300, clientY: 400 });
    await waitFor(async () => expect((await core.store.get<Space>(`${paths.spaces(UID)}/s2`))?.planPos).toEqual({ x: 1, y: 1 }));
  });

  it('placeSpace and placePlant write positions', async () => {
    const core = await makeServices();
    const s = { ...core, uid: UID };
    await core.store.put(paths.spaces(UID), space('s1'));
    await core.store.put(paths.plants(UID), plant('e1'));
    await placeSpace(s, 's1', { x: 0.2, y: 0.3 });
    await placePlant(s, 'e1', { x: 0.7, y: 0.4 });
    expect((await core.store.get<Space>(`${paths.spaces(UID)}/s1`))?.planPos).toEqual({ x: 0.2, y: 0.3 });
    expect((await core.store.get<PlantEntry>(`${paths.plants(UID)}/e1`))?.planPos).toEqual({ x: 0.7, y: 0.4 });
  });
});

describe('the tray and the links (R-23)', () => {
  it('spaces and plants with no position sit in the tray; plants in a placed space cluster round its pin', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    await core.store.put(paths.spaces(UID), space('s2'));
    await core.store.put(paths.plants(UID), plant('e1', { planPos: { x: 0.6, y: 0.6 } }));
    await core.store.put(paths.plants(UID), plant('e2', { spaceId: 's1' }));
    await core.store.put(paths.plants(UID), plant('e3', { spaceId: 's2' }));
    await core.store.put(paths.plants(UID), plant('e4'));
    await core.store.put(paths.plants(UID), plant('e5', { status: 'planned' }));
    await core.store.put(paths.plants(UID), plant('e6', { status: 'gone', planPos: { x: 0.5, y: 0.5 } }));
    show(core);

    const tray = await screen.findByTestId('plan-tray');
    await waitFor(() => expect(within(tray).queryByTestId('tray-plant-e4')).not.toBeNull());
    expect(within(tray).getByTestId('tray-space-s2')).toBeTruthy();
    expect(within(tray).getByTestId('tray-plant-e3')).toBeTruthy();
    expect(within(tray).queryByTestId('tray-space-s1')).toBeNull();
    expect(within(tray).queryByTestId('tray-plant-e1')).toBeNull();
    expect(within(tray).queryByTestId('tray-plant-e2')).toBeNull();
    expect(screen.queryByTestId('tray-plant-e5')).toBeNull();
    expect(screen.queryByTestId('plan-plant-e5')).toBeNull();
    expect(screen.queryByTestId('plan-plant-e6')).toBeNull();

    const board = screen.getByTestId('plan-board');
    expect(within(board).getByTestId('plan-plant-e1').getAttribute('style')).toContain('left: 60%');
    const clustered = within(board).getByTestId('plan-plant-e2').getAttribute('style') ?? '';
    expect(clustered).toContain('calc(30%');
  });

  it('tapping a placed plant marker opens /garden/plant/:id', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.plants(UID), plant('e1', { planPos: { x: 0.6, y: 0.6 } }));
    show(core);
    const mark = await screen.findByTestId('plan-plant-e1');
    expect(mark.getAttribute('href')).toBe('/garden/plant/e1');
    fireEvent.click(mark);
    expect((await screen.findByTestId('where')).textContent).toBe('/garden/plant/e1');
  });

  it('tapping a space pin opens /space/:id', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    show(core);
    const pin = await screen.findByTestId('plan-space-s1');
    expect(pin.getAttribute('href')).toBe('/space/s1');
    // The pin is a round target with letters; the full name is its label and sits in the row under the plan.
    expect(pin.getAttribute('aria-label')).toBe('Space s1');
    expect(pin.textContent).toBe('SS');
    expect(within(screen.getByTestId('plan-legend')).getByText('Space s1')).toBeTruthy();
    expect(within(screen.getByTestId('plan-board')).queryByText('Space s1')).toBeNull();
    fireEvent.click(pin);
    expect((await screen.findByTestId('where')).textContent).toBe('/space/s1');
  });

  it('with Arrange on, markers are buttons and a tap does not leave the plan; the switch is kept in the address', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    show(core);
    const sw = await screen.findByTestId('act-arrange-plan');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(screen.getByTestId('act-arrange-plan').getAttribute('aria-checked')).toBe('true');
    const pin = screen.getByTestId('plan-space-s1');
    expect(pin.tagName).toBe('BUTTON');
    fireEvent.click(pin);
    expect(screen.queryByTestId('where')).toBeNull();
    expect(screen.getByTestId('plan-board').className).toContain('plan-board--arrange');
  });

  it('pin letters come from the first two words', () => {
    expect(pinLetters('Living balcony')).toBe('LB');
    expect(pinLetters('Guest room balcony')).toBe('GR');
    expect(pinLetters('Living-dining')).toBe('LD');
    expect(pinLetters('kitchen')).toBe('Ki');
    expect(pinLetters('  ')).toBe('?');
  });

  it('markerNudges keeps the demo balconies and their plants apart on a 360 px plan, and moves nothing unmeasured', () => {
    const spaces = [space('living-balcony', { name: 'Living balcony' }), space('guest-balcony', { name: 'Guest room balcony' }), space('master-balcony', { name: 'Master balcony' })];
    const plants = [plant('m1', { spaceId: 'living-balcony' }), plant('m2', { spaceId: 'living-balcony' }), plant('m3', { spaceId: 'guest-balcony' }), plant('m4', { planPos: DEMO_PLAN_POS['living-balcony'] })];
    const l = layoutPlan(spaces, plants, (s) => DEMO_PLAN_POS[s.id]);
    const size = { width: 328, height: Math.round((328 * DEMO_PLAN_SIZE.height) / DEMO_PLAN_SIZE.width) };
    const n = markerNudges(l, size);
    const centres = [
      ...l.pins.map((p, i) => ({ x: p.pos.x * size.width + n.pins[i]!.dx, y: p.pos.y * size.height + n.pins[i]!.dy })),
      ...l.marks.map((m, i) => ({ x: m.pos.x * size.width + n.marks[i]!.dx, y: m.pos.y * size.height + n.marks[i]!.dy })),
    ];
    expect(centres).toHaveLength(7);
    for (let i = 0; i < centres.length; i++) {
      for (let j = i + 1; j < centres.length; j++) expect(Math.abs(centres[i]!.x - centres[j]!.x) >= 44 || Math.abs(centres[i]!.y - centres[j]!.y) >= 44).toBe(true);
      expect(centres[i]!.x).toBeGreaterThanOrEqual(22);
      expect(centres[i]!.y).toBeGreaterThanOrEqual(22);
    }
    // The three pins along the north edge stay put, at least 60 px apart.
    expect(n.pins).toEqual([{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }, { dx: 0, dy: 0 }]);
    const xs = l.pins.map((p) => p.pos.x * size.width).sort((a, b) => a - b);
    expect(xs[1]! - xs[0]!).toBeGreaterThanOrEqual(60);
    expect(xs[2]! - xs[1]!).toBeGreaterThanOrEqual(60);
    // Each balcony's plants sit under its pin.
    for (const m of l.marks.filter((k) => k.entry.spaceId)) expect(m.dy).toBeGreaterThan(0);
    expect(markerNudges(l, null).marks).toEqual(l.marks.map((m) => ({ dx: m.dx, dy: m.dy })));
  });

  it('layoutPlan sorts the same way without a screen', () => {
    const l = layoutPlan([space('a', { planPos: { x: 0.1, y: 0.1 } }), space('b')], [plant('p1', { spaceId: 'a' }), plant('p2', { spaceId: 'b' })]);
    expect(l.pins.map((p) => p.space.id)).toEqual(['a']);
    expect(l.traySpaces.map((s) => s.id)).toEqual(['b']);
    expect(l.marks.map((m) => m.entry.id)).toEqual(['p1']);
    expect(l.trayPlants.map((p) => p.id)).toEqual(['p2']);
  });
});

describe('the demo', () => {
  it('shows the drawn sample layout with the demo balconies pinned', async () => {
    const core = await makeServices({ demo: true });
    await core.store.put(paths.spaces(UID), space('living-balcony', { name: 'Living balcony' }));
    await core.store.put(paths.plants(UID), plant('demo-1', { spaceId: 'living-balcony' }));
    show(core);
    const img = await screen.findByTestId('plan-image');
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    const pin = await screen.findByTestId('plan-space-living-balcony');
    expect(pin.getAttribute('style')).toContain(`left: ${DEMO_PLAN_POS['living-balcony']!.x * 100}%`);
    expect(pin.getAttribute('href')).toBe('/space/living-balcony?demo=1');
    expect(screen.getByTestId('plan-plant-demo-1')).toBeTruthy();
  });
});

describe('the demo drawing: names and pins (R-23)', () => {
  const demoSpaces = [space('living-balcony', { name: 'Living balcony' }), space('guest-balcony', { name: 'Guest room balcony' }), space('master-balcony', { name: 'Master balcony' })];
  // The demo seed's plants at home: three on the living balcony, two on each of the others.
  const demoPlants = [
    ...['a', 'b', 'c'].map((k) => plant(`l${k}`, { spaceId: 'living-balcony' })),
    ...['a', 'b'].map((k) => plant(`g${k}`, { spaceId: 'guest-balcony' })),
    ...['a', 'b'].map((k) => plant(`m${k}`, { spaceId: 'master-balcony' })),
  ];

  it('names the middle balcony "Guest room balcony", as the demo space is called', () => {
    expect(DEMO_NAME_BOXES.map((b) => b.name)).toEqual(expect.arrayContaining(['Living balcony', 'Guest room balcony', 'Master balcony']));
    expect(DEMO_NAME_BOXES.map((b) => b.name)).not.toContain('Guest balcony');
    // Too long for one line in its room, so it is drawn on two.
    expect(demoPlanSvg()).toMatch(/>Guest room<\/tspan><tspan[^>]*>balcony<\/tspan>/);
    // Every name box sits inside the drawing.
    for (const b of DEMO_NAME_BOXES) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1);
      expect(b.y + b.h).toBeLessThanOrEqual(1);
    }
  });

  // The demo seed's own plant ids, in both orders a list can come in: the order decides which plant
  // of a crowded space the nudges push to a second row (integrator, wave 13).
  const seedPlants = [
    ...['demo-money-plant', 'demo-snake-plant', 'demo-areca-palm'].map((id) => plant(id, { spaceId: 'living-balcony' })),
    ...['demo-peace-lily', 'demo-boston-fern'].map((id) => plant(id, { spaceId: 'guest-balcony' })),
    ...['demo-syngonium', 'demo-hibiscus'].map((id) => plant(id, { spaceId: 'master-balcony' })),
  ];
  const fixtures = [
    ['test ids', demoPlants],
    ['seed ids', seedPlants],
    ['seed ids sorted', [...seedPlants].sort((a, b) => a.id.localeCompare(b.id))],
  ] as const;

  // Board widths: 360 and 390 px phones (16 px padding, 1 px border each side), and the 430 px column.
  for (const width of [326, 356, 396]) for (const [label, fixturePlants] of fixtures) {
    it(`at ${width} px (${label}) no pin or plant box touches a drawn name box, and the pins sit under their balcony names`, () => {
      const size = { width, height: (width * DEMO_PLAN_SIZE.height) / DEMO_PLAN_SIZE.width };
      const l = layoutPlan(demoSpaces, fixturePlants, (s) => DEMO_PLAN_POS[s.id]);
      const n = markerNudges(l, size);
      const boxes = [
        ...l.pins.map((p, i) => ({ kind: `pin ${p.space.id}`, x: p.pos.x * size.width + n.pins[i]!.dx, y: p.pos.y * size.height + n.pins[i]!.dy })),
        ...l.marks.map((m, i) => ({ kind: `plant ${m.entry.id}`, x: m.pos.x * size.width + n.marks[i]!.dx, y: m.pos.y * size.height + n.marks[i]!.dy })),
      ].map((c) => ({ kind: c.kind, left: c.x - 22, right: c.x + 22, top: c.y - 22, bottom: c.y + 22 }));
      const names = DEMO_NAME_BOXES.map((b) => ({ name: b.name, left: b.x * size.width, right: (b.x + b.w) * size.width, top: b.y * size.height, bottom: (b.y + b.h) * size.height }));
      for (const m of boxes) {
        for (const t of names) {
          const overlap = m.left < t.right && t.left < m.right && m.top < t.bottom && t.top < m.bottom;
          expect(overlap, `${m.kind} over "${t.name}"`).toBe(false);
        }
      }
      for (const [id, name] of [['living-balcony', 'Living balcony'], ['guest-balcony', 'Guest room balcony'], ['master-balcony', 'Master balcony']] as const) {
        const pin = boxes.find((b) => b.kind === `pin ${id}`)!;
        const label = names.find((t) => t.name === name)!;
        expect(pin.top - label.bottom).toBeGreaterThanOrEqual(4);
        expect((pin.left + pin.right) / 2).toBeGreaterThan(label.left);
        expect((pin.left + pin.right) / 2).toBeLessThan(label.right);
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

  it('a person\'s own plan picture has no name boxes', async () => {
    const core = await makeServices({ planPhotoId: 'p0' });
    await core.store.put(paths.spaces(UID), space('s1', { planPos: { x: 0.3, y: 0.3 } }));
    show(core);
    await screen.findByTestId('plan-space-s1');
    expect(screen.queryAllByTestId('plan-name-box')).toHaveLength(0);
  });
});
