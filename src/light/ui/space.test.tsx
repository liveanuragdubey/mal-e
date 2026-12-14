import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { paths } from '../../data/core/paths';
import { rememberedSpace, rememberSpace } from '../../domain/spaces';
import type { LightObs, Space } from '../../domain/types';
import { istMs } from '../engine';
import { toLocalInput } from './text';
import { makeServices, recordEvents, resetEvents, SpaceRoutes, UID } from './testkit';

afterEach(() => {
  cleanup();
  resetEvents();
});

const HOUR = 3_600_000;
const MAY_NOON = istMs(2026, 4, 15, 12); // summer in the north plains
const space = (over: Partial<Space> = {}): Space => ({ id: 's1', name: 'Front balcony', kind: 'balcony', facing: 'E', openness: 'open', createdAt: MAY_NOON, updatedAt: MAY_NOON, ...over });
const facingOn = () => screen.getAllByRole('radio').filter((b) => b.getAttribute('data-testid')?.startsWith('facing-') && b.getAttribute('aria-checked') === 'true').map((b) => b.textContent);

describe('saving a space (R-3, R-19, R-20)', () => {
  it('facing E and open shows four seasons of sun with a class, estimated from the sun, and fires space_created', async () => {
    const sent = await recordEvents();
    const clock = { t: MAY_NOON };
    const core = await makeServices(clock);
    render(<SpaceRoutes core={core} path="/space/new" />);

    fireEvent.change(await screen.findByTestId('input-space-name'), { target: { value: 'Front balcony' } });
    fireEvent.click(screen.getByTestId('facing-E'));
    fireEvent.click(screen.getByTestId('openness-open'));
    fireEvent.click(screen.getByTestId('act-save-space'));

    const card = await screen.findByTestId('light-card');
    const seasons = within(card).getAllByRole('listitem');
    expect(seasons.map((s) => s.getAttribute('data-testid'))).toEqual(['light-season-summer', 'light-season-monsoon', 'light-season-autumn', 'light-season-winter']);
    for (const s of seasons) {
      expect(within(s).getByTestId('light-hours').textContent).toMatch(/hours? of direct sun|No direct sun/);
      expect(within(s).getByText(/^(Full sun|Part sun|Bright but no direct sun|Low light)$/)).toBeTruthy();
      expect(within(s).getByTestId('light-source').textContent).toBe("Estimated from the sun's path");
    }
    expect(within(card).getByText(/It does not know about the building next door/)).toBeTruthy();

    const rows = await core.store.list<Space>(paths.spaces(UID));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Front balcony', kind: 'balcony', facing: 'E', openness: 'open' });
    await waitFor(() => expect(sent.filter((e) => e.name === 'space_created')).toHaveLength(1));
    const ev = sent.find((e) => e.name === 'space_created')!;
    expect(ev.params).toMatchObject({ kind: 'balcony', facing: 'E' });
    expect(JSON.stringify(ev.params)).not.toContain('Front balcony');
  });

  it('a space with no facing fires space_created with facing unknown and asks for the facing', async () => {
    const sent = await recordEvents();
    const core = await makeServices({ t: MAY_NOON });
    render(<SpaceRoutes core={core} path="/space/new" />);
    fireEvent.change(await screen.findByTestId('input-space-name'), { target: { value: 'Kitchen sill' } });
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: 'window' } });
    fireEvent.click(screen.getByTestId('act-save-space'));
    expect(await screen.findByTestId('light-no-facing')).toBeTruthy();
    await waitFor(() => expect(sent.find((e) => e.name === 'space_created')?.params).toMatchObject({ kind: 'window', facing: 'unknown' }));
  });

  it('a name is needed', async () => {
    const core = await makeServices({ t: MAY_NOON });
    render(<SpaceRoutes core={core} path="/space/new" />);
    fireEvent.click(await screen.findByTestId('act-save-space'));
    expect(await screen.findByText('Give it a name, such as Living balcony.')).toBeTruthy();
    expect(await core.store.list(paths.spaces(UID))).toHaveLength(0);
  });

  it('without a city the screen asks to set it in Settings', async () => {
    const core = await makeServices({ t: MAY_NOON }, null);
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    expect((await screen.findByTestId('light-no-city')).textContent).toContain('Set your city in Settings');
  });
});

describe('the facing helper (R-21)', () => {
  it('at 09:00 with the sun straight ahead fills E or SE; the compass overrides it', async () => {
    const clock = { t: istMs(2026, 4, 15, 9) };
    const core = await makeServices(clock);
    render(<SpaceRoutes core={core} path="/space/new" />);
    fireEvent.click(await screen.findByTestId('sun-ahead'));
    const got = facingOn();
    expect(got).toHaveLength(1);
    expect(['E', 'SE']).toContain(got[0]);
    expect(screen.getByTestId('facing-value').textContent).toMatch(/Faces (east|south-east)/);

    fireEvent.click(screen.getByTestId('facing-N'));
    expect(facingOn()).toEqual(['N']);
    expect(screen.getByTestId('facing-value').textContent).toBe('Faces north (N)');
  });

  it('on an existing space the helper saves the facing', async () => {
    const core = await makeServices({ t: istMs(2026, 4, 15, 9) });
    await core.store.put(paths.spaces(UID), space({ facing: null }));
    render(<SpaceRoutes core={core} path="/space/s1" />);
    fireEvent.click(await screen.findByTestId('sun-ahead'));
    await waitFor(async () => expect(['E', 'SE']).toContain((await core.store.get<Space>(`${paths.spaces(UID)}/s1`))!.facing));
  });

  it('at night the helper says to use the compass', async () => {
    const core = await makeServices({ t: istMs(2026, 4, 15, 22) });
    render(<SpaceRoutes core={core} path="/space/new" />);
    fireEvent.click(await screen.findByTestId('sun-ahead'));
    expect(screen.getByTestId('facing-helper-said').textContent).toContain('Use the compass');
    expect(facingOn()).toEqual([]);
  });
});

describe('light photos (R-22)', () => {
  async function addPhoto(mark: string, time?: string) {
    fireEvent.click(screen.getByTestId('act-add-lightphoto'));
    const sheet = await screen.findByTestId('sheet-light-photo');
    fireEvent.change(within(sheet).getByTestId('input-library-lightphoto'), { target: { files: [new File(['x'], 'light.jpg', { type: 'image/jpeg' })] } });
    // s62: the light picker asks for the square its small picture shows.
    fireEvent.click(await screen.findByTestId('act-use-square'));
    await within(sheet).findByTestId('light-photo-ready');
    if (time) fireEvent.change(within(sheet).getByTestId('input-light-time'), { target: { value: time } });
    fireEvent.click(within(sheet).getByTestId(`mark-${mark}`));
    await waitFor(() => expect(screen.queryByTestId('sheet-light-photo')).toBeNull());
  }

  it('Shade stores a LightObs with a thumb and fires light_photo_added; three in a season read From your photos', async () => {
    const sent = await recordEvents();
    const clock = { t: MAY_NOON };
    const core = await makeServices(clock);
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    const summer = await screen.findByTestId('light-season-summer');
    expect(within(summer).getByTestId('light-source').textContent).toBe("Estimated from the sun's path");
    expect(screen.getByTestId('light-missing').textContent).toBe('Still missing: morning, midday and afternoon.');

    await addPhoto('shade');
    const obs = await core.store.list<LightObs>(paths.observations(UID));
    expect(obs).toHaveLength(1);
    expect(obs[0]).toMatchObject({ spaceId: 's1', mark: 'shade', at: MAY_NOON, photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AAAA' });
    await waitFor(() => expect(sent.filter((e) => e.name === 'light_photo_added').map((e) => e.params.mark)).toEqual(['shade']));
    expect(within(screen.getByTestId('light-season-summer')).getByTestId('light-source').textContent).toBe("Estimated from the sun's path");

    // Earlier times typed in the time field: this morning and yesterday afternoon.
    await addPhoto('shade', toLocalInput(MAY_NOON - 4 * HOUR));
    await addPhoto('bright-shade', toLocalInput(MAY_NOON - 20 * HOUR + 30 * 60_000));
    expect(await core.store.list(paths.observations(UID))).toHaveLength(3);
    await waitFor(() => expect(within(screen.getByTestId('light-season-summer')).getByTestId('light-source').textContent).toBe('From your photos'));
    expect(screen.getAllByTestId('light-obs')).toHaveLength(3);

    const winter = screen.getByTestId('light-season-winter');
    expect(within(winter).getByTestId('light-ask').textContent).toBe('Add a light photo for winter');
    expect(within(screen.getByTestId('light-season-summer')).queryByTestId('light-ask')).toBeNull();
    expect(sent.filter((e) => e.name === 'light_photo_added')).toHaveLength(3);
  });

  it('a mark cannot be picked before a photo', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    fireEvent.click(await screen.findByTestId('act-add-lightphoto'));
    expect((screen.getByTestId('mark-shade') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('deleting a space', () => {
  it('sends its plants back to No space yet and removes its light photos', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    await core.store.put(paths.plants(UID), { id: 'p1', catalogId: null, customName: 'Tulsi', status: 'have', spaceId: 's1', waterAdjDays: 0, createdAt: MAY_NOON, updatedAt: MAY_NOON });
    await core.store.put(paths.observations(UID), { id: 'o1', spaceId: 's1', at: MAY_NOON, mark: 'direct', photoId: `${UID}_3` });
    render(<SpaceRoutes core={core} path="/space/s1" />);
    expect((await screen.findAllByTestId('space-plant')).length).toBe(1);
    fireEvent.click(screen.getByTestId('act-delete-space'));
    fireEvent.click(screen.getByTestId('act-confirm'));
    expect(await screen.findByText('Garden')).toBeTruthy();
    expect(await core.store.get(`${paths.spaces(UID)}/s1`)).toBeNull();
    expect((await core.store.get<{ spaceId: string | null }>(`${paths.plants(UID)}/p1`))!.spaceId).toBeNull();
    expect(await core.store.list(paths.observations(UID))).toHaveLength(0);
    expect(core.photos.removed).toEqual([`${UID}_3`]);
  });
});

describe('Back from a space goes back (R-3, s57)', () => {
  const where = () => screen.getByTestId('where').textContent;

  it('opened from the floor plan, one Back lands on the floor plan', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} entries={['/garden/plan', '/space/s1']} />);
    fireEvent.click(await screen.findByTestId('facing-W'));
    await waitFor(async () => expect((await core.store.get<Space>(`${paths.spaces(UID)}/s1`))!.facing).toBe('W'));
    fireEvent.click(screen.getByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden/plan'));
  });

  it('opened from My garden, Back keeps the address it came from', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} entries={['/garden?group=all', '/space/s1']} />);
    fireEvent.click(await screen.findByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden?group=all'));
  });

  it('opened straight from a link, Back goes to My garden', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    fireEvent.click(await screen.findByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden'));
  });

  it('a gone space goes back in history too', async () => {
    const core = await makeServices({ t: MAY_NOON });
    render(<SpaceRoutes core={core} entries={['/garden/plan', '/space/nope']} />);
    expect(await screen.findByText('This space is gone')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-go-back'));
    await waitFor(() => expect(where()).toBe('/garden/plan'));
  });

  it('after Delete space it goes back where it came from', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} entries={['/garden/plan', '/space/s1']} />);
    fireEvent.click(await screen.findByTestId('act-delete-space'));
    fireEvent.click(screen.getByTestId('act-confirm'));
    await waitFor(() => expect(where()).toBe('/garden/plan'));
    expect(await core.store.get(`${paths.spaces(UID)}/s1`)).toBeNull();
  });
});

describe('a new space starts from its kind (R-19, s57)', () => {
  const openOn = () => screen.getAllByRole('radio').filter((b) => b.getAttribute('data-testid')?.startsWith('openness-') && b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-testid'));

  it('the openness follows the kind until the person picks one; then their pick stays', async () => {
    const core = await makeServices({ t: MAY_NOON });
    render(<SpaceRoutes core={core} path="/space/new" />);
    await screen.findByTestId('input-space-name');
    expect(openOn()).toEqual(['openness-covered']);
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: 'terrace' } });
    expect(openOn()).toEqual(['openness-open']);
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: 'window' } });
    expect(openOn()).toEqual(['openness-window']);
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: 'room' } });
    expect(openOn()).toEqual(['openness-inside']);

    fireEvent.click(screen.getByTestId('openness-open'));
    fireEvent.change(screen.getByTestId('input-space-kind'), { target: { value: 'balcony' } });
    expect(openOn()).toEqual(['openness-open']);

    fireEvent.change(screen.getByTestId('input-space-name'), { target: { value: 'Rooftop balcony' } });
    fireEvent.click(screen.getByTestId('act-save-space'));
    await waitFor(async () => expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(1));
    expect((await core.store.list<Space>(paths.spaces(UID)))[0]).toMatchObject({ kind: 'balcony', openness: 'open' });
  });

  it('a balcony saved without a pick is covered', async () => {
    const core = await makeServices({ t: MAY_NOON });
    render(<SpaceRoutes core={core} path="/space/new" />);
    fireEvent.change(await screen.findByTestId('input-space-name'), { target: { value: 'Living balcony' } });
    fireEvent.click(screen.getByTestId('act-save-space'));
    await waitFor(async () => expect(await core.store.list<Space>(paths.spaces(UID))).toHaveLength(1));
    expect((await core.store.list<Space>(paths.spaces(UID)))[0]).toMatchObject({ kind: 'balcony', openness: 'covered' });
  });

  it('the Covered and Open hints say what is above', async () => {
    const core = await makeServices({ t: MAY_NOON });
    render(<SpaceRoutes core={core} path="/space/new" />);
    expect((await screen.findByTestId('openness-covered')).textContent).toContain("Covered balcony, with a roof or another flat's slab above");
    expect(screen.getByTestId('openness-open').textContent).toContain('Open terrace or balcony, with sky above');
  });
});

describe('"Add a plant here" on a space (R-3, s57)', () => {
  it('an empty space says so and offers it; the tap remembers the space and opens Plants', async () => {
    rememberSpace(null);
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    expect((await screen.findByTestId('space-plants-empty')).textContent).toBe('No plants here yet.');
    const add = screen.getByTestId('act-add-here');
    expect(add.textContent).toBe('Add a plant here');
    fireEvent.click(add);
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/plants'));
    expect(rememberedSpace()).toBe('s1');
  });

  it('a space with plants offers it too', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    await core.store.put(paths.plants(UID), { id: 'p1', catalogId: null, customName: 'Tulsi', status: 'have', spaceId: 's1', waterAdjDays: 0, createdAt: MAY_NOON, updatedAt: MAY_NOON });
    render(<SpaceRoutes core={core} path="/space/s1" />);
    expect(await screen.findAllByTestId('space-plant')).toHaveLength(1);
    expect(within(screen.getByTestId('space-plants')).getByTestId('act-add-here').getAttribute('href')).toBe('/plants');
  });
});
