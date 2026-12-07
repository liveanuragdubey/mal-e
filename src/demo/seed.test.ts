// Check 2: the demo seed is the Solace 2BHK in Gurugram (docs/reference/demo-home.md), with the counts
// the brief names, catalogue ids that exist, made-up people only and a profile that carries no name.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dueTasks } from '../care/engine';
import { getPlant, NAMES, seasonFor } from '../catalog/core';
import { currentDemoSeed, DEMO_UID, ensureDemoSeed } from '../data/core/demo';
import { createLocalStore } from '../data/core/localStore';
import { paths } from '../data/core/paths';
import { dayStart, dayString } from '../domain/dates';
import type { CareEvent, Comment, Enquiry, HealthRecord, IdentifyResult, Like, LightObs, Listing, PlantEntry, Post, Profile, Seller, Space, Stats } from '../domain/types';
import { fit, spaceLight } from '../light/engine';
import { DEMO_NAMES, DEMO_PEOPLE, DEMO_SELLER_UID, DEMO_SUN_LOVER, seedSolace } from './seed';

const DAY = 86_400_000;
// Mid-season days in each of Gurugram's four seasons, and the day this slice was built.
const NOWS = {
  winter: new Date(2026, 11, 8, 9, 30).getTime(),
  summer: new Date(2027, 4, 14, 7, 45).getTime(),
  monsoon: new Date(2027, 7, 3, 21, 0).getTime(),
  autumn: new Date(2027, 9, 20, 13, 15).getTime(),
};
const NOW = NOWS.winter;
const CATALOG_IDS = new Set(NAMES.map((n) => n.id));

async function seeded(now = NOW) {
  const store = createLocalStore({ demo: true, persist: false });
  await store.ready;
  await seedSolace(store, now);
  const uid = DEMO_UID;
  return {
    store,
    profile: await store.get<Profile>(paths.user(uid)),
    spaces: await store.list<Space>(paths.spaces(uid)),
    plants: await store.list<PlantEntry>(paths.plants(uid)),
    events: await store.list<CareEvent>(paths.events(uid)),
    obs: await store.list<LightObs>(paths.observations(uid)),
    health: await store.list<HealthRecord>(paths.health(uid)),
    stats: await store.get<Stats>(paths.stat(uid)),
    sellers: await store.list<Seller>(paths.sellers),
    listings: await store.list<Listing>(paths.listings),
    posts: await store.list<Post>(paths.posts),
    comments: (await store.listGroup<Comment>('comments')) as (Comment & { _path: string })[],
    likes: (await store.listGroup<Like>('likes')) as (Like & { _path: string })[],
    enquiries: await store.list<Enquiry>(paths.enquiries),
  };
}

describe('the Solace 2BHK demo seed (check 2)', () => {
  it('replaces the minimal seed once imported', async () => {
    expect(currentDemoSeed()).toBe(seedSolace);
    const store = createLocalStore({ demo: true, persist: false });
    expect(await ensureDemoSeed(store, NOW)).toBe(true);
    expect((await store.list(paths.plants(DEMO_UID))).length).toBe(9);
    expect(await ensureDemoSeed(store, NOW)).toBe(false);
  });

  it('is in Gurugram, with a profile that carries no name and sends no analytics', async () => {
    const { profile } = await seeded();
    expect(profile?.city?.name).toBe('Gurugram');
    expect(profile?.city?.zone).toBe('north-plains');
    expect(profile?.displayName).toBe('Demo');
    expect(profile?.photoUrl).toBeUndefined();
    expect(profile?.analyticsOn).toBe(false);
    expect(profile?.isSeller).toBe(false);
  });

  it('has the three north-facing balconies with the ids the floor plan knows', async () => {
    const { spaces } = await seeded();
    const sorted = [...spaces].sort((a, b) => a.createdAt - b.createdAt);
    expect(sorted.map((s) => s.name)).toEqual(['Living balcony', 'Guest room balcony', 'Master balcony']);
    expect(sorted.map((s) => s.id)).toEqual(['living-balcony', 'guest-balcony', 'master-balcony']);
    for (const s of spaces) {
      expect(s.facing).toBe('N');
      expect(s.kind).toBe('balcony');
      expect(s.openness).toBe('open');
      expect(s.planPos).toBeDefined();
    }
  });

  it('has nine plants, seven at home and two planned, every one in a space and in the catalogue', async () => {
    const { plants, spaces, stats } = await seeded();
    expect(plants.length).toBe(9);
    expect(plants.filter((p) => p.status === 'have').length).toBe(7);
    expect(plants.filter((p) => p.status === 'planned').length).toBe(2);
    expect(stats).toMatchObject({ have: 7, planned: 2, gone: 0 });
    const spaceIds = new Set(spaces.map((s) => s.id));
    for (const p of plants) {
      expect(CATALOG_IDS.has(p.catalogId!)).toBe(true);
      expect(spaceIds.has(p.spaceId!)).toBe(true);
      expect(p.thumb).toMatch(/^data:image\/svg\+xml/);
      expect(p.thumb!.length).toBeLessThan(12_000);
    }
    const have = plants.filter((p) => p.status === 'have');
    expect(have.every((p) => p.nickname && p.acquiredOn)).toBe(true);
    expect(have.filter((p) => p.heightCm && p.ageMonthsAtAdd).length).toBe(2);
    // Mostly plants that do well in north light.
    const shade = have.filter((p) => (getPlant(p.catalogId!) as { light?: { need: string } } | null)?.light?.need === 'bright-indirect');
    expect(shade.length).toBeGreaterThanOrEqual(5);
  });

  it.each(Object.entries(NOWS))('flags the hibiscus short of sun on the master balcony in %s', async (_season, now) => {
    const { plants, spaces, obs, profile } = await seeded(now);
    const hib = plants.find((p) => p.id === DEMO_SUN_LOVER)!;
    expect(hib.catalogId).toBe('hibiscus');
    const space = spaces.find((s) => s.id === hib.spaceId)!;
    expect(space.name).toBe('Master balcony');
    const light = spaceLight(space, obs, profile!.city!, seasonFor('north-plains', now), now)!;
    const f = fit(getPlant('hibiscus') as Parameters<typeof fit>[0], light);
    expect(f.level).not.toBe('good');
    expect(f.text).toMatch(/wants 6 or more hours/);
  });

  it.each(Object.entries(NOWS))('has thirty days of care ending yesterday, and work on Today, in %s', async (_season, now) => {
    const { plants, events } = await seeded(now);
    const today = dayStart(dayString(now));
    const first = dayStart(dayString(now - 30 * DAY));
    expect(events.length).toBeGreaterThanOrEqual(15);
    for (const e of events) {
      expect(e.at).toBeLessThan(today);
      expect(e.at).toBeGreaterThanOrEqual(first);
    }
    const days = new Set(events.map((e) => dayString(e.at)));
    expect(days.has(dayString(now - DAY))).toBe(true);
    expect(days.has(dayString(now - 30 * DAY))).toBe(true);
    const ids = new Set(plants.map((p) => p.id));
    expect(events.every((e) => ids.has(e.plantId))).toBe(true);
    expect(new Set(events.filter((e) => e.kind === 'water').map((e) => e.plantId)).size).toBe(7);
    const tasks = dueTasks(plants, events, now, 'north-plains');
    expect(tasks.filter((t) => t.kind === 'water').length).toBeGreaterThanOrEqual(2);
    // Four days on, the journey's clock step still finds watering to do.
    expect(dueTasks(plants, events, now + 4 * DAY, 'north-plains').filter((t) => t.kind === 'water').length).toBeGreaterThanOrEqual(3);
  });

  it.each(Object.entries(NOWS))('has six light photos on the living balcony for the current season (%s)', async (season, now) => {
    const { obs, spaces, profile } = await seeded(now);
    expect(obs.length).toBe(6);
    expect(obs.every((o) => o.spaceId === 'living-balcony' && o.at < now && o.thumb?.startsWith('data:image/svg+xml'))).toBe(true);
    expect(obs.every((o) => seasonFor('north-plains', o.at) === season)).toBe(true);
    const direct = obs.filter((o) => o.mark === 'direct').length;
    expect(direct).toBe(season === 'summer' ? 2 : 0);
    expect(obs.filter((o) => o.mark === 'bright-shade').length).toBe(6 - direct);
    const living = spaces.find((s) => s.id === 'living-balcony')!;
    expect(spaceLight(living, obs, profile!.city!, season as never, now)?.source).toBe('photos');
  });

  it('has three sample health records on demo plants', async () => {
    const { health, plants } = await seeded();
    expect(health.length).toBe(3);
    const ids = new Set(plants.map((p) => p.id));
    for (const h of health) {
      expect(h.mode).toBe('sample');
      expect(ids.has(h.plantId!)).toBe(true);
      if (h.kind === 'identify') {
        for (const c of (h.result as IdentifyResult).candidates) if (c.catalogId) expect(CATALOG_IDS.has(c.catalogId)).toBe(true);
      }
    }
    expect(health.map((h) => h.kind).sort()).toEqual(['diagnose', 'diagnose', 'identify']);
  });

  it('has six posts with made-up video ids, eight comments, one seller, five listings and two enquiries', async () => {
    const { posts, comments, sellers, listings, enquiries, likes } = await seeded();
    expect(posts.length).toBe(6);
    expect(comments.length).toBe(8);
    expect(sellers.length).toBe(1);
    expect(listings.length).toBe(5);
    expect(enquiries.length).toBe(2);
    expect(likes.length).toBeGreaterThan(0);
    const ids = posts.map((p) => p.video?.url).sort();
    expect(ids).toEqual([1, 2, 3, 4, 5, 6].map((n) => `https://www.youtube.com/watch?v=DEMOVIDEO0${n}`));
    for (const p of posts) {
      expect(p.plantIds.every((id) => CATALOG_IDS.has(id))).toBe(true);
      if (p.attach?.type === 'listing') expect(listings.some((l) => l.id === (p.attach as { listingId: string }).listingId)).toBe(true);
    }
    const postIds = new Set(posts.map((p) => p.id));
    for (const c of comments) expect(postIds.has(c._path.split('/')[1]!)).toBe(true);
  });

  it('has Green Corner Nursery on Old Market Road with the five listings at their prices', async () => {
    const { sellers, listings, enquiries } = await seeded();
    const s = sellers[0]!;
    expect(s).toMatchObject({ uid: DEMO_SELLER_UID, name: 'Green Corner Nursery', area: 'Old Market Road', cityId: 'gurugram' });
    expect(s.area).not.toMatch(/\d/);
    const price = Object.fromEntries(listings.map((l) => [l.title, l.pricePaise]));
    expect(price).toEqual({
      'Cocopeat block': 6000,
      '8-inch terracotta pot': 12000,
      'Vermicompost 1 kg': 4000,
      'Tulsi plant': 5000,
      'Neem oil 100 ml': 9000,
    });
    for (const l of listings) {
      expect(l.seller).toBe(s.uid);
      expect(l.sellerName).toBe(s.name);
      if (l.catalogId) expect(CATALOG_IDS.has(l.catalogId)).toBe(true);
    }
    const listingIds = new Set(listings.map((l) => l.id));
    for (const e of enquiries) {
      expect(listingIds.has(e.listingId)).toBe(true);
      expect(e.seller).toBe(s.uid);
    }
  });

  it('names only made-up people, and the demo profile names nobody', async () => {
    const { posts, comments, enquiries, listings, sellers, profile } = await seeded();
    const allowed = new Set(DEMO_NAMES);
    const names = [
      ...posts.map((p) => p.byName),
      ...comments.map((c) => c.byName),
      ...enquiries.map((e) => e.buyerName),
      ...listings.map((l) => l.sellerName),
      ...sellers.map((s) => s.name),
    ];
    for (const n of names) expect(allowed.has(n)).toBe(true);
    expect(new Set(posts.map((p) => p.byName))).toEqual(new Set(['Meher', 'Joseph', 'Farida', 'Arjun']));
    const people = new Map<string, string>(DEMO_PEOPLE.map((p) => [p.uid, p.name]));
    for (const p of posts) expect(people.get(p.by)).toBe(p.byName);
    for (const e of enquiries) {
      expect(people.get(e.buyer)).toBe(e.buyerName);
      if (e.ref) expect(posts.find((p) => p.id === e.ref!.postId)?.by).toBe(e.ref.by);
    }
    expect(profile?.displayName).toBe('Demo');
  });

  it('contains no term from .vibe/private-terms.txt in src/demo or e2e/core', () => {
    const root = process.cwd();
    const termsFile = resolve(root, '.vibe/private-terms.txt');
    if (!existsSync(termsFile)) return;
    const terms = readFileSync(termsFile, 'utf8')
      .split('\n')
      .map((l) => l.trim().toLowerCase())
      .filter((l) => l && !l.startsWith('#'));
    const files: string[] = [];
    const walk = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk(resolve(root, 'src/demo'));
    walk(resolve(root, 'e2e/core'));
    expect(files.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8').toLowerCase();
      // Report the file and the term's index only, so a failure never prints the term itself.
      terms.forEach((t, i) => {
        if (text.includes(t)) hits.push(`${f.slice(root.length + 1)}: term #${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
