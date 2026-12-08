// Shared set-up for the rules suite: the emulator environment with firestore.rules loaded, the callers,
// and sample documents. Runs only through `npm run test:rules` (the `rules` vitest project inside
// `firebase emulators:exec`, which sets FIRESTORE_EMULATOR_HOST). Made-up people only:
//   asha  - a member, the owner in most tests
//   kabir - another member
//   ravi  - a third member (a referrer in the shop tests)
//   nina  - a fourth member, uninvolved, for refusals
//   meher - signed in, no members document (a non-member)
//   zoya  - an admin with no members document
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import * as fs from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach } from 'vitest';

export { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
export { fs };

export const PROJECT = 'demo-mal-e';
export const RULES = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');

export const NAMES = {
  asha: 'Asha Rao',
  kabir: 'Kabir Sen',
  ravi: 'Ravi Iyer',
  nina: 'Nina Bose',
  meher: 'Meher Das',
  zoya: 'Zoya Khan',
} as const;
export type Who = keyof typeof NAMES;

/** A fixed instant for createdAt and at fields (6 Dec 2025, 12:00 UTC). */
export const T = 1_765_022_400_000;
/** Today's meter day, as the rules compute it. */
export const today = () => Math.floor(Date.now() / 86_400_000);

/** The modular Firestore behind a context's compat instance. */
function unwrap(x: unknown): fs.Firestore {
  const c = x as { _delegate?: fs.Firestore };
  return c._delegate ?? (x as fs.Firestore);
}

export type Suite = {
  env: () => RulesTestEnvironment;
  /** A signed-in caller with the token name from NAMES (or the name given). */
  db: (who: Who, name?: string | null) => fs.Firestore;
  /** The signed-out caller. */
  anon: () => fs.Firestore;
  /** Writes documents with the rules off. */
  seed: (docs: Record<string, object>) => Promise<void>;
  /** Reads a document with the rules off (null when missing). */
  peek: (path: string) => Promise<Record<string, unknown> | null>;
  /** Lists a collection with the rules off: the ids. */
  peekIds: (colPath: string) => Promise<string[]>;
};

/** The documents every test starts from: three invites, four members, one admin. */
export const BASE: Record<string, object> = {
  'invites/GREEN1': { active: true },
  'invites/OLD1': { active: false },
  'members/asha': { code: 'GREEN1', joinedAt: T },
  'members/kabir': { code: 'GREEN1', joinedAt: T },
  'members/ravi': { code: 'GREEN1', joinedAt: T },
  'members/nina': { code: 'GREEN1', joinedAt: T },
  'admins/zoya': {},
};

/** Registers the environment for one test file: rules loaded once, data cleared and BASE seeded before each test. */
export function useRulesSuite(extra: () => Record<string, object> = () => ({})): Suite {
  let env: RulesTestEnvironment | null = null;
  const cache = new Map<string, fs.Firestore>();

  beforeAll(async () => {
    env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: RULES } });
  });
  afterAll(async () => {
    await env?.cleanup();
  });
  beforeEach(async () => {
    await env!.clearFirestore();
    await suite.seed({ ...BASE, ...extra() });
  });

  const suite: Suite = {
    env: () => env!,
    db(who, name) {
      const token = name === undefined ? NAMES[who] : name;
      const key = `${who}|${token ?? ''}`;
      let db = cache.get(key);
      if (!db) {
        const ctx = env!.authenticatedContext(who, token === null ? {} : { name: token });
        db = unwrap(ctx.firestore());
        cache.set(key, db);
      }
      return db;
    },
    anon() {
      let db = cache.get('anon');
      if (!db) {
        db = unwrap(env!.unauthenticatedContext().firestore());
        cache.set('anon', db);
      }
      return db;
    },
    async seed(docs) {
      await env!.withSecurityRulesDisabled(async (ctx) => {
        const db = unwrap(ctx.firestore());
        for (const [path, data] of Object.entries(docs)) await fs.setDoc(fs.doc(db, path), data);
      });
    },
    async peek(path) {
      let out: Record<string, unknown> | null = null;
      await env!.withSecurityRulesDisabled(async (ctx) => {
        const snap = await fs.getDoc(fs.doc(unwrap(ctx.firestore()), path));
        out = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      });
      return out;
    },
    async peekIds(colPath) {
      let out: string[] = [];
      await env!.withSecurityRulesDisabled(async (ctx) => {
        const snap = await fs.getDocs(fs.collection(unwrap(ctx.firestore()), colPath));
        out = snap.docs.map((d) => d.id).sort();
      });
      return out;
    },
  };
  return suite;
}

// ---------- plain reads and writes ----------
export const get = (db: fs.Firestore, path: string) => fs.getDoc(fs.doc(db, path));
export const set = (db: fs.Firestore, path: string, data: object) => fs.setDoc(fs.doc(db, path), data);
export const patch = (db: fs.Firestore, path: string, data: Record<string, unknown>) => fs.updateDoc(fs.doc(db, path), data);
export const del = (db: fs.Firestore, path: string) => fs.deleteDoc(fs.doc(db, path));
export const list = (db: fs.Firestore, colPath: string, ...c: fs.QueryConstraint[]) =>
  fs.getDocs(fs.query(fs.collection(db, colPath), ...c));
export const count = (db: fs.Firestore, colPath: string, ...c: fs.QueryConstraint[]) =>
  fs.getCountFromServer(fs.query(fs.collection(db, colPath), ...c));
export const group = (db: fs.Firestore, id: string, ...c: fs.QueryConstraint[]) =>
  fs.getDocs(fs.query(fs.collectionGroup(db, id), ...c));

// ---------- sample documents, shaped as src/domain/types.ts ----------
export const profile = (uid: Who) => ({
  uid,
  displayName: NAMES[uid],
  city: { id: 'pune', name: 'Pune', state: 'Maharashtra', lat: 18.52, lng: 73.86, zone: 'deccan' },
  consentAt: T,
  analyticsOn: true,
  isSeller: false,
  createdAt: T,
});
export const space = (id: string) => ({ id, name: 'North balcony', kind: 'balcony', facing: 'N', openness: 'open', createdAt: T, updatedAt: T });
export const plant = (id: string) => ({ id, catalogId: 'tulsi', status: 'have', spaceId: 's1', waterAdjDays: 0, createdAt: T, updatedAt: T });
export const careEvent = (id: string) => ({ id, plantId: 'p1', kind: 'water', at: T });
export const observation = (id: string) => ({ id, spaceId: 's1', at: T, mark: 'direct' });
export const healthRecord = (id: string) => ({
  id,
  plantId: 'p1',
  kind: 'identify',
  at: T,
  mode: 'sample',
  result: { isPlant: true, candidates: [], note: 'A sample answer' },
});
export const stats = () => ({ have: 2, planned: 1, gone: 0, lastActiveDay: '2025-12-06' });

export const bytes = (n: number) => fs.Bytes.fromUint8Array(new Uint8Array(n).map((_, i) => i % 251));
export const photo = (id: string, owner: string, over: Record<string, unknown> = {}) => ({
  id,
  owner,
  kind: 'plant',
  visibility: 'private',
  bytes: bytes(1000),
  w: 64,
  h: 48,
  createdAt: T,
  ...over,
});

export const post = (id: string, by: Who, over: Record<string, unknown> = {}) => ({
  id,
  by,
  byName: NAMES[by],
  text: 'My tulsi finally flowered.',
  plantIds: [],
  hidden: false,
  createdAt: T,
  ...over,
});
export const comment = (id: string, by: Who, over: Record<string, unknown> = {}) => ({
  id,
  by,
  byName: NAMES[by],
  text: 'Lovely, what soil did you use?',
  hidden: false,
  createdAt: T,
  ...over,
});
export const like = (by: string) => ({ by, at: T });

export const SELLER_NAME = 'Asha Greens';
export const seller = (uid: Who, name = SELLER_NAME) => ({
  uid,
  name,
  kind: 'nursery',
  cityId: 'pune',
  area: 'Kothrud',
  contact: { whatsapp: '+910000000000' },
  about: 'Small nursery, mostly herbs.',
  createdAt: T,
});
export const listing = (id: string, sellerUid: Who, sellerName = SELLER_NAME, over: Record<string, unknown> = {}) => ({
  id,
  seller: sellerUid,
  sellerName,
  title: 'Tulsi in a 6 inch pot',
  category: 'plant',
  pricePaise: 12000,
  unit: 'per plant',
  cityId: 'pune',
  fulfil: 'pickup',
  note: '',
  status: 'active',
  hidden: false,
  createdAt: T,
  updatedAt: T,
  ...over,
});
// Enquiries and taps are dated now (s55): the rules accept a created one only when its `at` is within
// one day of the server's time. A test that needs an old one seeds it with an explicit `at`.
export const enquiry = (id: string, buyer: Who, sellerUid: Who, over: Record<string, unknown> = {}) => ({
  id,
  listingId: 'l1',
  seller: sellerUid,
  buyer,
  buyerName: NAMES[buyer],
  at: Date.now(),
  ...over,
});
export const tap = (postId: string, by: Who, author: string, over: Record<string, unknown> = {}) => {
  const id = `${postId}_${by}_${today()}`;
  return { id, postId, author, by, target: 'listing', at: Date.now(), ...over };
};
