// Light photos tell the truth about the three-photo rule, and each one can be removed (R-21, R-22).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { paths } from '../../data/core/paths';
import type { LightObs, Space } from '../../domain/types';
import { istMs, MIN_OBS, spaceLight, sunHours } from '../engine';
import { photosLeftText, toLocalInput } from './text';
import { DELHI, makeServices, resetEvents, SpaceRoutes, storePhotos, UID } from './testkit';

afterEach(() => {
  cleanup();
  resetEvents();
});

const HOUR = 3_600_000;
const MAY_NOON = istMs(2026, 4, 15, 12); // summer in the north plains
const space = (over: Partial<Space> = {}): Space => ({ id: 's1', name: 'Front balcony', kind: 'balcony', facing: 'W', openness: 'open', createdAt: MAY_NOON, updatedAt: MAY_NOON, ...over });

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

const toastText = async () => (await screen.findAllByTestId('toast')).map((t) => t.textContent ?? '').join(' | ');
const summer = () => screen.getByTestId('light-season-summer');

describe('how many light photos the hours need (R-21)', () => {
  it('the words count down to three', () => {
    expect(MIN_OBS).toBe(3);
    expect(photosLeftText(0, 3, 'this season')).toBe('Three light photos this season and the hours will follow your photos.');
    expect(photosLeftText(1, 3, 'this season')).toBe('Two more this season and the hours will follow your photos.');
    expect(photosLeftText(2, 3, 'in winter')).toBe('One more in winter and the hours will follow your photos.');
    expect(photosLeftText(3, 3, 'this season')).toBe('The hours now follow your photos.');
    expect(photosLeftText(4, 3, 'in winter')).toBe('The hours for winter follow your photos.');
  });

  it('after one photo the toast and the card say two more; after the third the card says From your photos', async () => {
    const now = MAY_NOON + 3.5 * HOUR;
    const core = await makeServices({ t: now });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    await screen.findByTestId('light-season-summer');
    expect(within(summer()).queryByTestId('light-need')).toBeNull();
    expect(screen.getByTestId('light-card').textContent).toContain('Three light photos in a season correct it.');

    // A west balcony, shade at 3 pm.
    await addPhoto('shade', toLocalInput(MAY_NOON + 3 * HOUR));
    await waitFor(async () => expect(await toastText()).toContain('Light photo saved. Two more this season and the hours will follow your photos.'));
    await waitFor(() => expect(within(summer()).getByTestId('light-need').textContent).toBe('Two more this season and the hours will follow your photos.'));
    expect(within(summer()).getByTestId('light-source').textContent).toBe("Estimated from the sun's path");

    await addPhoto('shade', toLocalInput(MAY_NOON - 4 * HOUR));
    await waitFor(async () => expect(await toastText()).toContain('Light photo saved. One more this season and the hours will follow your photos.'));
    await waitFor(() => expect(within(summer()).getByTestId('light-need').textContent).toBe('One more this season and the hours will follow your photos.'));

    await addPhoto('bright-shade', toLocalInput(MAY_NOON - 20 * HOUR));
    await waitFor(async () => expect(await toastText()).toContain('Light photo saved. The hours now follow your photos.'));
    await waitFor(() => expect(within(summer()).getByTestId('light-source').textContent).toBe('From your photos'));
    expect(within(summer()).queryByTestId('light-need')).toBeNull();

    // The engine agrees: three in one season and the source is the person's photos, with fewer hours than the estimate.
    const obs = await core.store.list<LightObs>(paths.observations(UID));
    expect(obs).toHaveLength(3);
    const light = spaceLight(space(), obs, DELHI, 'summer', now)!;
    expect(light.source).toBe('photos');
    expect(light.hours).toBeLessThan(sunHours(space(), DELHI, 'summer')!.hours);
    expect(spaceLight(space(), obs.slice(0, 2), DELHI, 'summer', now)!.source).toBe('estimate');
  });

  it('a photo dated in another season counts for that season', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={core} path="/space/s1" />);
    await screen.findByTestId('light-season-summer');
    await addPhoto('direct', toLocalInput(istMs(2026, 0, 10, 13)));
    await waitFor(async () => expect(await toastText()).toContain('Light photo saved. Two more in winter and the hours will follow your photos.'));
    await waitFor(() => expect(within(screen.getByTestId('light-season-winter')).getByTestId('light-need').textContent).toBe('Two more in winter and the hours will follow your photos.'));
    expect(within(summer()).queryByTestId('light-need')).toBeNull();
  });
});

describe('removing a light photo (R-22)', () => {
  it('Remove, then confirm, deletes the observation and its photo, and the person has one photo fewer', async () => {
    const core = await makeServices({ t: MAY_NOON });
    const photos = storePhotos(core);
    const withStore = { ...core, photos };
    await core.store.put(paths.spaces(UID), space());
    render(<SpaceRoutes core={withStore} path="/space/s1" />);
    await screen.findByTestId('light-season-summer');
    await addPhoto('shade');
    await addPhoto('direct', toLocalInput(MAY_NOON - 4 * HOUR));
    const count = () => core.store.count(paths.photos, { where: [['owner', '==', UID]] });
    expect(await count()).toBe(2);
    await waitFor(() => expect(screen.getAllByTestId('light-obs')).toHaveLength(2));

    // The morning photo comes first in the strip.
    const morning = (await core.store.list<LightObs>(paths.observations(UID))).find((o) => o.mark === 'direct')!;
    fireEvent.click(within(screen.getAllByTestId('light-obs')[0]!).getByTestId('act-remove-light-photo'));
    expect(screen.getByText('Remove this light photo?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-confirm'));

    await waitFor(() => expect(screen.getAllByTestId('light-obs')).toHaveLength(1));
    const left = await core.store.list<LightObs>(paths.observations(UID));
    expect(left.map((o) => o.mark)).toEqual(['shade']);
    expect(await core.store.get(`${paths.observations(UID)}/${morning.id}`)).toBeNull();
    expect(photos.removed).toEqual([morning.photoId]);
    expect(await core.store.get(paths.photo(morning.photoId!))).toBeNull();
    expect(await count()).toBe(1);
    await waitFor(async () => expect(await toastText()).toContain('Light photo removed.'));
  });

  it('Cancel keeps the photo', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    await core.store.put(paths.observations(UID), { id: 'o1', spaceId: 's1', at: MAY_NOON, mark: 'shade', photoId: `${UID}_7` });
    render(<SpaceRoutes core={core} path="/space/s1" />);
    fireEvent.click(await screen.findByTestId('act-remove-light-photo'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(await core.store.list(paths.observations(UID))).toHaveLength(1);
    expect(core.photos.removed).toEqual([]);
  });

  it('photos from other seasons are listed and can be removed too', async () => {
    const core = await makeServices({ t: MAY_NOON });
    await core.store.put(paths.spaces(UID), space());
    await core.store.put(paths.observations(UID), { id: 'o-win', spaceId: 's1', at: istMs(2026, 0, 10, 13), mark: 'direct', photoId: `${UID}_4` });
    render(<SpaceRoutes core={core} path="/space/s1" />);
    const earlier = await screen.findByTestId('light-earlier');
    expect(earlier.textContent).toContain('Winter 13:00');
    fireEvent.click(within(earlier).getByTestId('act-remove-light-photo'));
    fireEvent.click(screen.getByTestId('act-confirm'));
    await waitFor(() => expect(screen.queryByTestId('light-earlier')).toBeNull());
    expect(await core.store.list(paths.observations(UID))).toHaveLength(0);
    expect(core.photos.removed).toEqual([`${UID}_4`]);
  });
});
