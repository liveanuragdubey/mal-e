import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { __resetSlotsForTest, hasSlot, Slot } from '../../app/slots';
import { registerExtra } from '../../catalog/core';
import { fixturePlant } from '../../care/fixtures';
import { paths } from '../../data/core/paths';
import type { PlantEntry, Space } from '../../domain/types';
import { fit, istMs, spaceLight } from '../engine';
import './index';
import { DELHI, makeServices, recordEvents, resetEvents, UID, Wrap } from './testkit';

const JAN_NOON = istMs(2026, 0, 20, 12); // winter in the north plains
const sunLover = fixturePlant({
  id: 'fixture-sunlover',
  english: 'Test marigold',
  light: { text: 'Full sun all day.', why: 'Flowers need sun to open.', need: 'full-sun', ok: ['full-sun', 'part-sun'] },
});

beforeAll(() => registerExtra([sunLover]));
afterEach(() => {
  cleanup();
  resetEvents();
});
afterAll(() => __resetSlotsForTest());

const space = (id: string, over: Partial<Space>): Space => ({ id, name: id, kind: 'balcony', facing: 'W', openness: 'window', createdAt: JAN_NOON, updatedAt: JAN_NOON, ...over });
const entry = (id: string, spaceId: string | null): PlantEntry => ({ id, catalogId: 'fixture-sunlover', status: 'have', spaceId, waterAdjDays: 0, createdAt: JAN_NOON, updatedAt: JAN_NOON });

describe('fit.badge slot', () => {
  it('is registered by the slice index', () => {
    expect(hasSlot('fit.badge')).toBe(true);
    expect(hasSlot('space.picker')).toBe(true);
  });

  it('shows the warning for a full-sun plant in a 2-hour space and nothing for a good fit', async () => {
    const core = await makeServices({ t: JAN_NOON });
    const dim = space('dim', { facing: 'W', openness: 'window' });
    const bright = space('bright', { facing: 'S', openness: 'open' });
    await core.store.put(paths.spaces(UID), dim);
    await core.store.put(paths.spaces(UID), bright);
    await core.store.put(paths.plants(UID), entry('e-dim', 'dim'));
    await core.store.put(paths.plants(UID), entry('e-bright', 'bright'));
    await core.store.put(paths.plants(UID), entry('e-none', null));

    const dimLight = spaceLight(dim, [], DELHI, 'winter', JAN_NOON)!;
    expect(Math.round(dimLight.hours)).toBe(2);
    const warn = fit(sunLover, dimLight);
    expect(warn.level).toBe('poor');
    expect(fit(sunLover, spaceLight(bright, [], DELHI, 'winter', JAN_NOON)!).level).toBe('good');

    render(
      <Wrap core={core}>
        <div data-testid="dim">
          <Slot name="fit.badge" entryId="e-dim" />
        </div>
        <div data-testid="bright">
          <Slot name="fit.badge" entryId="e-bright" />
        </div>
        <div data-testid="none">
          <Slot name="fit.badge" entryId="e-none" />
        </div>
      </Wrap>,
    );
    const badge = await screen.findByTestId('fit-badge');
    expect(badge.getAttribute('data-level')).toBe('poor');
    expect(badge.textContent).toContain(warn.text);
    expect(warn.text).toBe('wants 6 or more hours, gets about 2');
    expect(screen.getByTestId('dim').contains(badge)).toBe(true);
    expect(screen.getByTestId('bright').textContent).toBe('');
    expect(screen.getByTestId('none').textContent).toBe('');
  });
});

describe('space.picker slot', () => {
  it('lists spaces, returns the picked id and can create one', async () => {
    const sent = await recordEvents();
    const core = await makeServices({ t: JAN_NOON });
    await core.store.put(paths.spaces(UID), space('s1', { name: 'Living balcony', createdAt: 1 }));
    await core.store.put(paths.spaces(UID), space('s2', { name: 'Kitchen window', createdAt: 2 }));
    const onChange = vi.fn();
    render(
      <Wrap core={core}>
        <Slot name="space.picker" value="s1" onChange={onChange} />
      </Wrap>,
    );
    const select = (await screen.findByTestId('input-space')) as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.textContent)).toEqual(['No space yet', 'Living balcony', 'Kitchen window', 'New space']));
    expect(select.value).toBe('s1');

    fireEvent.change(select, { target: { value: 's2' } });
    expect(onChange).toHaveBeenLastCalledWith('s2');
    fireEvent.change(select, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);

    fireEvent.change(select, { target: { value: '__new__' } });
    fireEvent.change(await screen.findByTestId('input-new-space-name'), { target: { value: 'Terrace corner' } });
    fireEvent.change(screen.getByTestId('input-new-space-kind'), { target: { value: 'terrace' } });
    fireEvent.click(screen.getByTestId('act-create-space'));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    const made = (await core.store.list<Space>(paths.spaces(UID))).find((s) => s.name === 'Terrace corner')!;
    expect(made).toMatchObject({ kind: 'terrace', facing: null });
    expect(onChange).toHaveBeenLastCalledWith(made.id);
    await waitFor(() => expect(sent.find((e) => e.name === 'space_created')?.params).toMatchObject({ kind: 'terrace', facing: 'unknown' }));
  });
});
