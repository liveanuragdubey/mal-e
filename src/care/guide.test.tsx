import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Slot } from '../app/slots';
import { AI_GUIDE_NOTE, registerExtra } from '../catalog/core';
import { SAMPLE_CARE } from '../catalog/core/aiGuideSample';
import { paths } from '../data/core/paths';
import type { PlantEntry, Report } from '../domain/types';
import './index';
import { carePlantFor, expectation, isGeneral } from './engine';
import { at, fixtureEntry, fixturePlant } from './fixtures';
import { SAFETY_LINE } from './safety';
import { makeServices, recordEvents, resetEvents, UID, Wrap, type Sent } from './testkit';

const TITLES = ['Sunlight', 'Soil mix', 'Air and drainage', 'Watering', 'Feeding', 'Pruning', 'Repotting', 'New plants and grafting', 'Support and tying'];
const BADGES = ['Toxic', 'Keep out of reach', 'No known toxicity'];

const fern = fixturePlant({ id: 'fixture-guide-fern', toxicity: { pets: 'caution', children: 'no-known', text: 'The sap can upset a cat\'s stomach.', checked: false } });
const sprayed = fixturePlant({
  id: 'fixture-guide-rose',
  english: 'Test rose',
  pests: { text: 'For black spot that keeps coming back, spray a copper fungicide on the leaves.', chemical: true },
  toxicity: { pets: 'toxic', children: 'caution', text: 'Thorns and leaves upset stomachs.', checked: false },
});

beforeAll(() => registerExtra([fern, sprayed]));

let sent: Sent[];
beforeEach(async () => {
  sent = await recordEvents();
});
afterEach(() => {
  cleanup();
  resetEvents();
});

describe('an AI-written guide kept in the plant entry (12 Dec 2026)', () => {
  const own = (over: Partial<PlantEntry> = {}): PlantEntry => ({
    ...fixtureEntry({ id: 'own1', catalogId: null }),
    customName: 'Van tulsi (Clove basil)',
    customGroup: 'edible',
    guide: { from: 'photo-ai', at: at(2026, 12, 12), botanical: 'Ocimum gratissimum', care: SAMPLE_CARE },
    ...over,
  });

  it('shows the nine topics under a note that nobody checked it, with no Report button', async () => {
    const core = await makeServices(at(2026, 5, 15));
    await core.store.put(paths.plants(UID), own());
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={null} entryId="own1" />
      </Wrap>,
    );
    const guide = await screen.findByTestId('guide');
    expect(within(guide).getByTestId('guide-ai-note').textContent).toContain(AI_GUIDE_NOTE);
    expect(within(guide).getAllByTestId('guide-why')).toHaveLength(9);
    expect(within(guide).getByTestId('guide-water-gap').textContent).toContain('about every day for this plant');
    expect(within(guide).getByTestId('guide-tox-badge').textContent).toBe('Keep out of reach');
    expect(within(guide).queryByTestId('act-report-guide')).toBeNull();
  });

  it('shows nothing for a custom plant with no guide, or with a guide that fails the checks', async () => {
    const core = await makeServices(at(2026, 5, 15));
    await core.store.put(paths.plants(UID), own({ guide: undefined }));
    await core.store.put(paths.plants(UID), own({ id: 'own2', guide: { from: 'photo-ai', at: 1, botanical: 'X', care: { ...SAMPLE_CARE, water: { ...SAMPLE_CARE.water, text: '' } } } }));
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={null} entryId="own1" />
        <Slot name="guide" catalogId={null} entryId="own2" />
      </Wrap>,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('guide')).toBeNull();
    expect(screen.queryByTestId('guide-missing')).toBeNull();
  });

  it('the care engine schedules from the guide: its watering days, and the plant is not on general care', () => {
    const p = carePlantFor(own());
    expect(isGeneral(p)).toBe(false);
    expect(p.id).toBe('own-own1');
    expect(p.water.everyDays).toEqual(SAMPLE_CARE.water.everyDays);
    expect(isGeneral(carePlantFor(own({ guide: undefined })))).toBe(true);
    // A catalogue plant on the entry wins over a guide left behind.
    expect(carePlantFor(own({ catalogId: fern.id })).id).toBe(fern.id);
  });
});

describe('the guide slot (R-12, R-16, R-17)', () => {
  it('renders all nine topics in order, each with a why', async () => {
    const core = await makeServices(at(2026, 5, 15));
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={fern.id} />
      </Wrap>,
    );
    const guide = await screen.findByTestId('guide');
    const heads = within(guide).getAllByRole('button', { expanded: false }).map((b) => b.textContent!.replace('›', '').trim());
    expect(heads.slice(0, 9)).toEqual(TITLES);
    const whys = within(guide).getAllByTestId('guide-why');
    expect(whys).toHaveLength(9);
    for (const w of whys) expect(w.textContent!.replace('Why:', '').trim().split(/\s+/).length).toBeGreaterThanOrEqual(8);
    expect(within(guide).getByText(fern.light.why)).toBeTruthy();
    expect(within(guide).getByText('Pests')).toBeTruthy();
  });

  it('shows exactly one toxicity badge from the three labels, and never "safe"', async () => {
    for (const [plant, label] of [[fern, 'Keep out of reach'], [sprayed, 'Toxic']] as const) {
      const core = await makeServices(at(2026, 5, 15));
      const { unmount } = render(
        <Wrap core={core}>
          <Slot name="guide" catalogId={plant.id} />
        </Wrap>,
      );
      const badge = await screen.findByTestId('guide-tox-badge');
      expect(BADGES).toContain(badge.textContent);
      expect(badge.textContent).toBe(label);
      expect(screen.getAllByTestId('guide-tox-badge')).toHaveLength(1);
      expect(screen.getByTestId('guide').textContent).not.toMatch(/\bsafe\b/i);
      unmount();
    }
  });

  it('a pests text with chemical: true is followed by the safety line', async () => {
    const core = await makeServices(at(2026, 5, 15));
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={sprayed.id} />
      </Wrap>,
    );
    const pests = await screen.findByTestId('guide-topic-pests');
    const paras = [...pests.querySelectorAll('p')].map((p) => p.textContent);
    expect(paras).toEqual([sprayed.pests.text, SAFETY_LINE]);
    cleanup();
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={fern.id} />
      </Wrap>,
    );
    await screen.findByTestId('guide');
    expect(screen.queryByTestId('guide-safety')).toBeNull();
  });

  it('opening a topic fires guide_opened with the topic', async () => {
    const core = await makeServices(at(2026, 5, 15));
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={fern.id} />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('guide-topic-water-open'));
    expect(screen.getByTestId('guide-topic-water-open').getAttribute('aria-expanded')).toBe('true');
    expect(sent.filter((s) => s.name === 'guide_opened').map((s) => s.params.topic)).toEqual(['water']);
    // closing does not fire again
    fireEvent.click(screen.getByTestId('guide-topic-water-open'));
    expect(sent.filter((s) => s.name === 'guide_opened')).toHaveLength(1);
  });

  it('the watering card gives this season\'s gap for the zone, with the plant\'s own adjustment', async () => {
    const plant = fixturePlant({ id: 'fixture-guide-gap', water: { ...fixturePlant().water, everyDays: { summer: 3, monsoon: 6, autumn: 5, winter: 9 } } });
    registerExtra([fern, sprayed, plant]);
    const core = await makeServices(at(2026, 5, 15));
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'g1', catalogId: plant.id, waterAdjDays: 2 }));
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={plant.id} />
      </Wrap>,
    );
    expect((await screen.findByTestId('guide-water-gap')).textContent).toMatch(/summer in Delhi: about every 3 days/);
    expect(screen.getByText(plant.water.overSigns)).toBeTruthy();
    expect(screen.getByText(plant.water.underSigns)).toBeTruthy();
    cleanup();
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={plant.id} entryId="g1" />
      </Wrap>,
    );
    await waitFor(() => expect(screen.getByTestId('guide-water-gap').textContent).toMatch(/about every 5 days for this plant/));
  });

  it('Report a mistake writes a guide Report with the topic in the reason and fires report_mistake', async () => {
    const core = await makeServices(at(2026, 5, 15));
    render(
      <Wrap core={core}>
        <Slot name="guide" catalogId={fern.id} />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-report-guide'));
    fireEvent.change(screen.getByTestId('input-report-topic'), { target: { value: 'water' } });
    fireEvent.change(screen.getByTestId('input-report-text'), { target: { value: 'Winter gap looks too short.' } });
    fireEvent.click(screen.getByTestId('act-send-report'));
    await waitFor(() => expect(screen.queryByTestId('sheet-report-guide')).toBeNull());
    const reports = await core.store.list<Report>(paths.reports);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ by: UID, targetType: 'guide', targetId: fern.id, status: 'open' });
    expect(reports[0]!.reason).toMatch(/^Watering: Winter gap looks too short\.$/);
    expect(sent.filter((s) => s.name === 'report_mistake').map((s) => s.params)).toEqual([expect.objectContaining({ where: 'guide', topic: 'water' })]);
  });

  it('no text in src says how a guide was written', () => {
    const pattern = new RegExp(['ai', 'drafted'].join('-') + '|' + ['drafted', 'with', 'ai'].join(' '), 'i');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (pattern.test(readFileSync(p, 'utf8'))) hits.push(p);
      }
    };
    walk(join(process.cwd(), 'src'));
    expect(hits).toEqual([]);
  });
});

describe('the plant slots (R-5, R-15)', () => {
  it('plant.expect shows the expectation card; plant.log lists events newest first and adds a note', async () => {
    const lemon = fixturePlant({
      id: 'fixture-guide-lemon',
      english: 'Test lemon',
      kind: 'fruit',
      maturity: { flowers: true, fruits: true, firstFruitMonths: 30, bloomMonths: [2, 3, 4], note: 'Grafted plants fruit sooner.' },
    });
    registerExtra([fern, sprayed, lemon]);
    const now = at(2026, 12, 7);
    const core = await makeServices(now);
    const entry: PlantEntry = fixtureEntry({ id: 'l1', catalogId: lemon.id, ageMonthsAtAdd: 14, acquiredOn: '2026-12-07' });
    await core.store.put(paths.plants(UID), entry);
    await core.store.put(paths.events(UID), { id: 'e1', plantId: 'l1', kind: 'water', at: now - 3 * 86_400_000 });
    await core.store.put(paths.events(UID), { id: 'e2', plantId: 'l1', kind: 'fertilise', at: now - 86_400_000 });
    await core.store.put(paths.events(UID), { id: 'e3', plantId: 'other', kind: 'prune', at: now });
    render(
      <Wrap core={core}>
        <Slot name="plant.expect" entryId="l1" />
        <Slot name="plant.log" entryId="l1" />
      </Wrap>,
    );
    const card = await screen.findByTestId('plant-expect');
    expect(card.textContent).toMatch(/Fruit is not expected yet/);
    expect(card.textContent).toMatch(/Feb, Mar and Apr/);
    expect(expectation(entry, lemon, now, 'north-plains')!.headline).toBe('Fruit is not expected yet');

    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(2));
    expect(screen.getAllByTestId('log-item').map((li) => li.textContent)).toEqual([expect.stringMatching(/^Fed/), expect.stringMatching(/^Watered/)]);
    fireEvent.change(screen.getByTestId('input-note'), { target: { value: 'Two new buds' } });
    fireEvent.click(screen.getByTestId('act-add-note'));
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(3));
    expect(screen.getAllByTestId('log-item')[0]!.textContent).toMatch(/Two new buds/);
  });
});
