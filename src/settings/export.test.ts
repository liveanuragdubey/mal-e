// s36 (data-4): the export reads what the server holds. A read that answers from this phone's cache
// refuses the export, so no partial file is handed over as complete.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import type * as FS from 'firebase/firestore';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeAdj } from '../care/engine';
import { createLocalAuth } from '../data/core/localAuth';
import { createLocalStore } from '../data/core/localStore';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider } from '../data/core/services';
import type { Store } from '../data/core/store';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from '../data/firebase/fakeFirestore';
import { createFirestoreStore, type FirestoreApi } from '../data/firebase/firestoreStore';
import type { Profile } from '../domain/types';
import { buildExport, EXPORT_NEEDS_CONNECTION, ExportNeedsConnection } from './export';
import { SettingsScreen } from './SettingsScreen';

const U = 'u-meera-test';
const NOW = Date.UTC(2026, 11, 7, 6, 0, 0);
const user = { uid: U, displayName: 'Meera Test' };
const clock = { now: () => NOW };
const auth = () => createLocalAuth({ user, persistKey: null });
const profile: Profile = { uid: U, displayName: 'Meera Test', city: null, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
const PACKED = writeAdj({ summer: 1, monsoon: -1, autumn: 0, winter: 2 });

async function seed(store: Store) {
  await store.set(paths.user(U), profile);
  await store.set(paths.member(U), { code: 'TEST01', joinedAt: NOW });
  await store.put(paths.plants(U), { id: 'pl1', catalogId: 'money-plant', status: 'have', spaceId: null, waterAdjDays: PACKED, createdAt: NOW, updatedAt: NOW });
  await store.put(paths.photos, { id: `${U}_0`, owner: U, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1, 2, 3, 4]), w: 1, h: 1, createdAt: NOW });
}

/** The Firestore adapter over the stand-in, seeded while online. */
async function firestore(api?: (fake: ReturnType<typeof createFakeFirestore>) => unknown) {
  const fake = createFakeFirestore();
  const store = createFirestoreStore((api ? api(fake) : fake.api) as FirestoreApi, fake.db as unknown as FS.Firestore, { uid: () => U, online: () => true });
  await seed(store);
  return { fake, store };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Export reads the server (data-4)', () => {
  it('online, the file holds the server photos and the plants with their season adjustments decoded', async () => {
    const { fake, store } = await firestore();
    const data = await buildExport({ store, auth: auth(), clock, uid: U });
    expect(data.skipped).toEqual([]);
    expect(data.profile).toMatchObject({ uid: U });
    expect(data.photos.map((p) => [p.id, p.base64])).toEqual([[`${U}_0`, 'AQIDBA==']]);
    expect(data.plants).toHaveLength(1);
    expect(data.plants[0]).toMatchObject({ waterAdjDays: PACKED, waterAdjBySeason: { summer: 1, monsoon: -1, autumn: 0, winter: 2 } });
    // Every document read went to the server.
    const fns = new Set(fake.calls.map((c) => c.fn));
    expect(fns.has('getDocFromServer') && fns.has('getDocsFromServer')).toBe(true);
    expect(fns.has('getDoc') || fns.has('getDocs')).toBe(false);
  });

  it('an older flat adjustment is read the same for every season', async () => {
    const store = createLocalStore({ persist: false });
    await seed(store);
    await store.patch(`${paths.plants(U)}/pl1`, { waterAdjDays: -1 });
    const data = await buildExport({ store, auth: auth(), clock, uid: U });
    expect(data.plants[0]!.waterAdjBySeason).toEqual({ summer: -1, monsoon: -1, autumn: -1, winter: -1 });
  });

  it('when reads answer from the cache, the export refuses with the connection message', async () => {
    const { fake, store } = await firestore();
    fake.state.offline = true; // getDocs and getDoc now answer from the cache; *FromServer reject
    const err = await buildExport({ store, auth: auth(), clock, uid: U }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExportNeedsConnection);
    expect((err as Error).message).toBe(EXPORT_NEEDS_CONNECTION);
  });

  it('a server read that comes back marked fromCache refuses too', async () => {
    const { store } = await firestore((fake) => ({
      ...fake.api,
      getDocFromServer: async (ref: FakeDocRef) => ({ ...(await fake.api.getDoc(ref)), metadata: { fromCache: true } }),
      getDocsFromServer: async (q: FakeQuery) => ({ ...(await fake.api.getDocs(q)), metadata: { fromCache: true } }),
    }));
    await expect(buildExport({ store, auth: auth(), clock, uid: U })).rejects.toBeInstanceOf(ExportNeedsConnection);
  });

  it('a part the rules refuse is still listed in skipped (the local store ignores the server option)', async () => {
    const store = createLocalStore({ persist: false, refuse: (op, path) => op === 'read' && path === 'taps' });
    await seed(store);
    const data = await buildExport({ store, auth: auth(), clock, uid: U });
    expect(data.skipped).toEqual(['taps']);
    expect(data.photos).toHaveLength(1);
  });
});

describe('The Settings screen on a cached connection (data-4)', () => {
  it('never says Downloaded. and hands over no file', async () => {
    const { fake, store } = await firestore();
    const core = createLocalServices({ store, auth: auth(), clock });
    const create = vi.fn(() => 'blob:fake');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    render(h(MemoryRouter, null, h(ServicesProvider, { core }, h(SettingsScreen))));
    const button = await screen.findByTestId('act-export-data');
    fake.state.offline = true;
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toMatch(/connection/i));
    expect(document.body.textContent).not.toContain('Downloaded.');
    expect(click).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('Export: the messages sent as feedback (s61)', () => {
  const M1 = 'AAAAAAAAAAAAAAAAAAA1';
  const M2 = 'AAAAAAAAAAAAAAAAAAA2';
  const MO = 'BBBBBBBBBBBBBBBBBBB1';
  const message = (id: string, senderUid: string, sentAt: unknown, files: { name: string; type: string; bytes: number; chunks: number }[]) => ({
    id,
    senderUid,
    senderName: 'Meera Test',
    senderEmail: 'someone@example.com',
    senderEmailVerified: true,
    sentAt,
    subject: `Subject ${id.slice(-1)}`,
    text: `Text ${id.slice(-1)}`,
    docJson: '{"type":"doc"}',
    appVersion: '0.9.1',
    userAgent: 'TestPhone/1.0',
    files,
    schema: 1,
  });

  async function seedFeedback(store: Store) {
    // sentAt as the local store keeps it (a number) and as the Firestore adapter decodes it.
    await store.put(paths.feedback, message(M1, U, NOW - 2000, [{ name: 'leaf.jpg', type: 'image/jpeg', bytes: 5, chunks: 1 }]));
    await store.set(`${paths.feedbackFiles(M1)}/0-0`, { file: 0, chunk: 0, data: new Uint8Array([9, 9, 9, 9, 9]) });
    await store.put(paths.feedback, message(M2, U, { seconds: (NOW - 1000) / 1000, nanoseconds: 5_000_000 }, []));
    await store.put(paths.feedback, message(MO, 'u-ravi-test', NOW, [{ name: 'x.txt', type: 'text/plain', bytes: 1, chunks: 1 }]));
  }

  it('holds the person’s own messages with each file’s name, type and size, and no file bytes', async () => {
    const store = createLocalStore({ persist: false });
    await seed(store);
    await seedFeedback(store);
    const data = await buildExport({ store, auth: auth(), clock, uid: U });
    expect(data.skipped).toEqual([]);
    expect(data.version).toBe(1);
    expect([...data.feedback].sort((a, b) => a.sentAt - b.sentAt)).toEqual([
      { id: M1, sentAt: NOW - 2000, subject: 'Subject 1', text: 'Text 1', files: [{ name: 'leaf.jpg', type: 'image/jpeg', bytes: 5 }] },
      { id: M2, sentAt: NOW - 1000 + 5, subject: 'Subject 2', text: 'Text 2', files: [] },
    ]);
    const json = JSON.stringify(data.feedback);
    expect(json).not.toContain('chunks');
    expect(json).not.toContain('"data"');
    expect(json).not.toContain('base64');
    expect(json).not.toContain(MO);
  });

  it('asks the server for senderUid == the person', async () => {
    const store = createLocalStore({ persist: false });
    await seed(store);
    const lists: unknown[][] = [];
    const spied = new Proxy(store as Store, {
      get(t, k, r) {
        const v = Reflect.get(t, k, r) as unknown;
        if (typeof v !== 'function') return v;
        return (...a: unknown[]) => {
          if (k === 'list' && a[0] === paths.feedback) lists.push(a.slice(1));
          return (v as (...x: unknown[]) => unknown).apply(t, a);
        };
      },
    });
    await buildExport({ store: spied, auth: auth(), clock, uid: U });
    expect(lists).toEqual([[{ where: [['senderUid', '==', U]] }, { source: 'server' }]]);
  });

  it('a refused read adds feedback to skipped and the rest still comes out', async () => {
    const store = createLocalStore({ persist: false, refuse: (op, path) => op === 'read' && path === paths.feedback });
    await seed(store);
    const data = await buildExport({ store, auth: auth(), clock, uid: U });
    expect(data.skipped).toEqual(['feedback']);
    expect(data.feedback).toEqual([]);
    expect(data.photos).toHaveLength(1);
  });

  it('through the Firestore adapter online it reads from the server and finds nothing missing', async () => {
    const { store } = await firestore();
    const data = await buildExport({ store, auth: auth(), clock, uid: U });
    expect(data.feedback).toEqual([]);
    expect(data.skipped).toEqual([]);
  });
});
