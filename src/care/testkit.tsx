// Test helpers for the care screens: services on a memory store with a fixed clock, and a recording sink.
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed, type Sink } from '../analytics/core/gate';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { City, Ms, Profile } from '../domain/types';
import { ToastProvider } from '../ui';

export const UID = 'u-test-1';
export const TEST_CITY: City = { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' };

export type Sent = { name: string; params: Record<string, unknown> };

export function recordingSink(): Sink & { sent: Sent[] } {
  const s = {
    sent: [] as Sent[],
    start: async () => true,
    send: (name: string, params: Record<string, unknown>) => void s.sent.push({ name, params }),
    stop: () => {},
  };
  return s;
}

/** Turns analytics on with a recording sink; await the result before firing events. */
export async function recordEvents(): Promise<Sent[]> {
  __resetForTest();
  const sink = recordingSink();
  __setSinkForTest(sink);
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
  return sink.sent;
}

export function resetEvents(): void {
  __resetForTest();
}

/** Services on a memory store. Pass a function for a clock the test can move. */
export async function makeServices(now: Ms | (() => Ms), city: City | null = TEST_CITY): Promise<CoreServices> {
  const read = typeof now === 'function' ? now : () => now;
  const core = createLocalServices({ user: { uid: UID, displayName: 'Asha Test' }, clock: { now: read } });
  const t = read();
  const profile: Profile = { uid: UID, displayName: 'Asha Test', city, consentAt: t, analyticsOn: true, isSeller: false, createdAt: t };
  await core.store.set(paths.user(UID), profile);
  return core;
}

export function Wrap({ core, children }: { core: CoreServices; children: ReactNode }) {
  return (
    <MemoryRouter>
      <ServicesProvider core={core}>
        <ToastProvider>{children}</ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}
