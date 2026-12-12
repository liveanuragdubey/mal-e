// Test helpers for the light screens: services on a memory store with a fixed clock, a fake photo store
// and a recording analytics sink. Only tests import this file.
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed } from '../../analytics/core/gate';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Photos } from '../../data/core/store';
import type { City, Ms, Profile } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { SpaceScreen } from './SpaceScreen';

export const UID = 'u-light-1';
export const DELHI: City = { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' };

export type Sent = { name: string; params: Record<string, unknown> };

/** Turns analytics on with a recording sink; await it before firing events. */
export async function recordEvents(): Promise<Sent[]> {
  __resetForTest();
  const sent: Sent[] = [];
  __setSinkForTest({ start: async () => true, send: (name, params) => void sent.push({ name, params }), stop: () => {} });
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
  return sent;
}

export const resetEvents = () => __resetForTest();

/** A photo store that keeps nothing: each save hands back the next slot and a tiny thumbnail. */
export function fakePhotos(): Photos & { saved: string[]; removed: string[] } {
  const saved: string[] = [];
  const removed: string[] = [];
  return {
    saved,
    removed,
    async save() {
      const photoId = `${UID}_${saved.length}`;
      saved.push(photoId);
      return { photoId, thumb: 'data:image/jpeg;base64,AAAA' };
    },
    async url() {
      return '';
    },
    async remove(id: string) {
      removed.push(id);
    },
    async forVision() {
      return { mediaType: 'image/jpeg' as const, data: '' };
    },
  };
}

/** A photo store that writes a Photo document per save, so tests can count a person's photos in the store. */
export function storePhotos(core: CoreServices): Photos & { saved: string[]; removed: string[] } {
  const saved: string[] = [];
  const removed: string[] = [];
  return {
    saved,
    removed,
    async save(_file, kind, visibility) {
      const photoId = `${UID}_${saved.length}`;
      await core.store.put(paths.photos, { id: photoId, owner: UID, kind, visibility, bytes: new Uint8Array([1]), w: 10, h: 10, createdAt: 0 });
      saved.push(photoId);
      return { photoId, thumb: 'data:image/jpeg;base64,AAAA' };
    },
    async url() {
      return '';
    },
    async remove(id: string) {
      removed.push(id);
      await core.store.remove(paths.photo(id));
    },
    async forVision() {
      return { mediaType: 'image/jpeg' as const, data: '' };
    },
  };
}

export type Clock = { t: Ms };

export async function makeServices(clock: Clock, city: City | null = DELHI): Promise<CoreServices & { photos: ReturnType<typeof fakePhotos> }> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Kavya Test' }, clock: { now: () => clock.t } });
  const profile: Profile = { uid: UID, displayName: 'Kavya Test', city, consentAt: clock.t, analyticsOn: true, isSeller: false, createdAt: clock.t };
  await core.store.set(paths.user(UID), profile);
  return { ...core, photos: fakePhotos() };
}

export function Wrap({ core, children, path = '/', entries }: { core: CoreServices; children: ReactNode; path?: string; entries?: string[] }) {
  const list = entries ?? [path];
  return (
    <MemoryRouter initialEntries={list} initialIndex={list.length - 1}>
      <ServicesProvider core={core}>
        <ToastProvider>{children}</ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}

/** The current address, for tests that follow Back. */
export function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

/**
 * The space screen with stand-ins for the screens it leads to. `entries` is the history (the last one
 * is open), so a test can say where the person came from; `path` alone opens with no history.
 */
export function SpaceRoutes({ core, path, entries }: { core: CoreServices; path?: string; entries?: string[] }) {
  return (
    <Wrap core={core} path={path} entries={entries}>
      <Routes>
        <Route path="/space/:id" element={<SpaceScreen />} />
        <Route path="/garden" element={<p>Garden</p>} />
        <Route path="/garden/plan" element={<p>Floor plan</p>} />
        <Route path="/plants" element={<p>Plants tab</p>} />
      </Routes>
      <Where />
    </Wrap>
  );
}
