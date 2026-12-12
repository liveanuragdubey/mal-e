// Record shapes: a copy of the Types block in CLAUDE.md. Field names must match it exactly.

/** An instant, epoch milliseconds. */
export type Ms = number;

export type Zone = 'north-plains' | 'west-arid' | 'coastal-humid' | 'deccan' | 'east-humid' | 'hills';
export type Season = 'summer' | 'monsoon' | 'autumn' | 'winter';
export type LightClass = 'full-sun' | 'part-sun' | 'bright-indirect' | 'low';
export type Facing = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

/** lat, lng to 2 decimals */
export type City = { id: string; name: string; state: string; lat: number; lng: number; zone: Zone };

/** analyticsOn: null until the consent step, then the switch */
export type Profile = {
  uid: string;
  displayName: string;
  photoUrl?: string;
  city: City | null;
  consentAt: Ms | null;
  analyticsOn: boolean | null;
  isSeller: boolean;
  planPhotoId?: string;
  createdAt: Ms;
};

/** A rectangle on the floor plan picture, in fractions of its width and height. */
export type PlanArea = { x: number; y: number; w: number; h: number };

export type Space = {
  id: string;
  name: string;
  kind: 'balcony' | 'window' | 'room' | 'terrace' | 'other';
  facing: Facing | null;
  openness: 'open' | 'covered' | 'window' | 'inside';
  planPos?: { x: number; y: number };
  /** Where the space is on the floor plan: x, y the top-left corner, w, h the size, each a fraction (0 to 1) of the picture. */
  planArea?: PlanArea;
  createdAt: Ms;
  updatedAt: Ms;
};

/** One topic of a care guide: what to do, and why. */
export type CareTopic = { text: string; why: string };

/**
 * A care guide in the catalogue's shape for a plant outside the catalogue. Photo help's answer carries
 * one for a plant it names that the catalogue does not hold (owner, 12 Dec 2026: "AI can get us both in
 * one go"). Written by the AI from one photo; nobody has reviewed it, so a toxicity level is never
 * below 'caution'. `src/catalog/core/aiGuide.ts` checks it and turns it into a catalogue plant.
 */
export type CareGuide = {
  /** The Hindi name in Devanagari, or ''. */
  hindi: string;
  group: 'foliage' | 'flowering' | 'edible' | 'balcony' | 'indoor';
  kind: 'foliage' | 'succulent' | 'palm' | 'fern' | 'flowering-shrub' | 'climber' | 'seasonal' | 'bulb' | 'herb' | 'vegetable' | 'fruit' | 'tree' | 'sacred';
  light: CareTopic & { need: LightClass; ok: LightClass[] };
  /** everyDays: whole days between waterings, 1 to 45, summer <= autumn <= winter. */
  water: CareTopic & { everyDays: Record<Season, number>; overSigns: string; underSigns: string };
  soil: CareTopic & { mix: string };
  aeration: CareTopic;
  fertiliser: CareTopic & { everyWeeks: number | null; months: number[] };
  pruning: CareTopic & { months: number[] };
  repotting: CareTopic & { everyMonths: number };
  propagation: CareTopic & { methods: ('cutting' | 'seed' | 'division' | 'grafting' | 'layering' | 'offsets' | 'bulb')[] };
  support: CareTopic;
  pests: { text: string; chemical: boolean };
  toxicity: { pets: 'toxic' | 'caution'; children: 'toxic' | 'caution'; text: string };
  maturity: { flowers: boolean; fruits: boolean; bloomMonths: number[]; note: string };
};

/** The guide a plant entry carries when Photo help named a plant outside the catalogue. */
export type EntryGuide = { from: 'photo-ai'; at: Ms; botanical: string; care: CareGuide };

export type PlantEntry = {
  id: string;
  catalogId: string | null;
  customName?: string;
  customGroup?: string;
  nickname?: string;
  status: 'have' | 'planned' | 'gone';
  spaceId: string | null;
  acquiredOn?: string;
  ageMonthsAtAdd?: number;
  heightCm?: number;
  potCm?: number;
  waterAdjDays: number;
  thumb?: string;
  photoId?: string;
  planPos?: { x: number; y: number };
  /** An AI-written care guide for a plant outside the catalogue (catalogId null). Private to this entry. */
  guide?: EntryGuide;
  goneReason?: string;
  createdAt: Ms;
  updatedAt: Ms;
};

export type CareEvent = {
  id: string;
  plantId: string;
  kind: 'water' | 'skip-wet' | 'fertilise' | 'prune' | 'repot' | 'note';
  at: Ms;
  note?: string;
  /** s46: the change a "Still wet, skip" or an overdue "Dry, watered" made to the season's gap (+1, -1 or 0); deleting the event reverses it. */
  adj?: number;
};

export type LightObs = {
  id: string;
  spaceId: string;
  at: Ms;
  mark: 'direct' | 'bright-shade' | 'shade';
  photoId?: string;
  thumb?: string;
};

export type Confidence = 'high' | 'medium' | 'low';

export type IdentifyResult = {
  isPlant: boolean;
  /** care: a guide for a candidate outside the catalogue, when the answer carried one that passed the server's checks. */
  candidates: { catalogId: string | null; botanical: string; common: string; confidence: Confidence; why: string; care?: CareGuide | null }[];
  note: string;
};

export type DiagnoseResult = {
  isPlant: boolean;
  issue: string;
  confidence: Confidence;
  summary: string;
  causes: string[];
  doNow: string[];
  avoid: string[];
  worryIf: string;
  safety: string;
};

export type HealthRecord = {
  id: string;
  plantId: string | null;
  kind: 'identify' | 'diagnose';
  at: Ms;
  mode: 'sample' | 'live';
  photoId?: string;
  thumb?: string;
  result: IdentifyResult | DiagnoseResult;
};

export type Photo = {
  id: string;
  owner: string;
  kind: 'plant' | 'problem' | 'space' | 'plan' | 'post' | 'listing' | 'request';
  visibility: 'private' | 'members';
  bytes: Uint8Array;
  w: number;
  h: number;
  createdAt: Ms;
};

export type PlantRequest = {
  id: string;
  by: string;
  name: string;
  note?: string;
  photoId?: string;
  status: 'new' | 'accepted' | 'declined' | 'added';
  adminNote?: string;
  catalogId?: string;
  createdAt: Ms;
  updatedAt: Ms;
};

export type Report = {
  id: string;
  by: string;
  targetType: 'post' | 'comment' | 'listing' | 'guide';
  targetId: string;
  reason: string;
  status: 'open' | 'closed';
  createdAt: Ms;
};

export type Post = {
  id: string;
  by: string;
  byName: string;
  text: string;
  video?: { provider: 'youtube' | 'instagram'; url: string; videoId?: string };
  photoId?: string;
  thumb?: string;
  plantIds: string[];
  attach?: { type: 'listing'; listingId: string } | { type: 'link'; url: string };
  hidden: boolean;
  createdAt: Ms;
};

export type Comment = { id: string; by: string; byName: string; text: string; hidden: boolean; createdAt: Ms };

export type Seller = {
  uid: string;
  name: string;
  kind: 'nursery' | 'shop' | 'individual';
  cityId: string;
  area: string;
  contact: { whatsapp?: string; phone?: string };
  about: string;
  createdAt: Ms;
};

export type Listing = {
  id: string;
  seller: string;
  sellerName: string;
  title: string;
  category: 'plant' | 'pot' | 'soil' | 'fertiliser' | 'tool' | 'seed' | 'other';
  pricePaise: number;
  unit: string;
  catalogId?: string;
  photoId?: string;
  thumb?: string;
  cityId: string;
  fulfil: 'pickup' | 'delivery' | 'both';
  note: string;
  rewardText?: string;
  status: 'active' | 'paused' | 'sold';
  hidden: boolean;
  createdAt: Ms;
  updatedAt: Ms;
};

export type Enquiry = {
  id: string;
  listingId: string;
  seller: string;
  buyer: string;
  buyerName: string;
  ref?: { postId: string; by: string };
  at: Ms;
};

/** id is `${postId}_${by}_${epochDay}` */
export type Tap = { id: string; postId: string; author: string; by: string; target: 'listing' | 'link'; at: Ms };

export type Like = { by: string; at: Ms };

/** The only garden figures the admin can read. */
export type Stats = { have: number; planned: number; gone: number; lastActiveDay: string };

/** appState/vision: written by a member's client when the function answers 503, cleared by the admin. */
export type VisionState = { paused: 'credits' | 'key' | null; at: Ms };

// Shapes named in the contract outside the Types block.

export type TaskKind = 'water' | 'fertilise' | 'prune' | 'repot';
export type Task = { entryId: string; kind: TaskKind; at: Ms; overdueDays: number };

/** members/{uid} */
export type Member = { code: string; joinedAt: Ms; uid?: string };
/**
 * left/{uid} (s44): written by Delete my account just before members/{uid} goes. `day` is that day's
 * epoch day as text, the id of the meter day the admin's next counts cleanup removes with the marker.
 */
export type Left = { uid: string; day: string };
/** invites/{code} */
export type Invite = { active: boolean };
/** meters/{uid}/days/{epochDay} and meters/_all/days/{epochDay} */
export type MeterDay = { count: number };
