// s45 (data-r2-2): a record lets go of a photo before the photo is deleted. A freed slot is taken by
// the next photo saved anywhere, so a record left naming it would show, and a later Remove would delete,
// somebody else's picture. Every test runs over createLocalServices with one store that logs, in order,
// the photo removals and what the record said at that moment.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement as h } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { registerExtra } from '../../catalog/core';
import { at, fixtureEntry, fixturePlant } from '../../care/fixtures';
import { LIMITS } from '../../config/app';
import type { HealthRecord, LightObs, Photo, PlantEntry, Profile } from '../../domain/types';
import { PlantScreen } from '../../garden/PlantScreen';
import { removeLightPhoto } from '../../light/ui/actions';
import { setPlanPhoto } from '../../plan/actions';
import { ToastProvider } from '../../ui';
import { removeHealth } from '../../vision/records';
import { createLocalStore } from './localStore';
import { paths } from './paths';
import { PhotoOldGone, replacePhoto, type Decoded, type PhotoCodec, type Repoint } from './photos';
import { createLocalServices, ServicesProvider } from './services';
import { StoreError, type Store } from './store';

const U = 'u';
const NOW = at(2026, 12, 7);
const CAP = LIMITS.photosPerUser;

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

const photoDoc = (n: number, kind: Photo['kind'] = 'plant'): Photo => ({
  id: `${U}_${n}`, owner: U, kind, visibility: 'private', bytes: new Uint8Array([n + 1]), w: 1, h: 1, createdAt: 1,
});

const profile = (planPhotoId?: string): Profile => ({
  uid: U, displayName: 'Meera Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW, ...(planPhotoId ? { planPhotoId } : {}),
});

type Hooks = {
  /** Called before each photo removal reaches the store; its answer goes in the log. */
  onPhotoRemove?: (id: string) => Promise<string>;
  /** Return an error to refuse a remove at this path. */
  failRemove?: (path: string) => Error | null;
  /** Return an error to refuse a put into this collection. */
  failPut?: (col: string, id: string) => Error | null;
};

/** Local services whose one store logs every photo put and remove and can refuse chosen writes. */
function setup(hooks: Hooks = {}) {
  const base = createLocalStore({ persist: false });
  const log: string[] = [];
  const store: Store = {
    ...base,
    put: async (col, doc, o) => {
      const err = hooks.failPut?.(col, doc.id);
      if (err) throw err;
      if (col === paths.photos) log.push(`put ${doc.id}`);
      return base.put(col, doc, o);
    },
    remove: async (path, o) => {
      const err = hooks.failRemove?.(path);
      if (err) throw err;
      if (path.startsWith(`${paths.photos}/`)) {
        const id = path.slice(paths.photos.length + 1);
        log.push(`remove ${id}${hooks.onPhotoRemove ? ` (${await hooks.onPhotoRemove(id)})` : ''}`);
      } else {
        log.push(`remove ${path}`);
      }
      return base.remove(path, o);
    },
  };
  const core = createLocalServices({ store, user: { uid: U, displayName: 'Meera Test' }, clock: { now: () => NOW }, codec });
  const fill = async (n: number, kinds: Record<number, Photo['kind']> = {}) => {
    for (let i = 0; i < n; i++) await base.put(paths.photos, photoDoc(i, kinds[i] ?? 'plant'));
  };
  const held = () => base.count(paths.photos, { where: [['owner', '==', U]] });
  return { base, store, core, log, fill, held, services: { store, uid: U as string | null, clock: { now: () => NOW }, photos: core.photos } };
}

const planOf = async (s: Store) => (await s.get<Profile>(paths.user(U)))?.planPhotoId ?? 'none';

beforeAll(() => registerExtra([fixturePlant()]));
afterEach(cleanup);

describe('Floor plan (data-r2-2, part 1)', () => {
  it('below the cap the profile already points at the new picture when photos/u_0 is removed', async () => {
    const t = setup({ onPhotoRemove: async () => `plan ${await planOf(t.base)}` });
    await t.fill(5, { 0: 'plan' });
    await t.base.set(paths.user(U), profile(`${U}_0`));
    const id = await setPlanPhoto(t.services, image());
    expect(id).toBe(`${U}_5`);
    expect(t.log).toEqual([`put ${U}_5`, `remove ${U}_0 (plan ${U}_5)`]);
    expect(await t.base.get(paths.photo(`${U}_0`))).toBeNull();
    expect(await planOf(t.base)).toBe(`${U}_5`);
  });

  it('when the profile cannot be re-pointed, the new picture goes again and the old one stays named', async () => {
    const t = setup();
    await t.fill(5, { 0: 'plan' });
    await t.base.set(paths.user(U), profile(`${U}_0`));
    const refusing = { ...t.services, store: { ...t.store, patch: () => Promise.reject(new StoreError('unavailable')) } };
    await expect(setPlanPhoto(refusing, image())).rejects.toMatchObject({ code: 'unavailable' });
    expect(t.log).toEqual([`put ${U}_5`, `remove ${U}_5`]);
    expect(await t.base.get(paths.photo(`${U}_0`))).toMatchObject({ kind: 'plan' });
    expect(await planOf(t.base)).toBe(`${U}_0`);
    expect(await t.held()).toBe(5);
  });

  it('at the cap the profile lets go of the old picture before it is removed, then points at the new one', async () => {
    const t = setup({ onPhotoRemove: async () => `plan ${await planOf(t.base)}` });
    await t.fill(CAP, { 0: 'plan' });
    await t.base.set(paths.user(U), profile(`${U}_0`));
    const id = await setPlanPhoto(t.services, image());
    expect(id).toBe(`${U}_0`);
    expect(t.log).toEqual([`remove ${U}_0 (plan none)`, `put ${U}_0`]);
    expect(await planOf(t.base)).toBe(`${U}_0`);
    expect(await t.base.get(paths.photo(`${U}_0`))).toMatchObject({ kind: 'plan', createdAt: NOW });
  });

  it('at the cap a failed save leaves no pointer: the next photo takes the freed slot and the profile does not name it', async () => {
    let removed = false;
    const t = setup({
      onPhotoRemove: async () => ((removed = true), `plan ${await planOf(t.base)}`),
      failPut: (col) => (col === paths.photos && removed ? Object.assign(new Error('lost'), { code: 'deadline-exceeded' }) : null),
    });
    await t.fill(CAP, { 0: 'plan' });
    await t.base.set(paths.user(U), profile(`${U}_0`));
    const err = await setPlanPhoto(t.services, image()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhotoOldGone);
    expect(t.log).toEqual([`remove ${U}_0 (plan none)`]);
    expect(await planOf(t.base)).toBe('none');
    // The connection is back; a light photo takes slot 0, and nothing points at it but its own record.
    removed = false;
    const next = await t.core.photos.save(image(), 'space', 'private');
    expect(next.photoId).toBe(`${U}_0`);
    expect(await planOf(t.base)).toBe('none');
  });
});

describe('Plant photo on the plant screen (data-r2-2, part 1)', () => {
  async function changePhoto(t: ReturnType<typeof setup>) {
    render(
      h(MemoryRouter, { initialEntries: ['/garden/plant/p1'] },
        h(ServicesProvider, { core: t.core },
          h(ToastProvider, null,
            h(Routes, null, h(Route, { path: '/garden/plant/:id', element: h(PlantScreen) }))))),
    );
    fireEvent.click(await screen.findByTestId('act-set-photo'));
    fireEvent.change(await screen.findByTestId('input-library-plant-photo'), { target: { files: [new File(['800x600'], 'leaf.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(await screen.findByTestId('act-use-square'));
  }
  const entryPhoto = async (s: Store) => (await s.get<PlantEntry>(`${paths.plants(U)}/p1`))?.photoId ?? 'none';

  it('below the cap the entry already points at the new photo when the old one is removed', async () => {
    const t = setup({ onPhotoRemove: async () => `entry ${await entryPhoto(t.base)}` });
    await t.base.set(paths.user(U), profile());
    await t.fill(10);
    await t.base.put(paths.plants(U), fixtureEntry({ id: 'p1', createdAt: NOW, updatedAt: NOW, photoId: `${U}_7`, thumb: 'data:image/jpeg;base64,AA' }));
    await changePhoto(t);
    expect(await screen.findByText('Photo saved.')).toBeTruthy();
    expect(t.log).toEqual([`put ${U}_10`, `remove ${U}_7 (entry ${U}_10)`]);
    const entry = await t.base.get<PlantEntry>(`${paths.plants(U)}/p1`);
    expect(entry?.photoId).toBe(`${U}_10`);
    expect(entry?.thumb).not.toBe('data:image/jpeg;base64,AA');
  });

  it('at the cap the entry names no photo while the old one is removed, then the new one', async () => {
    const t = setup({ onPhotoRemove: async () => `entry ${await entryPhoto(t.base)}` });
    await t.base.set(paths.user(U), profile());
    await t.fill(CAP);
    await t.base.put(paths.plants(U), fixtureEntry({ id: 'p1', createdAt: NOW, updatedAt: NOW, photoId: `${U}_7`, thumb: 'data:image/jpeg;base64,AA' }));
    await changePhoto(t);
    expect(await screen.findByText('Photo saved.')).toBeTruthy();
    expect(t.log).toEqual([`remove ${U}_7 (entry none)`, `put ${U}_7`]);
    expect(await entryPhoto(t.base)).toBe(`${U}_7`);
    expect(await t.held()).toBe(CAP);
  });
});

describe('Light photos and saved checks (data-r2-2, part 2)', () => {
  const obsPath = (id: string) => `${paths.observations(U)}/${id}`;
  const recPath = (id: string) => `${paths.health(U)}/${id}`;

  it('removeLightPhoto: the observation goes first, then its photo', async () => {
    const t = setup();
    await t.fill(4, { 3: 'space' });
    await t.base.put(paths.observations(U), { id: 'o1', spaceId: 's1', at: NOW, mark: 'direct', photoId: `${U}_3` } satisfies LightObs);
    await removeLightPhoto(t.services, { id: 'o1', spaceId: 's1', at: NOW, mark: 'direct', photoId: `${U}_3` });
    expect(t.log).toEqual([`remove ${obsPath('o1')}`, `remove ${U}_3`]);
    expect(await t.held()).toBe(3);
  });

  it('removeLightPhoto with the observation removal failing leaves the photo, and a later save does not take its slot', async () => {
    const t = setup({ failRemove: (path) => (path.startsWith(paths.observations(U)) ? new StoreError('unavailable') : null) });
    await t.fill(4, { 3: 'space' });
    const obs: LightObs = { id: 'o1', spaceId: 's1', at: NOW, mark: 'direct', photoId: `${U}_3` };
    await t.base.put(paths.observations(U), obs);
    await t.base.remove(paths.photo(`${U}_1`)); // a free slot below the light photo's
    await expect(removeLightPhoto(t.services, obs)).rejects.toMatchObject({ code: 'unavailable' });
    expect(t.log).toEqual([]);
    const next = await t.core.photos.save(image(), 'plant', 'private');
    expect(next.photoId).toBe(`${U}_1`);
    const kept = await t.base.get<LightObs>(obsPath('o1'));
    expect(kept?.photoId).toBe(`${U}_3`);
    expect(await t.base.get<Photo>(paths.photo(kept!.photoId!))).toMatchObject({ kind: 'space' });
  });

  it('removeLightPhoto: when the photo removal fails after the observation went, nothing names the photo', async () => {
    const t = setup({ failRemove: (path) => (path.startsWith(`${paths.photos}/`) ? new StoreError('unavailable') : null) });
    await t.fill(4, { 3: 'space' });
    const obs: LightObs = { id: 'o1', spaceId: 's1', at: NOW, mark: 'direct', photoId: `${U}_3` };
    await t.base.put(paths.observations(U), obs);
    await removeLightPhoto(t.services, obs);
    expect(await t.base.get(obsPath('o1'))).toBeNull();
    expect(await t.held()).toBe(4); // the photo waits in its slot; Delete my account clears it
  });

  it('removeHealth: the record goes first, then its photo', async () => {
    const t = setup();
    await t.fill(3, { 2: 'problem' });
    const rec = { id: 'h1', plantId: null, kind: 'identify', at: NOW, mode: 'sample', photoId: `${U}_2`, result: { isPlant: true, candidates: [], note: '' } } satisfies HealthRecord;
    await t.base.put(paths.health(U), rec);
    await removeHealth(t.services, rec);
    expect(t.log).toEqual([`remove ${recPath('h1')}`, `remove ${U}_2`]);
    expect(await t.held()).toBe(2);
  });

  it('removeHealth with the record removal failing leaves the photo, and a later save does not take its slot', async () => {
    const t = setup({ failRemove: (path) => (path.startsWith(paths.health(U)) ? new StoreError('unavailable') : null) });
    await t.fill(3, { 2: 'problem' });
    const rec = { id: 'h1', plantId: null, kind: 'identify', at: NOW, mode: 'sample', photoId: `${U}_2`, result: { isPlant: true, candidates: [], note: '' } } satisfies HealthRecord;
    await t.base.put(paths.health(U), rec);
    await t.base.remove(paths.photo(`${U}_0`));
    await expect(removeHealth(t.services, rec)).rejects.toMatchObject({ code: 'unavailable' });
    expect(t.log).toEqual([]);
    expect((await t.core.photos.save(image(), 'plant', 'private')).photoId).toBe(`${U}_0`);
    const kept = await t.base.get<HealthRecord>(recPath('h1'));
    expect(kept?.photoId).toBe(`${U}_2`);
    expect(await t.base.get<Photo>(paths.photo(kept!.photoId!))).toMatchObject({ kind: 'problem' });
  });
});

describe('replace and replacePhoto with a re-point step', () => {
  it('at the cap replace clears the pointer, removes the old photo, saves, then re-points', async () => {
    const steps: string[] = [];
    const t = setup({ onPhotoRemove: async () => 'remove' });
    await t.fill(CAP);
    const repoint: Repoint = async (saved) => void steps.push(saved ? `point ${saved.photoId}` : 'clear');
    const origPut = t.store.put;
    t.store.put = async (col, doc, o) => (col === paths.photos && steps.push(`put ${doc.id}`), origPut(col, doc, o));
    const origRemove = t.store.remove;
    t.store.remove = async (path, o) => (steps.push(`remove ${path}`), origRemove(path, o));
    const saved = await replacePhoto(t.core.photos, `${U}_9`, { file: image(), kind: 'plant', visibility: 'private' }, repoint);
    expect(saved.photoId).toBe(`${U}_9`);
    expect(steps).toEqual(['clear', `remove ${paths.photo(`${U}_9`)}`, `put ${U}_9`, `point ${U}_9`]);
  });

  it('at the cap a pointer that cannot be cleared stops the replace before anything is removed', async () => {
    const t = setup();
    await t.fill(CAP);
    const repoint: Repoint = async (saved) => {
      if (!saved) throw new StoreError('unavailable');
    };
    await expect(replacePhoto(t.core.photos, `${U}_9`, { file: image(), kind: 'plant', visibility: 'private' }, repoint)).rejects.toMatchObject({ code: 'unavailable' });
    expect(t.log).toEqual([]);
    expect(await t.held()).toBe(CAP);
  });

  it('Photos without replace save, re-point, then remove the old photo', async () => {
    const order: string[] = [];
    const bare = {
      save: async () => (order.push('save'), { photoId: 'new', thumb: 't' }),
      remove: async (id: string) => void order.push(`remove ${id}`),
    };
    await replacePhoto(bare, 'old', { file: image(), kind: 'plant', visibility: 'private' }, async (s) => void order.push(`point ${s?.photoId}`));
    expect(order).toEqual(['save', 'point new', 'remove old']);
  });

  it('a replace that ignores the step still gets the record pointed once it returns', async () => {
    const order: string[] = [];
    const legacy = {
      save: async () => ({ photoId: 'x', thumb: 't' }),
      remove: async () => undefined,
      replace: async () => (order.push('replace'), { photoId: 'new', thumb: 't' }),
    };
    await replacePhoto(legacy, 'old', { file: image(), kind: 'plant', visibility: 'private' }, async (s) => void order.push(`point ${s?.photoId}`));
    expect(order).toEqual(['replace', 'point new']);
  });
});
