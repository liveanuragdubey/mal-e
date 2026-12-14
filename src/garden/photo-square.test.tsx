// s62 (R-56): the plant page's picker asks for the square its small picture shows, a tap on the photo
// opens it whole in the viewer, and Change the small picture saves a new thumb on the entry.
// Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerExtra } from '../catalog/core';
import { at, fixtureEntry, fixturePlant } from '../care/fixtures';
import { paths } from '../data/core/paths';
import type { Decoded, PhotoCodec } from '../data/core/photos';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { PlantEntry, Profile } from '../domain/types';
import { SQUARE_CHANGED, ToastProvider } from '../ui';
import { PlantScreen } from './PlantScreen';

const U = 'u-garden-sq';
const NOW = at(2026, 12, 14);
const OLD_THUMB = 'data:image/jpeg;base64,AA';

// The test codec: a "photo" is the text "WxH"; the encoder's bytes record the crop it was asked for.
const codec: PhotoCodec = {
  async decode(blob) {
    const m = /^(\d+)x(\d+)$/.exec(await blob.text());
    if (!m) throw new Error('cannot decode');
    return { width: Number(m[1]), height: Number(m[2]), source: null } satisfies Decoded;
  },
  async encode(_src, w, hgt, _q, crop) {
    return new Blob([crop ? `${crop.sx},${crop.sy},${crop.sw}` : `${w}x${hgt}`], { type: 'image/jpeg' });
  },
};

beforeAll(() => registerExtra([fixturePlant()]));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function setup(withPhoto: boolean): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: U, displayName: 'Asha Test' }, clock: { now: () => NOW }, codec });
  await core.store.set(paths.user(U), { uid: U, displayName: 'Asha Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW } satisfies Profile);
  if (withPhoto) {
    await core.store.put(paths.photos, { id: `${U}_0`, owner: U, kind: 'plant', visibility: 'private', bytes: new TextEncoder().encode('600x1200'), w: 600, h: 1200, createdAt: NOW });
  }
  await core.store.put(paths.plants(U), fixtureEntry({ id: 'p1', createdAt: NOW, updatedAt: NOW, ...(withPhoto ? { photoId: `${U}_0`, thumb: OLD_THUMB } : {}) }));
  return core;
}

function show(core: CoreServices) {
  render(
    h(MemoryRouter, { initialEntries: ['/garden/plant/p1'] },
      h(ServicesProvider, { core },
        h(ToastProvider, null, h(Routes, null, h(Route, { path: '/garden/plant/:id', element: h(PlantScreen) }))))),
  );
}

const entry = async (core: CoreServices) => (await core.store.get<PlantEntry>(`${paths.plants(U)}/p1`))!;
const b64 = (s: string) => 'data:image/jpeg;base64,' + btoa(s);

describe('the plant photo picker asks for the square (s62)', () => {
  it('Add a photo opens the chooser; Use this square saves with that square', async () => {
    const core = await setup(false);
    const replace = vi.spyOn(core.photos as { replace: (...a: unknown[]) => unknown }, 'replace');
    show(core);
    fireEvent.click(await screen.findByTestId('act-set-photo'));
    fireEvent.change(await screen.findByTestId('input-library-plant-photo'), { target: { files: [new File(['600x1200'], 'tall.jpg', { type: 'image/jpeg' })] } });
    // Nothing is saved until the square is chosen.
    await screen.findByTestId('sheet-square');
    expect(replace).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('input-square-size'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(await screen.findByText('Photo saved.')).toBeTruthy();
    expect(replace).toHaveBeenCalledWith(undefined, expect.objectContaining({ kind: 'plant', square: expect.objectContaining({ size: 0.5 }) }));
    const e = await entry(core);
    expect(e.photoId).toBe(`${U}_0`);
    // The half-size square around the centre of the 600 x 1200 photo: 300 px from (150, 300).
    expect(e.thumb).toBe(b64('150,300,300'));
  });

  it('closing the chooser cancels the pick: nothing is saved', async () => {
    const core = await setup(false);
    const save = vi.spyOn(core.photos as { replace: (...a: unknown[]) => unknown }, 'replace');
    show(core);
    fireEvent.click(await screen.findByTestId('act-set-photo'));
    fireEvent.change(await screen.findByTestId('input-library-plant-photo'), { target: { files: [new File(['600x1200'], 'tall.jpg', { type: 'image/jpeg' })] } });
    await screen.findByTestId('sheet-square');
    fireEvent.click(screen.getByTestId('act-close-square'));
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(save).not.toHaveBeenCalled();
    expect((await entry(core)).photoId).toBeUndefined();
  });
});

describe('the plant photo in the viewer (s62)', () => {
  it('a plant with no photo has nothing to open', async () => {
    const core = await setup(false);
    show(core);
    await screen.findByTestId('plant-head');
    expect(screen.queryByTestId('act-open-plant-photo')).toBeNull();
  });

  it('a tap on the photo opens it whole from photos.url; Escape and Close close it', async () => {
    const core = await setup(true);
    const url = vi.spyOn(core.photos, 'url');
    show(core);
    fireEvent.click(await screen.findByTestId('act-open-plant-photo'));
    expect(await screen.findByTestId('photo-viewer')).toBeTruthy();
    const img = (await screen.findByTestId('photo-viewer-img')) as HTMLImageElement;
    expect(url).toHaveBeenCalledWith(`${U}_0`);
    expect(img.getAttribute('src')).toBe(await core.photos.url(`${U}_0`));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull());
    fireEvent.click(screen.getByTestId('act-open-plant-photo'));
    fireEvent.click(await screen.findByTestId('act-close-photo'));
    await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull());
  });

  it('Change the small picture saves a new thumb on the entry and leaves the photo as it is', async () => {
    const core = await setup(true);
    const rethumb = vi.spyOn(core.photos, 'rethumb' as never) as unknown as ReturnType<typeof vi.fn>;
    const save = vi.spyOn(core.photos, 'save');
    show(core);
    fireEvent.click(await screen.findByTestId('act-open-plant-photo'));
    await screen.findByTestId('photo-viewer-img');
    fireEvent.click(screen.getByTestId('act-change-square'));
    await screen.findByTestId('sheet-square');
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(await screen.findByText(SQUARE_CHANGED, { exact: false })).toBeTruthy();
    expect(rethumb).toHaveBeenCalledWith(`${U}_0`, expect.objectContaining({ size: 1 }));
    const e = await entry(core);
    // The chooser saw no image size in jsdom, so it handed back the top-left full square; the codec
    // records the crop: the 600 px square from the top of the 600 x 1200 photo.
    expect(e.thumb).toBe(b64('0,0,600'));
    expect(e.thumb).not.toBe(OLD_THUMB);
    expect(e.photoId).toBe(`${U}_0`);
    expect(save).not.toHaveBeenCalled();
    // The viewer stays open, the chooser closed.
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    expect(screen.getByTestId('photo-viewer')).toBeTruthy();
  });
});
