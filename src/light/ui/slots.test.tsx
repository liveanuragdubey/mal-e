import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

/** The picker as a sheet uses it: the chosen id lives in the parent, so a new space shows as checked. */
function Holder({ start = null, onChange, noneLabel }: { start?: string | null; onChange?: (id: string | null) => void; noneLabel?: string }) {
  const [value, setValue] = useState<string | null>(start);
  return (
    <>
      <Slot
        name="space.picker"
        value={value}
        noneLabel={noneLabel}
        onChange={(id: string | null) => {
          setValue(id);
          onChange?.(id);
        }}
      />
      <output data-testid="chosen">{value ?? 'none'}</output>
    </>
  );
}

const pillTexts = () => within(screen.getByRole('radiogroup', { name: 'Space' })).getAllByRole('radio').map((b) => b.textContent);
const checked = () => screen.getAllByRole('radio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-testid'));

describe('space.picker slot (s58: pills with New space inline)', () => {
  it('lists the spaces oldest first as radio pills, then No space yet; a tap calls onChange at once', async () => {
    const core = await makeServices({ t: JAN_NOON });
    await core.store.put(paths.spaces(UID), space('s2', { name: 'Kitchen window', createdAt: 2 }));
    await core.store.put(paths.spaces(UID), space('s1', { name: 'Living balcony', createdAt: 1 }));
    await core.store.put(paths.spaces(UID), space('s3', { name: 'Terrace corner', createdAt: 3 }));
    const onChange = vi.fn();
    render(
      <Wrap core={core}>
        <Slot name="space.picker" value="s2" onChange={onChange} />
      </Wrap>,
    );
    const root = await screen.findByTestId('space-picker');
    await waitFor(() => expect(pillTexts()).toEqual(['Living balcony', 'Kitchen window', 'Terrace corner', 'No space yet']));
    expect(within(root).getByRole('radiogroup').getAttribute('aria-label')).toBe('Space');
    expect(checked()).toEqual(['space-opt-s2']);
    expect(screen.getByTestId('space-opt-none').getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByTestId('input-space')).toBeNull(); // the select is gone
    const add = screen.getByTestId('space-opt-new');
    expect(add.textContent).toBe('+ New space');
    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(add.getAttribute('role')).toBeNull();

    fireEvent.click(screen.getByTestId('space-opt-s3'));
    expect(onChange).toHaveBeenLastCalledWith('s3');
    fireEvent.click(screen.getByTestId('space-opt-none'));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('noneLabel names the no-space pill, which is checked for a null value', async () => {
    const core = await makeServices({ t: JAN_NOON });
    render(
      <Wrap core={core}>
        <Holder noneLabel="Not sure yet" />
      </Wrap>,
    );
    const none = await screen.findByTestId('space-opt-none');
    expect(none.textContent).toBe('Not sure yet');
    expect(none.getAttribute('aria-checked')).toBe('true');
  });

  it('New space opens the form; saving makes a covered balcony, closes the form and selects it', async () => {
    const sent = await recordEvents();
    const core = await makeServices({ t: JAN_NOON });
    await core.store.put(paths.spaces(UID), space('s1', { name: 'Living balcony', createdAt: 1 }));
    const onChange = vi.fn();
    render(
      <Wrap core={core}>
        <Holder start="s1" onChange={onChange} />
      </Wrap>,
    );
    await screen.findByTestId('space-opt-s1');
    fireEvent.click(screen.getByTestId('space-opt-new'));
    expect(screen.getByTestId('space-opt-new').getAttribute('aria-expanded')).toBe('true');
    expect(checked()).toEqual([]); // nothing reads as chosen while the form is open
    const name = screen.getByTestId('input-new-space-name') as HTMLInputElement;
    expect(name.maxLength).toBe(40);
    expect(name.getAttribute('enterkeyhint')).toBe('next');
    expect(name.closest('form')).toBeTruthy();
    const kind = screen.getByTestId('input-new-space-kind') as HTMLSelectElement;
    expect(kind.value).toBe('balcony');
    expect([...kind.options].map((o) => o.value)).toEqual(['balcony', 'window', 'room', 'terrace', 'other']);

    fireEvent.change(name, { target: { value: '  Bedroom balcony ' } });
    fireEvent.click(screen.getByTestId('act-create-space'));
    await waitFor(() => expect(screen.queryByTestId('input-new-space-name')).toBeNull());
    const made = (await core.store.list<Space>(paths.spaces(UID))).find((s) => s.id !== 's1')!;
    expect(made).toMatchObject({ name: 'Bedroom balcony', kind: 'balcony', facing: null, openness: 'covered' });
    expect(onChange).toHaveBeenLastCalledWith(made.id);
    expect(screen.getByTestId('chosen').textContent).toBe(made.id);
    await waitFor(() => expect(checked()).toEqual([`space-opt-${made.id}`]));
    expect(pillTexts()).toEqual(['Living balcony', 'Bedroom balcony', 'No space yet']);
    await waitFor(() => expect(sent.find((e) => e.name === 'space_created')?.params).toMatchObject({ kind: 'balcony', facing: 'unknown' }));
  });

  it('a new window starts as a window; a tap on a pill closes the form', async () => {
    const core = await makeServices({ t: JAN_NOON });
    render(
      <Wrap core={core}>
        <Holder />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('space-opt-new'));
    fireEvent.change(screen.getByTestId('input-new-space-name'), { target: { value: 'Study window' } });
    fireEvent.change(screen.getByTestId('input-new-space-kind'), { target: { value: 'window' } });
    fireEvent.submit(screen.getByTestId('input-new-space-name').closest('form')!);
    await waitFor(async () => expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(1));
    expect((await core.store.list<Space>(paths.spaces(UID)))[0]).toMatchObject({ kind: 'window', openness: 'window' });

    fireEvent.click(screen.getByTestId('space-opt-new'));
    expect(screen.getByTestId('input-new-space-name')).toBeTruthy();
    fireEvent.click(screen.getByTestId('space-opt-none'));
    expect(screen.queryByTestId('input-new-space-name')).toBeNull();
    expect(screen.getByTestId('chosen').textContent).toBe('none');
  });

  it('an empty name shows the error and saves nothing', async () => {
    const core = await makeServices({ t: JAN_NOON });
    const onChange = vi.fn();
    render(
      <Wrap core={core}>
        <Holder onChange={onChange} />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('space-opt-new'));
    fireEvent.change(screen.getByTestId('input-new-space-name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('act-create-space'));
    expect((await screen.findByRole('alert')).textContent).toBe('Give it a name, such as Living balcony.');
    await new Promise((r) => setTimeout(r, 20));
    expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('input-new-space-name')).toBeTruthy();
  });

  it('a failed save shows the error toast and keeps the form with its name', async () => {
    const core = await makeServices({ t: JAN_NOON });
    const put = core.store.put.bind(core.store);
    core.store.put = (async (col: string, doc: { id: string }) => {
      if (col === paths.spaces(UID)) throw new Error('offline');
      return put(col, doc);
    }) as typeof core.store.put;
    const onChange = vi.fn();
    render(
      <Wrap core={core}>
        <Holder onChange={onChange} />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('space-opt-new'));
    fireEvent.change(screen.getByTestId('input-new-space-name'), { target: { value: 'Back balcony' } });
    fireEvent.click(screen.getByTestId('act-create-space'));
    expect((await screen.findByTestId('toast')).textContent).toContain('That did not save. Try again.');
    expect((screen.getByTestId('input-new-space-name') as HTMLInputElement).value).toBe('Back balcony');
    expect(onChange).not.toHaveBeenCalled();
  });
});
