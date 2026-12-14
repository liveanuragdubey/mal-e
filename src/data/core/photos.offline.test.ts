// s36 (data-6): at 60 photos, Change photo on a plant page replaces the photo through Photos.replace.
// The Firestore-backed checks (no connection, a weak connection) are in
// src/data/firebase/firestoreStore.test.ts, because src/data/core must not import src/data/firebase.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement as h } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerExtra } from '../../catalog/core';
import { at, fixtureEntry, fixturePlant } from '../../care/fixtures';
import type { PlantEntry, Profile } from '../../domain/types';
import { PlantScreen } from '../../garden/PlantScreen';
import { ToastProvider } from '../../ui';
import { paths } from './paths';
import type { Decoded, PhotoCodec } from './photos';
import { createLocalServices, ServicesProvider } from './services';

const U = 'u';
const NOW = at(2026, 12, 7);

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

const photoDoc = (n: number, kind: 'plan' | 'plant' = 'plant') => ({
  id: `${U}_${n}`, owner: U, kind, visibility: 'private' as const, bytes: new Uint8Array([n + 1]), w: 1, h: 1, createdAt: 1,
});

beforeAll(() => registerExtra([fixturePlant()]));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('A plant photo at 60 photos (data-6)', () => {
  it("Change photo on the plant page replaces the plant's photo through Photos.replace", async () => {
    const core = createLocalServices({ user: { uid: U, displayName: 'Ravi Test' }, clock: { now: () => NOW }, codec });
    const { store } = core;
    await store.set(paths.user(U), { uid: U, displayName: 'Ravi Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW } satisfies Profile);
    for (let n = 0; n < 60; n++) await store.put(paths.photos, photoDoc(n, n === 0 ? 'plan' : 'plant'));
    await store.put(paths.plants(U), fixtureEntry({ id: 'p1', createdAt: NOW, updatedAt: NOW, photoId: `${U}_7`, thumb: 'data:image/jpeg;base64,AA' }));
    const replace = vi.spyOn(core.photos as { replace: (...a: unknown[]) => unknown }, 'replace');
    render(
      h(MemoryRouter, { initialEntries: ['/garden/plant/p1'] },
        h(ServicesProvider, { core },
          h(ToastProvider, null,
            h(Routes, null, h(Route, { path: '/garden/plant/:id', element: h(PlantScreen) }))))),
    );
    fireEvent.click(await screen.findByTestId('act-set-photo'));
    fireEvent.change(await screen.findByTestId('input-library-plant-photo'), { target: { files: [new File(['800x600'], 'leaf.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(await screen.findByTestId('act-use-square'));
    expect(await screen.findByText('Photo saved.')).toBeTruthy();
    expect(replace).toHaveBeenCalledWith(`${U}_7`, expect.objectContaining({ kind: 'plant', visibility: 'private' }));
    const entry = await store.get<PlantEntry>(`${paths.plants(U)}/p1`);
    expect(entry?.photoId).toBe(`${U}_7`);
    expect(entry?.thumb).not.toBe('data:image/jpeg;base64,AA');
    expect(await store.get(paths.photo(`${U}_7`))).toMatchObject({ createdAt: NOW, w: 800, h: 600 });
    expect(await store.count(paths.photos, { where: [['owner', '==', U]] })).toBe(60);
  });
});
