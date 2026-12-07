// The Firestore adapter against the Firestore emulator (project demo-mal-e), with security rules
// switched off for this suite: the rules themselves are tested in tests-rules/ (s18).
// Runs only through `npm run test:rules` (the `rules` vitest project, inside `firebase emulators:exec`,
// which sets FIRESTORE_EMULATOR_HOST). Every test writes under its own fresh collection names, so the
// suite neither clears nor disturbs data that other suites in the same project wrote.

import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import * as firestore from 'firebase/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runStoreContract } from '../src/data/core/store.contract';
import { createFirestoreStore } from '../src/data/firebase/firestoreStore';

let env: RulesTestEnvironment | null = null;
let db: firestore.Firestore | null = null;
let release: (() => void) | null = null;
let held: Promise<void> | null = null;

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-mal-e' });
  // withSecurityRulesDisabled cleans its context up when the callback ends, so the callback stays open
  // until afterAll and hands its Firestore out to the suite.
  await new Promise<void>((ready, fail) => {
    held = env!
      .withSecurityRulesDisabled(async (ctx) => {
        const compat = ctx.firestore() as unknown as { _delegate?: firestore.Firestore };
        db = compat._delegate ?? (compat as unknown as firestore.Firestore);
        ready();
        await new Promise<void>((r) => (release = r));
      })
      .catch((e: unknown) => {
        fail(e);
      });
  });
});

afterAll(async () => {
  release?.();
  await held;
  await env?.cleanup();
});

function makeStore() {
  if (!db) throw new Error('The emulator Firestore is not ready');
  return createFirestoreStore(firestore, db);
}

runStoreContract(makeStore, 'firestore adapter on the emulator');

describe('Firestore adapter on the emulator: adapter-only behaviour', () => {
  const col = (name: string) => `adapter${Date.now().toString(36)}_${name}`;

  it('photo bytes round-trip as the same bytes', async () => {
    const store = makeStore();
    const c = col('photos');
    const bytes = new Uint8Array(4096).map((_, i) => (i * 31) % 256);
    await store.put(c, { id: 'asha_0', owner: 'asha', kind: 'plant', visibility: 'private', bytes, w: 64, h: 64, createdAt: 1 });
    const got = await store.get<{ bytes: Uint8Array }>(`${c}/asha_0`);
    expect(got?.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(got!.bytes)).toEqual(Array.from(bytes));
  });

  it('count is a server count, with in (30 values) next to ==', async () => {
    const store = makeStore();
    const c = col('slots');
    for (let n = 0; n < 4; n++) await store.put(c, { id: `meera_${n}`, owner: 'meera', slot: n });
    await store.put(c, { id: 'kabir_0', owner: 'kabir', slot: 0 });
    const slots = Array.from({ length: 30 }, (_, i) => i);
    expect(await store.count(c, { where: [['owner', '==', 'meera'], ['slot', 'in', slots]] })).toBe(4);
  });

  it('undefined fields are left out on put and removed on patch', async () => {
    const store = makeStore();
    const c = col('plants');
    await store.put(c, { id: 'p1', nickname: undefined, potCm: 20, heightCm: 30 });
    expect(await store.get(`${c}/p1`)).toEqual({ id: 'p1', potCm: 20, heightCm: 30 });
    await store.patch(`${c}/p1`, { potCm: undefined, heightCm: 35 });
    expect(await store.get(`${c}/p1`)).toEqual({ id: 'p1', heightCm: 35 });
  });

  it('watchDoc gives null for a missing document, then the document', async () => {
    const store = makeStore();
    const path = `${col('users')}/u1`;
    const seen: unknown[] = [];
    const off = store.watchDoc<{ n: number }>(path, (d) => seen.push(d));
    const until = Date.now() + 4000;
    while (seen.length < 1 && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
    await store.set(path, { n: 1 });
    while (!seen.some((d) => d !== null) && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
    off();
    expect(seen[0]).toBeNull();
    expect(seen[seen.length - 1]).toEqual({ n: 1 });
  });
});
