// Test helpers for the Shop: services on a memory store with a fixed clock, sample sellers and listings,
// and a router that renders the Shop's routes. Made-up people only.
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed, type Sink } from '../../analytics/core/gate';
import { paths } from '../../data/core/paths';
import { createLocalStore, type RefuseFn } from '../../data/core/localStore';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { City, Listing, Ms, Post, Profile, Seller } from '../../domain/types';
import { ToastProvider } from '../../ui';

export const UID = 'buyer-1';
export const BUYER_NAME = 'Tara Menon';
export const NOW: Ms = Date.UTC(2026, 11, 8, 6, 0, 0);
export const PUNE: City = { id: 'pune', name: 'Pune', state: 'Maharashtra', lat: 18.52, lng: 73.86, zone: 'deccan' };

export type Sent = { name: string; params: Record<string, unknown> };

export async function recordEvents(): Promise<Sent[]> {
  __resetForTest();
  const sent: Sent[] = [];
  const sink: Sink = { start: async () => true, send: (name: string, params: Record<string, unknown>) => void sent.push({ name, params }), stop: () => {} } as Sink;
  __setSinkForTest(sink);
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
  return sent;
}

export const resetEvents = () => __resetForTest();

export function seller(uid: string, over: Partial<Seller> = {}): Seller {
  return {
    uid,
    name: 'Kiran Plants',
    kind: 'nursery',
    cityId: 'pune',
    area: 'Aundh',
    contact: { whatsapp: '+910000000000' },
    about: 'Herbs and pots.',
    createdAt: NOW - 100_000,
    ...over,
  };
}

let n = 0;
export function listing(id: string, over: Partial<Listing> = {}): Listing {
  n++;
  return {
    id,
    seller: 'seller-1',
    sellerName: 'Kiran Plants',
    title: 'Terracotta pot',
    category: 'pot',
    pricePaise: 12000,
    unit: 'per pot',
    cityId: 'pune',
    fulfil: 'pickup',
    note: '',
    status: 'active',
    hidden: false,
    createdAt: NOW - 1000 * n,
    updatedAt: NOW - 1000 * n,
    ...over,
  };
}

export function post(id: string, by: string): Post {
  return { id, by, byName: 'Dev Arora', text: 'My new pot.', plantIds: [], hidden: false, createdAt: NOW - 5000 };
}

export async function makeShop(opts: {
  listings?: Listing[];
  sellers?: Seller[];
  posts?: Post[];
  city?: City | null;
  refuse?: RefuseFn;
  uid?: string;
  demo?: boolean;
}): Promise<CoreServices> {
  const uid = opts.uid ?? UID;
  const store = createLocalStore({ persist: false, refuse: opts.refuse });
  const core = createLocalServices({ store, user: { uid, displayName: BUYER_NAME }, clock: { now: () => NOW }, demo: opts.demo });
  const profile: Profile = { uid, displayName: BUYER_NAME, city: opts.city === undefined ? PUNE : opts.city, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
  await store.set(paths.user(uid), profile);
  for (const s of opts.sellers ?? [seller('seller-1')]) await store.set(paths.seller(s.uid), s);
  for (const l of opts.listings ?? []) await store.put(paths.listings, l);
  for (const p of opts.posts ?? []) await store.put(paths.posts, p);
  return core;
}

/** Shows the current address, so tests can read where a link went. */
function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

export function Harness({ core, at, children }: { core: CoreServices; at: string; children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={[at]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          {children}
          <Where />
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}

export function routes(shop: ReactNode, listingPage: ReactNode, other?: ReactNode) {
  return (
    <Routes>
      <Route path="/shop" element={shop} />
      <Route path="/shop/:id" element={listingPage} />
      <Route path="*" element={other ?? null} />
    </Routes>
  );
}
