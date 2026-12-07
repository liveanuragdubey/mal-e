import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasSlot, Slot } from '../app/slots';
import { paths } from '../data/core/paths';
import { ServicesProvider } from '../data/core/services';
import type { DiagnoseResult, HealthRecord, IdentifyResult, VisionState } from '../domain/types';
import { SAFETY_LINE } from '../care/safety';
import './index';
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
    expect(text(await screen.findByTestId('vision-left'))).toContain('5 of 8 photo checks left today');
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
