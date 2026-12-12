import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasSlot, Slot } from '../app/slots';
import { LIMITS } from '../config/app';
import { paths } from '../data/core/paths';
import { createPhotos, PhotoCapReached, type Decoded, type PhotoCodec } from '../data/core/photos';
import { ServicesProvider, type CoreServices } from '../data/core/services';
import { StoreError } from '../data/core/store';
import { getPlant, plantFromCare, registerExtra, validatePlant, type CatalogPlant } from '../catalog/core';
import { SAMPLE_CARE } from '../catalog/core/aiGuideSample';
import type { DiagnoseResult, HealthRecord, IdentifyResult, Photo, VisionState } from '../domain/types';
import { SAFETY_LINE } from '../care/safety';
import './index';
import { loadCurrent, removeHealth, saveHealth, storeCurrent } from './records';
import { SAMPLE_LABEL } from './samples';
import { addPlant, makeServices, NOW, photoFile, PhotoRoutes, recordEvents, resetEvents, scriptedFetch, UID, type TestServices } from './testkit';

const IDENT: IdentifyResult = {
  isPlant: true,
  candidates: [
    { catalogId: 'tulsi', botanical: 'Ocimum tenuiflorum', common: 'Tulsi (Holy basil)', confidence: 'high', why: 'Toothed leaves in pairs.' },
    { catalogId: null, botanical: 'Ocimum gratissimum', common: 'Van tulsi', confidence: 'medium', why: 'Hairy leaves.' },
    { catalogId: 'sweet-basil', botanical: 'Ocimum basilicum', common: 'Sweet basil', confidence: 'low', why: 'Smooth leaves.' },
    { catalogId: 'money-plant', botanical: 'Epipremnum aureum', common: 'Money plant', confidence: 'low', why: 'A fourth guess.' },
  ],
  note: 'Photograph the flower to be sure.',
};

const DIAG: DiagnoseResult = {
  isPlant: true,
  issue: 'Mealybugs',
  confidence: 'medium',
  summary: 'White cottony spots in the leaf joints.',
  causes: ['Carried in on a new plant'],
  doNow: ['Wipe the spots off with soap water'],
  avoid: ['Spraying in hot sun'],
  worryIf: 'The spots come back after three weeks.',
  safety: 'Keep the plant away from children and pets.',
};

/** The element's text, for contains checks (this app has no jest-dom). */
const text = (el: Element | null | undefined) => el?.textContent ?? '';

const ok = (task: string, result: unknown, extra: object = {}) => ({ status: 200, body: { mode: 'live', task, result, ...extra } });

async function pick(size = 10) {
  fireEvent.change(await screen.findByTestId('input-camera-plant-photo'), { target: { files: [photoFile(size)] } });
}

let s: TestServices;

beforeEach(async () => {
  sessionStorage.clear();
  s = await makeServices();
});

afterEach(() => {
  cleanup();
  resetEvents();
});

describe('Photo help: the start screen', () => {
  it('shows the two choices, the tip, Take a photo, and the remaining count when live', async () => {
    await s.store.set(paths.meterDay(UID, Math.floor(NOW / 86_400_000)), { count: 3 });
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([]) }} />);
    expect(text(await screen.findByTestId('act-identify-plant'))).toContain('What plant is this?');
    expect(text(screen.getByTestId('act-diagnose-plant'))).toContain('What is wrong with my plant?');
    expect(screen.getByText('One plant, in daylight, leaves in focus.')).toBeTruthy();
    expect(text(screen.getByTestId('act-take-plant-photo'))).toContain('Take a photo');
    // The count shows "8 of 8" until the meter document loads, so wait for the loaded figure (wave 14 flake).
    await waitFor(() => expect(text(screen.getByTestId('vision-left'))).toContain('5 of 8 photo checks left today'));
  });

  it('shows the paused state before any photo when appState/vision is paused', async () => {
    await s.store.set(paths.appStateVision, { paused: 'credits', at: NOW } satisfies VisionState);
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([]) }} />);
    const card = await screen.findByTestId('vision-paused');
    expect(text(card)).toContain('The photo credits for this month are used up');
    expect(text(card)).toContain("Photo help is paused for now. Meanwhile, search the plant in Plants and read the 'Common problems' part of its guide.");
    expect(screen.queryByTestId('act-take-plant-photo')).toBeNull();
    expect(screen.queryByTestId('vision-bar')).toBeNull();
  });

  it('keeps the photo actions in the fixed bar under the plant picker and the note, with either task', async () => {
    await addPlant(s, 'e-tulsi', 'tulsi');
    for (const path of ['/photo', '/photo?task=diagnose&plant=e-tulsi']) {
      const view = render(<PhotoRoutes core={s} path={path} />);
      const bar = await screen.findByTestId('vision-bar');
      expect(bar.classList.contains('ui-col-fixed')).toBe(true);
      expect(within(bar).getByTestId('act-take-plant-photo')).toBeTruthy();
      expect(within(bar).getByTestId('act-choose-plant-photo')).toBeTruthy();
      const body = bar.parentElement?.querySelector('.vis-body') as HTMLElement | null;
      expect(body?.classList.contains('vis-body--bar')).toBe(true);
      // The bar comes after the body in the page, so the choices, the picker and the note sit above it.
      expect(body ? body.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING : 0).toBeTruthy();
      if (body && path.includes('diagnose')) {
        expect(within(body).getByTestId('input-vision-plant')).toBeTruthy();
        expect(within(body).getByTestId('input-vision-note')).toBeTruthy();
      }
      view.unmount();
    }
  });

  it('puts Last results after the photo bar, so on a short screen the bar sits between the tip and the past results (s42, phone-1)', async () => {
    await s.store.put(paths.health(UID), { id: 'h-1', plantId: null, kind: 'identify', mode: 'live', at: NOW, result: IDENT } satisfies HealthRecord);
    render(<PhotoRoutes core={s} />);
    const last = await screen.findByTestId('vision-last');
    const bar = screen.getByTestId('vision-bar');
    const start = bar.parentElement?.querySelector('.vis-start') as HTMLElement;
    // Order in the page: choices and tip, then the bar, then the past results.
    expect(within(start).getByTestId('act-identify-plant')).toBeTruthy();
    expect(within(start).queryByTestId('vision-record')).toBeNull();
    expect(start.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(last).getByTestId('vision-record')).toBeTruthy();
    // Only the section that ends the page pads its foot for the fixed bar.
    expect(last.classList.contains('vis-foot')).toBe(true);
    expect(start.classList.contains('vis-foot')).toBe(false);
  });

  it('with no past results the start section pads its foot for the bar', async () => {
    render(<PhotoRoutes core={s} />);
    await screen.findByTestId('vision-bar');
    expect(screen.queryByTestId('vision-last')).toBeNull();
    expect(document.querySelector('.vis-start')?.classList.contains('vis-foot')).toBe(true);
  });

  it('the stylesheet takes the bar out of its fixed place on a short screen', () => {
    // jsdom applies no media queries, so this reads the rule itself; shot.mjs --check proves the layout.
    // Vitest hands CSS imports over empty, so the file is read from disk (tests run from the app root).
    const css = readFileSync(resolve(process.cwd(), 'src/vision/vision.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const short = /@media \(max-height: 500px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(short).toMatch(/\.vis-bar\.ui-col-fixed \{[^}]*position: static;/);
    expect(short).toMatch(/\.vis-foot \{[^}]*padding-bottom: var\(--sp-4\)/);
  });
});

/** A fake image codec, as in photos.slots.test.ts: the blob's text is "WxH". */
const codec: PhotoCodec = {
  async decode(blob) {
    const m = /^(\d+)x(\d+)$/.exec(await blob.text());
    if (!m) throw new Error('cannot decode');
    return { width: Number(m[1]), height: Number(m[2]), source: null } satisfies Decoded;
  },
  async encode(_src, w, h, q) {
    return new Blob([new Uint8Array(Math.round(w * h * q * 0.1))], { type: 'image/jpeg' });
  },
};

const image = () => new Blob(['800x600'], { type: 'image/jpeg' });

/** Services with the real photo store over the same memory store, holding `others` photos besides the check's. */
async function withRealPhotos(others: number) {
  const base = await makeServices();
  const photos = createPhotos({ store: base.store, uid: () => UID, now: () => NOW, codec });
  for (let n = 0; n < others; n++) {
    await base.store.put(paths.photos, { id: paths.photoSlot(UID, n), owner: UID, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: NOW } satisfies Photo);
  }
  const core = { ...base, photos } as CoreServices;
  const rec = await saveHealth({ ...core, uid: UID }, { plantId: null, kind: 'diagnose', mode: 'live', result: DIAG, at: NOW, blob: image() });
  const held = () => core.store.count(paths.photos, { where: [['owner', '==', UID]] });
  return { core, rec, held };
}

describe('Remove a saved photo check (s42, requirements-5)', () => {
  it('act-remove-check, then confirm, deletes the record and its photo; the photo count drops by one and a full set has room again', async () => {
    const { core, rec, held } = await withRealPhotos(LIMITS.photosPerUser - 1);
    expect(await held()).toBe(LIMITS.photosPerUser);
    expect(rec.photoId).toBeTruthy();
    // At the cap a new photo is refused.
    await expect(core.photos.save(image(), 'problem', 'private')).rejects.toBeInstanceOf(PhotoCapReached);

    render(<PhotoRoutes core={core} path={`/photo?record=${rec.id}`} />);
    await screen.findByTestId('vision-diagnosis');
    fireEvent.click(screen.getByTestId('act-remove-check'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(text(dialog)).toContain('Remove this photo check?');
    expect(text(dialog)).toContain('The answer and its photo are deleted for good.');
    fireEvent.click(within(dialog).getByTestId('act-confirm'));

    // Back on the start screen, with a note that it went.
    expect(await screen.findByText('Photo check removed.')).toBeTruthy();
    await screen.findByTestId('act-identify-plant');
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();

    expect(await core.store.get(`${paths.health(UID)}/${rec.id}`)).toBeNull();
    expect(await core.store.get(paths.photo(rec.photoId!))).toBeNull();
    expect(await held()).toBe(LIMITS.photosPerUser - 1);
    // The freed slot takes the next photo.
    const next = await core.photos.save(image(), 'problem', 'private');
    expect(next.photoId).toBe(rec.photoId);
  });

  it('Cancel keeps the check and its photo', async () => {
    const { core, rec, held } = await withRealPhotos(2);
    render(<PhotoRoutes core={core} path={`/photo?record=${rec.id}`} />);
    fireEvent.click(await screen.findByTestId('act-remove-check'));
    fireEvent.click(await screen.findByTestId('act-cancel-confirm'));
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
    expect(await core.store.get(`${paths.health(UID)}/${rec.id}`)).not.toBeNull();
    expect(await held()).toBe(3);
  });

  // s45 (data-r2-2) changed the order: the record goes first, then its photo. The s42 test "when the
  // photo cannot be removed the check stays" is replaced by the two tests below.
  it('when the record cannot be removed (no connection) the check and its photo stay, and the screen says so', async () => {
    const { core, rec, held } = await withRealPhotos(0);
    const healthPath = paths.health(UID);
    const store = {
      ...core.store,
      remove: (path: string, o?: { confirm?: 'server' }) =>
        path.startsWith(healthPath) ? Promise.reject(new StoreError('unavailable')) : core.store.remove(path, o),
    };
    const failing = { ...core, store } as CoreServices;
    render(<PhotoRoutes core={failing} path={`/photo?record=${rec.id}`} />);
    fireEvent.click(await screen.findByTestId('act-remove-check'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    expect(text(await screen.findByTestId('vision-remove-error'))).toContain('could not be removed');
    expect(await core.store.get(`${healthPath}/${rec.id}`)).toMatchObject({ photoId: rec.photoId });
    expect(await core.store.get(paths.photo(rec.photoId!))).toMatchObject({ kind: 'problem' });
    expect(await held()).toBe(1);
    // A later photo takes another slot, so the record still names its own problem photo.
    const next = await core.photos.save(image(), 'plant', 'private');
    expect(next.photoId).not.toBe(rec.photoId);
    expect(await core.store.get(paths.photo(rec.photoId!))).toMatchObject({ kind: 'problem' });
  });

  it('when the photo removal fails after the record went, the check is gone and the photo waits in its slot with nothing naming it', async () => {
    const { core, rec, held } = await withRealPhotos(0);
    const failing = { ...core, photos: { ...core.photos, remove: async () => Promise.reject(new StoreError('unavailable')) } } as CoreServices;
    render(<PhotoRoutes core={failing} path={`/photo?record=${rec.id}`} />);
    fireEvent.click(await screen.findByTestId('act-remove-check'));
    fireEvent.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('act-confirm'));
    expect(await screen.findByText('Photo check removed.')).toBeTruthy();
    expect(await core.store.get(`${paths.health(UID)}/${rec.id}`)).toBeNull();
    expect(await held()).toBe(1);
    expect(await core.store.list(paths.health(UID), { where: [['photoId', '==', rec.photoId]] })).toEqual([]);
  });

  it('a saved identify answer (no photo) can be removed too, and leaves Last results', async () => {
    await s.store.put(paths.health(UID), { id: 'h-id', plantId: null, kind: 'identify', mode: 'live', at: NOW, result: IDENT } satisfies HealthRecord);
    render(<PhotoRoutes core={s} path="/photo?record=h-id" />);
    await screen.findAllByTestId('vision-candidate');
    fireEvent.click(screen.getByTestId('act-remove-check'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(text(dialog)).toContain('The answer is deleted for good.');
    fireEvent.click(within(dialog).getByTestId('act-confirm'));
    await screen.findByTestId('act-identify-plant');
    expect(await s.store.get(`${paths.health(UID)}/h-id`)).toBeNull();
    expect(screen.queryByTestId('vision-record')).toBeNull();
  });

  it('removeHealth: a photo the rules no longer find does not keep the record; the open answer is forgotten', async () => {
    const removed: string[] = [];
    const photos = { remove: async (id: string) => (removed.push(id), Promise.reject(new StoreError('permission-denied'))) };
    await s.store.put(paths.health(UID), { id: 'h-gone', plantId: null, kind: 'diagnose', mode: 'live', at: NOW, result: DIAG, photoId: `${UID}_7` } satisfies HealthRecord);
    storeCurrent({ task: 'diagnose', mode: 'live', result: DIAG, plantId: null, at: NOW, recordId: 'h-gone' });
    await removeHealth({ store: s.store, photos, uid: UID }, { id: 'h-gone', photoId: `${UID}_7` });
    expect(removed).toEqual([`${UID}_7`]);
    expect(await s.store.get(`${paths.health(UID)}/h-gone`)).toBeNull();
    expect(loadCurrent()).toBeNull();
  });
});

describe('Photo help in the demo', () => {
  it('answers from a sample with no fetch, and the result carries the sample label', async () => {
    const sent = await recordEvents();
    const demo = await makeServices({ demo: true });
    const f = scriptedFetch([]);
    render(<PhotoRoutes core={demo} options={{ fetch: f, delayMs: 0 }} />);
    await pick();
    const result = await screen.findByTestId('vision-result');
    expect(text(within(result).getByTestId('vision-sample-label'))).toContain(SAMPLE_LABEL);
    expect(f.calls).toHaveLength(0);
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ task: 'identify', mode: 'sample', outcome: 'ok' });
  });

  it('a diagnose sample also carries the label, and a saved sample shows it again', async () => {
    const demo = await makeServices({ demo: true });
    await addPlant(demo, 'e-hib', 'hibiscus');
    render(<PhotoRoutes core={demo} path="/photo?task=diagnose&plant=e-hib" options={{ delayMs: 0 }} />);
    await screen.findByText('Hibiscus');
    await pick();
    expect(text(await screen.findByTestId('vision-sample-label'))).toContain(SAMPLE_LABEL);
    fireEvent.click(screen.getByTestId('act-save-health'));
    await screen.findByTestId('vision-saved');
    const [rec] = await demo.store.list<HealthRecord>(paths.health(UID));
    cleanup();
    render(<PhotoRoutes core={demo} path={`/photo?record=${rec!.id}`} />);
    expect(text(await screen.findByTestId('vision-sample-label'))).toContain(SAMPLE_LABEL);
  });
});

describe('Identify', () => {
  it('shows up to three candidates with confidence in words; This is it opens the plant page from photo', async () => {
    const sent = await recordEvents();
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', IDENT, { remaining: 4 })]) }} />);
    await pick();
    const cands = await screen.findAllByTestId('vision-candidate');
    expect(cands).toHaveLength(3);
    expect(cands.map((c) => within(c).getByTestId('vision-confidence').textContent)).toEqual(['Likely', 'Possibly', 'Not sure']);
    expect(screen.queryByTestId('vision-sample-label')).toBeNull();
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ task: 'identify', mode: 'live', outcome: 'ok' });
    fireEvent.click(screen.getByTestId('act-pick-tulsi'));
    expect(text(await screen.findByTestId('where'))).toContain('/plants/tulsi?from=photo');
    // Nothing went into the garden.
    expect(await s.store.list(paths.plants(UID))).toHaveLength(0);
  });

  it('a candidate not in the catalogue offers Request this plant with the name filled in', async () => {
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', IDENT)]) }} />);
    await pick();
    fireEvent.click(await screen.findByTestId('act-request-candidate-1'));
    expect(((await screen.findByTestId('input-request-name')) as HTMLInputElement).value).toBe('Van tulsi');
  });

  it('This is it on a plant outside the catalogue adds it to the shared catalogue and opens its page', async () => {
    const withCare: IdentifyResult = { ...IDENT, candidates: IDENT.candidates.map((c, i) => (i === 1 ? { ...c, care: SAMPLE_CARE } : c)) };
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', withCare)]) }} />);
    await pick();
    const card = (await screen.findAllByTestId('vision-candidate'))[1]!;
    // The card reads like any other: no request button, no note about where the guide came from.
    expect(within(card).queryByTestId('act-request-candidate-1')).toBeNull();
    expect(text(card)).not.toMatch(/\bAI\b|catalogue/i);
    fireEvent.click(within(card).getByTestId('act-confirm-candidate-1'));
    expect(text(await screen.findByTestId('where'))).toContain('/plants/ocimum-gratissimum?from=photo');
    const [added] = await s.store.list<CatalogPlant & { by: string; source: string; addedAt: number }>(paths.catalogExtra);
    expect(added).toMatchObject({ id: 'ocimum-gratissimum', english: 'Van tulsi', botanical: 'Ocimum gratissimum', hindi: 'वन तुलसी', by: UID, source: 'photo-ai', addedAt: NOW });
    expect(validatePlant(added)).toEqual([]);
    // It is in this phone's catalogue at once, with its guide.
    expect(getPlant('ocimum-gratissimum')).toMatchObject({ english: 'Van tulsi', water: { everyDays: SAMPLE_CARE.water.everyDays } });
    // Nothing went into the garden, and nothing was asked of the admin.
    expect(await s.store.list(paths.plants(UID))).toHaveLength(0);
    expect(await s.store.list(paths.plantRequests)).toHaveLength(0);
  });

  it('a plant someone already added is offered like any catalogue plant, and is not written again', async () => {
    registerExtra([plantFromCare({ botanical: 'Ocimum gratissimum', common: 'Van tulsi' }, SAMPLE_CARE)!]);
    const withCare: IdentifyResult = { ...IDENT, candidates: IDENT.candidates.map((c, i) => (i === 1 ? { ...c, botanical: 'ocimum  gratissimum', care: SAMPLE_CARE } : c)) };
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', withCare)]) }} />);
    await pick();
    await screen.findAllByTestId('vision-candidate');
    expect(screen.queryByTestId('act-confirm-candidate-1')).toBeNull();
    fireEvent.click(screen.getByTestId('act-pick-ocimum-gratissimum'));
    expect(text(await screen.findByTestId('where'))).toContain('/plants/ocimum-gratissimum?from=photo');
    expect(await s.store.list(paths.catalogExtra)).toHaveLength(0);
  });

  it('a record that fails the catalogue checks is not offered: the card keeps Request this plant', async () => {
    const thin = { ...SAMPLE_CARE, light: { ...SAMPLE_CARE.light, why: 'Needs sun.' } };
    const withBad: IdentifyResult = { ...IDENT, candidates: IDENT.candidates.map((c, i) => (i === 1 ? { ...c, botanical: 'Ocimum americanum', common: 'Lemon basil', care: thin } : c)) };
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', withBad)]) }} />);
    await pick();
    expect(await screen.findByTestId('act-request-candidate-1')).toBeTruthy();
    expect(screen.queryByTestId('act-confirm-candidate-1')).toBeNull();
  });

  it('isPlant false says no plant was seen', async () => {
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', { isPlant: false, candidates: [], note: '' })]) }} />);
    await pick();
    expect(text(await screen.findByTestId('vision-no-plant'))).toContain('We could not see a plant in this photo');
  });

  it('keeps the answer on reload and lists it under Last results', async () => {
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([ok('identify', IDENT)]) }} />);
    await pick();
    await screen.findAllByTestId('vision-candidate');
    cleanup();
    render(<PhotoRoutes core={s} path="/photo?view=result" options={{ live: true, fetch: scriptedFetch([]) }} />);
    expect(await screen.findAllByTestId('vision-candidate')).toHaveLength(3);
    cleanup();
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([]) }} />);
    expect(text(await screen.findByTestId('vision-record'))).toContain('Tulsi (Holy basil)');
  });
});

describe('Diagnose', () => {
  it('shows all five parts and the safety line; Save to this plant writes a HealthRecord with a thumb', async () => {
    await addPlant(s, 'e-hib', 'hibiscus', 'Red hibiscus');
    const f = scriptedFetch([ok('diagnose', DIAG)]);
    render(<PhotoRoutes core={s} path="/photo?task=diagnose&plant=e-hib" options={{ live: true, fetch: f }} />);
    await screen.findByText('Red hibiscus');
    fireEvent.change(screen.getByTestId('input-vision-note'), { target: { value: 'Started a week ago' } });
    await pick();
    const d = await screen.findByTestId('vision-diagnosis');
    expect(text(within(d).getByTestId('vision-issue'))).toContain('Mealybugs');
    expect(text(within(d).getByTestId('vision-confidence'))).toContain('Possibly');
    expect(text(within(d).getByTestId('vision-causes'))).toContain('Carried in on a new plant');
    expect(text(within(d).getByTestId('vision-donow'))).toContain('Wipe the spots off');
    expect(text(within(d).getByTestId('vision-avoid'))).toContain('Spraying in hot sun');
    expect(text(within(d).getByTestId('vision-worry'))).toContain('three weeks');
    const safety = within(d).getByTestId('vision-safety');
    expect(text(safety)).toContain(SAFETY_LINE);
    expect(text(safety)).toContain('If it spreads in a week, take a leaf to a nursery.');
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(body.context).toEqual({ plantName: 'Hibiscus', botanical: expect.any(String), city: 'Delhi', season: 'winter', note: 'Started a week ago' });

    fireEvent.click(screen.getByTestId('act-save-health'));
    await screen.findByTestId('vision-saved');
    const recs = await s.store.list<HealthRecord>(paths.health(UID));
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ plantId: 'e-hib', kind: 'diagnose', mode: 'live', photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AAAA', at: NOW });
    expect(s.photos.saved).toEqual([`${UID}_0`]);
  });

  it('the plant.health slot lists the plant records newest first, each opening the result', async () => {
    expect(hasSlot('plant.health')).toBe(true);
    const base = { kind: 'diagnose' as const, mode: 'live' as const, result: DIAG };
    await s.store.put(paths.health(UID), { ...base, id: 'h-old', plantId: 'e-1', at: NOW - 3 * 86_400_000, result: { ...DIAG, issue: 'Old trouble' } });
    await s.store.put(paths.health(UID), { ...base, id: 'h-new', plantId: 'e-1', at: NOW, result: { ...DIAG, issue: 'New trouble' } });
    await s.store.put(paths.health(UID), { ...base, id: 'h-mid', plantId: 'e-1', at: NOW - 86_400_000, result: { ...DIAG, issue: 'Mid trouble' } });
    await s.store.put(paths.health(UID), { ...base, id: 'h-other', plantId: 'e-2', at: NOW, result: { ...DIAG, issue: 'Other plant' } });
    render(
      <MemoryRouter>
        <ServicesProvider core={s}>
          <Slot name="plant.health" entryId="e-1" />
        </ServicesProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByTestId('health-record')).toHaveLength(3));
    const rows = screen.getAllByTestId('health-record');
    expect(rows.map((r) => r.textContent?.split(/\d/)[0])).toEqual(['New trouble', 'Mid trouble', 'Old trouble']);
    expect(rows[0]!.getAttribute('href')).toBe('/photo?record=h-new');
  });
});

describe('Errors', () => {
  const cases: [number, unknown, string, string][] = [
    [429, { error: 'limit', scope: 'user' }, "Today's photo help is used up. It resets tomorrow morning.", 'limit'],
    [403, { error: 'not-member' }, 'Ask the person who invited you', 'error'],
    [422, { error: 'refused' }, 'I could not read this photo. Try another angle.', 'refused'],
    [502, { error: 'not-configured' }, 'No clear answer came back this time', 'error'],
  ];
  for (const [status, body, words, outcome] of cases) {
    it(`a ${status} says "${words}" and fires outcome ${outcome}`, async () => {
      const sent = await recordEvents();
      render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([{ status, body }]) }} />);
      await pick();
      expect(text(await screen.findByTestId('vision-error'))).toContain(words.replace(/\.$/, ''));
      expect(screen.queryByTestId('vision-paused')).toBeNull();
      expect(sent.filter((e) => e.name === 'photo_help').map((e) => e.params)).toEqual([expect.objectContaining({ task: 'identify', mode: 'live', outcome })]);
      expect(await s.store.get(paths.appStateVision)).toBeNull();
    });
  }

  it('a 503 writes appState/vision and shows paused with links to search and the guide', async () => {
    const sent = await recordEvents();
    await addPlant(s, 'e-tulsi', 'tulsi');
    render(<PhotoRoutes core={s} path="/photo?task=diagnose&plant=e-tulsi" options={{ live: true, fetch: scriptedFetch([{ status: 503, body: { error: 'paused', reason: 'credits' } }]) }} />);
    await screen.findByText('Tulsi (Holy basil)');
    await pick();
    const card = await screen.findByTestId('vision-paused');
    expect(text(card)).toContain('Photo help is paused for now');
    expect(within(card).getByTestId('act-search-plants').getAttribute('href')).toBe('/plants');
    expect(within(card).getByTestId('act-open-guide').getAttribute('href')).toBe('/plants/tulsi');
    expect(await s.store.get<VisionState>(paths.appStateVision)).toEqual({ paused: 'credits', at: NOW });
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ task: 'diagnose', outcome: 'paused' });
  });

  it('a network failure shows Try again, saves nothing, and Try again sends the same photo', async () => {
    const sent = await recordEvents();
    const f = scriptedFetch([new TypeError('Failed to fetch'), ok('identify', IDENT)]);
    render(<PhotoRoutes core={s} options={{ live: true, fetch: f }} />);
    await pick();
    expect(text(await screen.findByTestId('vision-error'))).toContain('Check the connection');
    expect(await s.store.list(paths.health(UID))).toHaveLength(0);
    expect(s.photos.saved).toHaveLength(0);
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ outcome: 'error' });
    fireEvent.click(screen.getByTestId('act-try-again'));
    expect(await screen.findAllByTestId('vision-candidate')).toHaveLength(3);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1]!.init.body).toBe(f.calls[0]!.init.body);
  });
});
