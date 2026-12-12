// Type-level check: one sample of every type in CLAUDE.md's Types block, written with every field.
// `satisfies Required<T>` fails the type check if a field is missing, renamed or extra.

import { SAMPLE_CARE } from '../catalog/core/aiGuideSample';
import { describe, expect, it } from 'vitest';
import type {
  CareEvent,
  City,
  Comment,
  DiagnoseResult,
  Enquiry,
  Facing,
  HealthRecord,
  IdentifyResult,
  LightClass,
  LightObs,
  Like,
  Listing,
  Ms,
  Photo,
  PlantEntry,
  PlantRequest,
  Post,
  Profile,
  Report,
  Season,
  Seller,
  Space,
  Stats,
  Tap,
  Task,
  TaskKind,
  VisionState,
  Zone,
} from './types';

const at: Ms = 1_765_000_000_000;
const zone: Zone = 'north-plains';
const season: Season = 'winter';
const light: LightClass = 'bright-indirect';
const facing: Facing = 'NE';
const city = { id: 'pune', name: 'Pune', state: 'Maharashtra', lat: 18.52, lng: 73.86, zone: 'deccan' } satisfies Required<City>;
const profile = {
  uid: 'u1',
  displayName: 'Kavya',
  photoUrl: 'https://example.com/p.png',
  city,
  consentAt: at,
  analyticsOn: null,
  isSeller: false,
  planPhotoId: 'u1_0',
  createdAt: at,
} satisfies Required<Profile>;
const space = {
  id: 's1',
  name: 'Kitchen window',
  kind: 'window',
  facing,
  openness: 'window',
  planPos: { x: 0.2, y: 0.4 }, planArea: { x: 0.1, y: 0.1, w: 0.2, h: 0.15 },
  createdAt: at,
  updatedAt: at,
} satisfies Required<Space>;
const entry = {
  id: 'p1',
  catalogId: 'tulsi',
  customName: 'My tulsi',
  customGroup: 'herb',
  nickname: 'Tulsi ji',
  status: 'have',
  spaceId: 's1',
  acquiredOn: '2026-11-01',
  ageMonthsAtAdd: 6,
  heightCm: 30,
  potCm: 20,
  waterAdjDays: -1,
  thumb: 'data:image/jpeg;base64,AA==',
  photoId: 'u1_1',
  planPos: { x: 0.1, y: 0.1 },
  guide: { from: 'photo-ai', at, botanical: 'Ocimum gratissimum', care: SAMPLE_CARE },
  goneReason: 'too much water',
  createdAt: at,
  updatedAt: at,
} satisfies Required<PlantEntry>;
const event = { id: 'e1', plantId: 'p1', kind: 'skip-wet', at, note: 'soil still wet', adj: 1 } satisfies Required<CareEvent>;
const obs = { id: 'o1', spaceId: 's1', at, mark: 'bright-shade', photoId: 'u1_2', thumb: 'data:,' } satisfies Required<LightObs>;
const identify = {
  isPlant: true,
  candidates: [{ catalogId: 'tulsi', botanical: 'Ocimum tenuiflorum', common: 'Holy basil', confidence: 'high', why: 'leaf shape' }],
  note: '',
} satisfies Required<IdentifyResult>;
const diagnose = {
  isPlant: true,
  issue: 'overwatering',
  confidence: 'medium',
  summary: 'Roots are too wet.',
  causes: ['watering daily'],
  doNow: ['let the top 2 cm dry'],
  avoid: ['a saucer of standing water'],
  worryIf: 'stems turn soft',
  safety: '',
} satisfies Required<DiagnoseResult>;
const health = {
  id: 'h1',
  plantId: null,
  kind: 'diagnose',
  at,
  mode: 'sample',
  photoId: 'u1_3',
  thumb: 'data:,',
  result: diagnose,
} satisfies Required<HealthRecord>;
const photo = {
  id: 'u1_4',
  owner: 'u1',
  kind: 'request',
  visibility: 'private',
  bytes: new Uint8Array([255, 216]),
  w: 960,
  h: 1280,
  createdAt: at,
} satisfies Required<Photo>;
const request = {
  id: 'r1',
  by: 'u1',
  name: 'Blue ginger',
  note: 'seen at a nursery',
  photoId: 'u1_4',
  status: 'new',
  adminNote: '',
  catalogId: 'blue-ginger',
  createdAt: at,
  updatedAt: at,
} satisfies Required<PlantRequest>;
const report = { id: 'x1', by: 'u1', targetType: 'guide', targetId: 'about', reason: 'typo', status: 'open', createdAt: at } satisfies Required<Report>;
const post = {
  id: 'po1',
  by: 'u1',
  byName: 'Kavya',
  text: 'New leaf!',
  video: { provider: 'youtube', url: 'https://www.youtube.com/watch?v=DEMOVIDEO01', videoId: 'DEMOVIDEO01' },
  photoId: 'u1_5',
  thumb: 'data:,',
  plantIds: ['p1'],
  attach: { type: 'link', url: 'https://example.com' },
  hidden: false,
  createdAt: at,
} satisfies Required<Post>;
const comment = { id: 'c1', by: 'u2', byName: 'Imran', text: 'Lovely', hidden: false, createdAt: at } satisfies Required<Comment>;
const seller = {
  uid: 'u3',
  name: 'Green Corner Nursery',
  kind: 'nursery',
  cityId: 'pune',
  area: 'Old Market Road',
  contact: { whatsapp: '+910000000000', phone: '+910000000000' },
  about: 'Pots and plants',
  createdAt: at,
} satisfies Required<Seller>;
const listing = {
  id: 'l1',
  seller: 'u3',
  sellerName: 'Green Corner Nursery',
  title: 'Cocopeat block',
  category: 'soil',
  pricePaise: 6000,
  unit: '1 block',
  catalogId: 'tulsi',
  photoId: 'u3_0',
  thumb: 'data:,',
  cityId: 'pune',
  fulfil: 'both',
  note: '',
  rewardText: 'Rs 10 off',
  status: 'active',
  hidden: false,
  createdAt: at,
  updatedAt: at,
} satisfies Required<Listing>;
const enquiry = {
  id: 'q1',
  listingId: 'l1',
  seller: 'u3',
  buyer: 'u1',
  buyerName: 'Kavya',
  ref: { postId: 'po1', by: 'u2' },
  at,
} satisfies Required<Enquiry>;
const tap = { id: 'po1_u1_20429', postId: 'po1', author: 'u2', by: 'u1', target: 'listing', at } satisfies Required<Tap>;
const like = { by: 'u1', at } satisfies Required<Like>;
const stats = { have: 3, planned: 1, gone: 0, lastActiveDay: '2026-12-07' } satisfies Required<Stats>;
const vision = { paused: 'credits', at } satisfies Required<VisionState>;
const kind: TaskKind = 'repot';
const task = { entryId: 'p1', kind, at, overdueDays: 2 } satisfies Required<Task>;

// Field names, as a runtime record of the same samples.
const samples = {
  city, profile, space, entry, event, obs, identify, diagnose, health, photo, request, report, post,
  comment, seller, listing, enquiry, tap, like, stats, vision, task,
};

describe('types', () => {
  it('has a full sample of every record shape in the contract', () => {
    expect(Object.keys(samples)).toHaveLength(22);
    expect([zone, season, light, facing]).toEqual(['north-plains', 'winter', 'bright-indirect', 'NE']);
    expect(Object.keys(profile).sort()).toEqual(
      ['analyticsOn', 'city', 'consentAt', 'createdAt', 'displayName', 'isSeller', 'photoUrl', 'planPhotoId', 'uid'].sort(),
    );
  });
});
