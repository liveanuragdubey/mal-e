// Test helpers for photo help: services on a memory store with a fixed clock and a token, a fake photo
// store, a scripted fetch and a recording analytics sink. Only tests import this file.
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed } from '../analytics/core/gate';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { Photos } from '../data/core/store';
import type { City, Ms, PlantEntry, Profile } from '../domain/types';
import { ToastProvider } from '../ui';
import { PhotoHelpScreen, type PhotoHelpOptions } from './PhotoHelpScreen';

export const UID = 'u-vision-1';
export const NOW: Ms = new Date(2026, 11, 7, 10, 0).getTime();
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

export function fakePhotos(): Photos & { saved: string[]; forVisionCalls: number } {
  const out = {
    saved: [] as string[],
    forVisionCalls: 0,
    async save() {
      const photoId = `${UID}_${out.saved.length}`;
      out.saved.push(photoId);
      return { photoId, thumb: 'data:image/jpeg;base64,AAAA' };
    },
    async url() {
      return '';
    },
    async remove() {},
    async forVision() {
      out.forVisionCalls++;
      return { mediaType: 'image/jpeg' as const, data: 'QUJD' };
    },
  };
  return out;
}

export type TestServices = CoreServices & { photos: ReturnType<typeof fakePhotos> };

export async function makeServices(opts: { demo?: boolean; city?: City | null } = {}): Promise<TestServices> {
  const core = createLocalServices({ demo: opts.demo ?? false, user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Meera Test', city: opts.city === undefined ? DELHI : opts.city, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
  await core.store.set(paths.user(UID), profile);
  const auth = { ...core.auth, idToken: async () => 'test-token' };
  return { ...core, auth, photos: fakePhotos() };
}

export async function addPlant(s: CoreServices, id: string, catalogId: string | null, nickname?: string): Promise<PlantEntry> {
  const e: PlantEntry = { id, catalogId, status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW };
  if (nickname) e.nickname = nickname;
  if (!catalogId) e.customName = 'Mystery fern';
  await s.store.put(paths.plants(UID), e);
  return e;
}

export type Call = { url: string; init: RequestInit };

/** A fetch that answers each call with the next scripted reply; an Error rejects like a dropped connection. */
export function scriptedFetch(replies: ({ status: number; body: unknown } | Error)[]): typeof fetch & { calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = replies.shift() ?? { status: 500, body: {} };
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch & { calls: Call[] };
  f.calls = calls;
  return f;
}

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

export function PhotoRoutes({ core, path = '/photo', options, extra }: { core: CoreServices; path?: string; options?: PhotoHelpOptions; extra?: ReactNode }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/photo" element={<PhotoHelpScreen options={options} />} />
            <Route path="*" element={<Where />} />
          </Routes>
          {extra}
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}

export const photoFile = (size = 10) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
