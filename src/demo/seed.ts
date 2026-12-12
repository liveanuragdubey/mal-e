// The demo home (R-35): the Solace 2BHK in Gurugram, three north-facing balconies, from
// docs/reference/demo-home.md, the only source of facts about the flat. Importing this file replaces
// the built-in seedMinimal() (src/app/mount.ts imports it). Every person here is made up; the demo
// profile carries no name ("Demo"). Every time is relative to `now`, so the demo always looks lived in:
// thirty days of care ending yesterday, light photos for the current season, a few posts and a nursery.
// The floor plan itself is s16's drawing (src/plan/demoPlan.ts), shown while the profile has no plan photo.

import { carePlantFor, waterGapDays } from '../care/engine';
import { seasonFor } from '../catalog/core';
import { DEMO_UID, GURUGRAM, registerDemoSeed, type DemoSeed } from '../data/core/demo';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import { dayStart, dayString } from '../domain/dates';
import type {
  CareEvent,
  Comment,
  DiagnoseResult,
  Enquiry,
  HealthRecord,
  IdentifyResult,
  Like,
  LightObs,
  Listing,
  Ms,
  PlantEntry,
  Post,
  Profile,
  Season,
  Seller,
  Space,
  Stats,
} from '../domain/types';
import { DEMO_PLAN_AREA, DEMO_PLAN_POS } from '../plan/demoPlan';
import { DIAGNOSE_SAMPLES, IDENTIFY_SAMPLES } from '../vision/samples';
import { healthThumb, itemThumb, lightThumb, plantThumb, type LeafStyle } from './thumbs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const IST_OFFSET = 330 * 60_000;

/** The made-up people of the demo: post authors, commenters, buyers. No real person is named. */
export const DEMO_PEOPLE = [
  { uid: 'demo-meher', name: 'Meher' },
  { uid: 'demo-joseph', name: 'Joseph' },
  { uid: 'demo-farida', name: 'Farida' },
  { uid: 'demo-arjun', name: 'Arjun' },
] as const;

/** Every name the demo may show for a person or a shop. */
export const DEMO_NAMES: readonly string[] = [...DEMO_PEOPLE.map((p) => p.name), 'Green Corner Nursery', 'Demo'];

export const DEMO_SPACE_IDS = { living: 'living-balcony', guest: 'guest-balcony', master: 'master-balcony' } as const;

export const DEMO_SELLER_UID = 'demo-green-corner';

type PlantPlan = {
  id: string;
  catalogId: string;
  status: 'have' | 'planned';
  spaceId: string;
  nickname?: string;
  boughtDaysAgo?: number;
  heightCm?: number;
  ageMonthsAtAdd?: number;
  potCm?: number;
  leaf: LeafStyle;
};

/** Nine plants: mostly ones that do well in north light, a hibiscus placed on the master balcony on purpose. */
export const DEMO_PLANTS: readonly PlantPlan[] = [
  { id: 'demo-money-plant', catalogId: 'money-plant', status: 'have', spaceId: DEMO_SPACE_IDS.living, nickname: 'Goldie', boughtDaysAgo: 420, heightCm: 85, ageMonthsAtAdd: 8, potCm: 20, leaf: 'heart' },
  { id: 'demo-snake-plant', catalogId: 'snake-plant', status: 'have', spaceId: DEMO_SPACE_IDS.living, nickname: 'Sentry', boughtDaysAgo: 300, potCm: 25, leaf: 'blade' },
  { id: 'demo-areca-palm', catalogId: 'areca-palm', status: 'have', spaceId: DEMO_SPACE_IDS.living, nickname: 'Big Fan', boughtDaysAgo: 210, heightCm: 120, ageMonthsAtAdd: 18, potCm: 30, leaf: 'palm' },
  { id: 'demo-peace-lily', catalogId: 'peace-lily', status: 'have', spaceId: DEMO_SPACE_IDS.guest, nickname: 'Shanti', boughtDaysAgo: 150, potCm: 20, leaf: 'lily' },
  { id: 'demo-boston-fern', catalogId: 'boston-fern', status: 'have', spaceId: DEMO_SPACE_IDS.guest, nickname: 'Fuzz', boughtDaysAgo: 75, potCm: 18, leaf: 'fern' },
  { id: 'demo-syngonium', catalogId: 'syngonium', status: 'have', spaceId: DEMO_SPACE_IDS.master, nickname: 'Pinky', boughtDaysAgo: 120, potCm: 15, leaf: 'arrow' },
  { id: 'demo-hibiscus', catalogId: 'hibiscus', status: 'have', spaceId: DEMO_SPACE_IDS.master, nickname: 'Gudhal', boughtDaysAgo: 60, potCm: 30, leaf: 'flower' },
  // Planned: one that suits a north balcony, one that would not.
  { id: 'demo-anthurium', catalogId: 'anthurium', status: 'planned', spaceId: DEMO_SPACE_IDS.guest, leaf: 'arrow' },
  { id: 'demo-bougainvillea', catalogId: 'bougainvillea', status: 'planned', spaceId: DEMO_SPACE_IDS.master, leaf: 'flower' },
];

/** The sun lover placed in north light on purpose, so the app has something to say. */
export const DEMO_SUN_LOVER = 'demo-hibiscus';

/** Local midnight of the day `daysAgo` days before `now`, plus `hour` hours. */
function atDay(now: Ms, daysAgo: number, hour: number): Ms {
  return dayStart(dayString(now - daysAgo * DAY)) + hour * HOUR;
}

/** An India-time hour on the day `daysAgo` days before `now` (light photos are read by IST hour). */
function atIst(now: Ms, daysAgo: number, hour: number): Ms {
  const istMidnight = Math.floor((now + IST_OFFSET) / DAY) * DAY - IST_OFFSET;
  return istMidnight - daysAgo * DAY + hour * HOUR;
}

export function demoProfile(now: Ms): Profile {
  return {
    uid: DEMO_UID,
    displayName: 'Demo',
    city: GURUGRAM,
    consentAt: now,
    analyticsOn: false, // the demo never sends analytics
    isSeller: false,
    createdAt: now - 430 * DAY,
  };
}

export function demoSpaces(now: Ms): Space[] {
  const made = now - 430 * DAY;
  const space = (id: string, name: string, i: number): Space => ({
    id,
    name,
    kind: 'balcony',
    facing: 'N',
    openness: 'open',
    planPos: DEMO_PLAN_POS[id],
    planArea: DEMO_PLAN_AREA[id],
    createdAt: made + i * 60_000,
    updatedAt: made + i * 60_000,
  });
  return [
    space(DEMO_SPACE_IDS.living, 'Living balcony', 0),
    space(DEMO_SPACE_IDS.guest, 'Guest room balcony', 1),
    space(DEMO_SPACE_IDS.master, 'Master balcony', 2),
  ];
}

export function demoPlants(now: Ms): PlantEntry[] {
  return DEMO_PLANTS.map((p, i) => {
    // Bought plants were added the day they came home; the planned ones in the last two weeks.
    const added = p.boughtDaysAgo !== undefined ? atDay(now, p.boughtDaysAgo, 11) : atDay(now, 2 * (DEMO_PLANTS.length - i) + 1, 19);
    const e: PlantEntry = {
      id: p.id,
      catalogId: p.catalogId,
      status: p.status,
      spaceId: p.spaceId,
      waterAdjDays: 0,
      thumb: plantThumb(p.leaf),
      createdAt: added,
      updatedAt: added,
    };
    if (p.nickname) e.nickname = p.nickname;
    if (p.boughtDaysAgo !== undefined) e.acquiredOn = dayString(now - p.boughtDaysAgo * DAY);
    if (p.heightCm !== undefined) e.heightCm = p.heightCm;
    if (p.ageMonthsAtAdd !== undefined) e.ageMonthsAtAdd = p.ageMonthsAtAdd;
    if (p.potCm !== undefined) e.potCm = p.potCm;
    return e;
  });
}

/**
 * Thirty days of care ending yesterday. Waterings follow each plant's own gap for this season; the two
 * thirstiest plants are a day overdue and the next is due today, so Today has work to do.
 */
export function demoEvents(now: Ms, plants: PlantEntry[] = demoPlants(now)): CareEvent[] {
  const zone = GURUGRAM.zone;
  const have = plants.filter((p) => p.status === 'have');
  const gaps = have.map((e) => ({ e, gap: waterGapDays(e, carePlantFor(e), zone, now) }));
  const byGap = [...gaps].sort((a, b) => a.gap - b.gap || a.e.id.localeCompare(b.e.id));
  const out: CareEvent[] = [];
  let n = 0;
  const add = (plantId: string, kind: CareEvent['kind'], at: Ms, note?: string) => {
    const ev: CareEvent = { id: `demo-ev-${String(++n).padStart(3, '0')}`, plantId, kind, at };
    if (note) ev.note = note;
    out.push(ev);
  };

  byGap.forEach(({ e, gap }, rank) => {
    // How many days ago the last watering was: overdue, due today, or watered recently.
    const lastAgo = rank < 2 ? Math.min(gap + 1, 30) : rank === 2 ? Math.min(gap, 30) : Math.max(1, Math.min(Math.floor(gap / 2), 30));
    for (let d = lastAgo; d <= 30; d += gap) add(e.id, 'water', atDay(now, d, 8 + (rank % 3)));
  });

  // Something on yesterday for certain, and the odd log that is not water.
  add('demo-money-plant', 'note', atDay(now, 1, 19), 'Two new leaves on the long vine.');
  add('demo-peace-lily', 'skip-wet', atDay(now, 26, 9));
  add('demo-hibiscus', 'fertilise', atDay(now, 21, 18), 'Handful of vermicompost.');
  add('demo-money-plant', 'prune', atDay(now, 14, 17), 'Cut back the leggy vine and put the cuttings in water.');
  add('demo-hibiscus', 'note', atDay(now, 9, 18), 'Buds dropping before they open. Needs more sun?');
  add('demo-areca-palm', 'note', atDay(now, 30, 10), 'Brown tips on two fronds.');
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/**
 * Six light photos on the living balcony for the current season: bright shade through the day, and
 * in summer a little direct sun late in the afternoon. Taken on the two most recent days of this season.
 */
export function demoObservations(now: Ms): LightObs[] {
  const season: Season = seasonFor(GURUGRAM.zone, now);
  const days: number[] = [];
  for (let d = 1; d <= 120 && days.length < 2; d++) {
    if (seasonFor(GURUGRAM.zone, atIst(now, d, 12)) === season) days.push(d);
  }
  while (days.length < 2) days.push(days.length + 1);
  const late: LightObs['mark'] = season === 'summer' ? 'direct' : 'bright-shade';
  const slots: { hour: number; mark: LightObs['mark'] }[] = [
    { hour: 8.5, mark: 'bright-shade' },
    { hour: 12.5, mark: 'bright-shade' },
    { hour: 17.25, mark: late },
  ];
  const out: LightObs[] = [];
  days.forEach((d, i) =>
    slots.forEach((s, j) => {
      out.push({ id: `demo-obs-${i}${j}`, spaceId: DEMO_SPACE_IDS.living, at: atIst(now, d, s.hour), mark: s.mark, thumb: lightThumb(s.mark) });
    }),
  );
  return out;
}

export function demoHealth(now: Ms): HealthRecord[] {
  const identify = IDENTIFY_SAMPLES[0] as IdentifyResult;
  const overwater = DIAGNOSE_SAMPLES[0] as DiagnoseResult;
  const mealy = DIAGNOSE_SAMPLES[1] as DiagnoseResult;
  return [
    { id: 'demo-health-1', plantId: 'demo-money-plant', kind: 'identify', at: atDay(now, 25, 10), mode: 'sample', thumb: healthThumb('leaf'), result: identify },
    { id: 'demo-health-2', plantId: 'demo-peace-lily', kind: 'diagnose', at: atDay(now, 12, 18), mode: 'sample', thumb: healthThumb('yellow'), result: overwater },
    { id: 'demo-health-3', plantId: 'demo-syngonium', kind: 'diagnose', at: atDay(now, 4, 9), mode: 'sample', thumb: healthThumb('dots'), result: mealy },
  ];
}

export function demoSeller(now: Ms): Seller {
  return {
    uid: DEMO_SELLER_UID,
    name: 'Green Corner Nursery',
    kind: 'nursery',
    cityId: GURUGRAM.id,
    area: 'Old Market Road',
    // A number no phone can have (Indian mobiles start with 6 to 9), so a tap reaches nobody.
    contact: { whatsapp: '+910000000000' },
    about: 'A small family nursery with shade plants, pots and potting mixes. Open every day from 8 to 8.',
    createdAt: now - 200 * DAY,
  };
}

export function demoListings(now: Ms): Listing[] {
  const base = { seller: DEMO_SELLER_UID, sellerName: 'Green Corner Nursery', cityId: GURUGRAM.id, status: 'active' as const, hidden: false };
  const at = (d: number) => atDay(now, d, 12);
  return [
    { ...base, id: 'demo-listing-cocopeat', title: 'Cocopeat block', category: 'soil', pricePaise: 6000, unit: 'block of 650 g', thumb: itemThumb('block'), fulfil: 'both', note: 'Soak in a bucket of water and it makes about 8 litres of mix.', rewardText: 'Tell us who sent you and they get a free pot.', createdAt: at(40), updatedAt: at(40) },
    { ...base, id: 'demo-listing-pot', title: '8-inch terracotta pot', category: 'pot', pricePaise: 12000, unit: 'pot', thumb: itemThumb('pot'), fulfil: 'pickup', note: 'With a drainage hole. Saucer Rs 30 extra.', createdAt: at(35), updatedAt: at(35) },
    { ...base, id: 'demo-listing-vermi', title: 'Vermicompost 1 kg', category: 'fertiliser', pricePaise: 4000, unit: '1 kg bag', thumb: itemThumb('bag'), fulfil: 'both', note: 'Sieved, from our own beds.', createdAt: at(30), updatedAt: at(30) },
    { ...base, id: 'demo-listing-tulsi', title: 'Tulsi plant', category: 'plant', pricePaise: 5000, unit: 'plant in a 6-inch bag', catalogId: 'tulsi', thumb: itemThumb('sapling'), fulfil: 'pickup', note: 'Rama tulsi, about 20 cm tall. Wants a sunny railing.', createdAt: at(20), updatedAt: at(20) },
    { ...base, id: 'demo-listing-neem', title: 'Neem oil 100 ml', category: 'other', pricePaise: 9000, unit: '100 ml bottle', thumb: itemThumb('bottle'), fulfil: 'both', note: 'Cold-pressed, in a glass bottle.', createdAt: at(15), updatedAt: at(15) },
  ];
}

const video = (n: number) => ({ provider: 'youtube' as const, url: `https://www.youtube.com/watch?v=DEMOVIDEO0${n}`, videoId: `DEMOVIDEO0${n}` });

export function demoPosts(now: Ms): Post[] {
  const [meher, joseph, farida, arjun] = DEMO_PEOPLE;
  const at = (d: number, h: number) => atDay(now, d, h);
  const post = (id: string, who: (typeof DEMO_PEOPLE)[number], text: string, n: number, plantIds: string[], when: Ms, extra: Partial<Post> = {}): Post => ({
    id,
    by: who.uid,
    byName: who.name,
    text,
    video: video(n),
    plantIds,
    hidden: false,
    createdAt: when,
    ...extra,
  });
  return [
    post('demo-post-1', meher, 'Repotted my money plant into cocopeat and compost. Two minutes, start to finish, and no mess on the balcony.', 1, ['money-plant'], at(18, 9), { attach: { type: 'listing', listingId: 'demo-listing-cocopeat' }, thumb: itemThumb('block') }),
    post('demo-post-2', joseph, 'North balcony and no sun? Ferns and peace lilies are your friends. My shelf after one monsoon.', 2, ['boston-fern', 'peace-lily'], at(14, 20), { thumb: itemThumb('shelf') }),
    post('demo-post-3', farida, 'Mealybugs on the syngonium again. Cotton bud, soap water, and patience.', 3, ['syngonium'], at(11, 8)),
    post('demo-post-4', arjun, 'Tulsi cuttings rooted in a glass of water in ten days. Now they need a sunny railing, which I do not have.', 4, ['tulsi'], at(8, 18), { attach: { type: 'listing', listingId: 'demo-listing-tulsi' } }),
    post('demo-post-5', meher, 'Areca palm with brown tips: it was the tap water. Switched to stored water and the new fronds are clean.', 5, ['areca-palm'], at(5, 12)),
    post('demo-post-6', joseph, 'Snake plant watered once a month all winter and it is the happiest plant I own.', 6, ['snake-plant'], at(2, 21)),
  ];
}

/** Eight comments across the posts, by the same made-up people. */
export function demoComments(now: Ms): { postId: string; comment: Comment }[] {
  const [meher, joseph, farida, arjun] = DEMO_PEOPLE;
  const c = (postId: string, id: string, who: (typeof DEMO_PEOPLE)[number], text: string, d: number, h: number) => ({
    postId,
    comment: { id, by: who.uid, byName: who.name, text, hidden: false, createdAt: atDay(now, d, h) } satisfies Comment,
  });
  return [
    c('demo-post-1', 'demo-comment-1', joseph, 'How much water does one block take?', 17, 10),
    c('demo-post-1', 'demo-comment-2', meher, 'About 5 litres. Leave it for an hour.', 17, 12),
    c('demo-post-2', 'demo-comment-3', farida, 'Saving this. My guest room balcony is exactly like that.', 13, 9),
    c('demo-post-3', 'demo-comment-4', arjun, 'Neem oil in the evening worked for me, once a week.', 10, 19),
    c('demo-post-3', 'demo-comment-5', farida, 'Will try that this week.', 10, 21),
    c('demo-post-4', 'demo-comment-6', meher, 'Green Corner has rooted ones if yours sulk.', 7, 11),
    c('demo-post-5', 'demo-comment-7', arjun, 'Same here. RO water fixed it.', 4, 20),
    c('demo-post-6', 'demo-comment-8', farida, 'Once a month is my kind of plant.', 1, 22),
  ];
}

export function demoLikes(now: Ms): { postId: string; uid: string; like: Like }[] {
  const pairs: [string, number][] = [
    ['demo-post-1', 1],
    ['demo-post-1', 2],
    ['demo-post-2', 0],
    ['demo-post-2', 3],
    ['demo-post-4', 2],
    ['demo-post-6', 0],
  ];
  return pairs.map(([postId, who], i) => ({ postId, uid: DEMO_PEOPLE[who]!.uid, like: { by: DEMO_PEOPLE[who]!.uid, at: atDay(now, 1 + i, 20) } }));
}

export function demoEnquiries(now: Ms): Enquiry[] {
  const [meher, joseph, farida] = DEMO_PEOPLE;
  return [
    { id: 'demo-enquiry-1', listingId: 'demo-listing-cocopeat', seller: DEMO_SELLER_UID, buyer: joseph.uid, buyerName: joseph.name, ref: { postId: 'demo-post-1', by: meher.uid }, at: atDay(now, 16, 11) },
    { id: 'demo-enquiry-2', listingId: 'demo-listing-pot', seller: DEMO_SELLER_UID, buyer: farida.uid, buyerName: farida.name, at: atDay(now, 6, 17) },
  ];
}

/** The whole demo data set, as plain records, for the seed and its tests. */
export function demoData(now: Ms) {
  const plants = demoPlants(now);
  const stats: Stats = {
    have: plants.filter((p) => p.status === 'have').length,
    planned: plants.filter((p) => p.status === 'planned').length,
    gone: 0,
    lastActiveDay: dayString(now),
  };
  return {
    profile: demoProfile(now),
    spaces: demoSpaces(now),
    plants,
    events: demoEvents(now, plants),
    observations: demoObservations(now),
    health: demoHealth(now),
    seller: demoSeller(now),
    listings: demoListings(now),
    posts: demoPosts(now),
    comments: demoComments(now),
    likes: demoLikes(now),
    enquiries: demoEnquiries(now),
    stats,
  };
}

/** Writes the Solace 2BHK demo into an empty store. */
export const seedSolace: DemoSeed = async (store: Store, now: Ms) => {
  const d = demoData(now);
  const uid = DEMO_UID;
  await store.set(paths.user(uid), d.profile);
  for (const s of d.spaces) await store.put(paths.spaces(uid), s);
  for (const p of d.plants) await store.put(paths.plants(uid), p);
  for (const e of d.events) await store.put(paths.events(uid), e);
  for (const o of d.observations) await store.put(paths.observations(uid), o);
  for (const h of d.health) await store.put(paths.health(uid), h);
  await store.set(paths.stat(uid), d.stats);
  await store.set(paths.seller(d.seller.uid), d.seller);
  for (const l of d.listings) await store.put(paths.listings, l);
  for (const p of d.posts) await store.put(paths.posts, p);
  for (const { postId, comment } of d.comments) await store.put(paths.comments(postId), comment);
  for (const { postId, uid: by, like } of d.likes) await store.set(paths.like(postId, by), like);
  for (const e of d.enquiries) await store.put(paths.enquiries, e);
};

registerDemoSeed(seedSolace);
