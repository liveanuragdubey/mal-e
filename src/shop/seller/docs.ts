// Every document My shop writes is built here, in plain functions with no React and no Firebase, so the
// screen and the rules test (tests-rules/r2-seller.test.ts) use the same code. Key lists follow
// `validSeller` and `validListing` in firestore.rules: optional keys are left out, never undefined.
import type { Listing, Ms, Seller } from '../../domain/types';
import { formatRs } from '../../ui/format';

export const SELLER_KINDS: { value: Seller['kind']; label: string }[] = [
  { value: 'nursery', label: 'Nursery' },
  { value: 'shop', label: 'Shop' },
  { value: 'individual', label: 'Individual' },
];

export const CATEGORIES: { value: Listing['category']; label: string }[] = [
  { value: 'plant', label: 'Plant' },
  { value: 'pot', label: 'Pot' },
  { value: 'soil', label: 'Soil and cocopeat' },
  { value: 'fertiliser', label: 'Fertiliser' },
  { value: 'tool', label: 'Tool' },
  { value: 'seed', label: 'Seeds' },
  { value: 'other', label: 'Other' },
];

export const FULFIL: { value: Listing['fulfil']; label: string }[] = [
  { value: 'pickup', label: 'Pickup' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'both', label: 'Both' },
];

export const UNIT_HINTS = ['per plant', 'each', 'per kg', 'per pack'];

/** Limits the rules check. */
export const MAX = { name: 80, area: 100, about: 1000, title: 100, unit: 40, note: 1000, reward: 300 } as const;

/** The line a seller ticks before the profile can be saved. */
export const VISIBLE_LINE = 'My shop name, area and number will be visible to every member';

// ---------- numbers and money ----------

/** The 10 digits of an Indian mobile number typed with spaces, dashes, +91, 91 or a leading 0; null when it is not one. */
export function mobileDigits(text: string): string | null {
  let d = text.trim().replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/** The stored form, `+91` and 10 digits; null when the text is not an Indian mobile number. */
export function normaliseMobile(text: string): string | null {
  const d = mobileDigits(text);
  return d ? `+91${d}` : null;
}

/** What a stored number shows in the form: its last 10 digits. */
export function showMobile(stored: string | undefined): string {
  return stored ? stored.replace(/\D/g, '').slice(-10) : '';
}

/**
 * One price, read whole: digits, with Indian or plain commas (1,20,000 or 120,000), at most one decimal
 * point and two decimals, an optional "Rs", "Rs.", "INR" or "₹" before it, an optional "/-" after it, spaces
 * around it. Anything else, such as a range ("120-150"), two numbers ("2 for 100") or "12.3.4", is
 * not a price.
 */
const PRICE = /^(?:(?:rs\.?|inr|₹)\s*)?(\d+|\d{1,3}(?:,\d{2,3})*,\d{3})(?:\.(\d{1,2}))?\s*(?:\/-)?$/i;

/** "Rs 120.50" -> 12050, "Rs 1,200" -> 120000. Whole paise; 0 when the text is not one price above zero. */
export function parsePaise(text: string): number {
  const m = PRICE.exec(text.trim());
  if (!m) return 0;
  const rupees = m[1]!.replace(/,/g, '');
  const paise = Number(rupees + (m[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : 0;
}

/** What the form shows under the price field: the price it understood, or nothing while it reads none. */
export function priceHint(text: string): string | undefined {
  const paise = parsePaise(text);
  return paise > 0 ? `Buyers see ${formatRs(paise)}` : undefined;
}

/** 12050 -> "120.50", 12000 -> "120", for the price field of a saved listing. */
export function paiseText(paise: number): string {
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

// ---------- the seller profile ----------

export type SellerDraft = {
  name: string;
  kind: Seller['kind'] | '';
  cityId: string;
  area: string;
  whatsapp: string;
  phone: string;
  about: string;
  /** The tick on VISIBLE_LINE. */
  agreed: boolean;
};

export type SellerField = 'name' | 'kind' | 'cityId' | 'area' | 'contact' | 'whatsapp' | 'phone' | 'about' | 'agreed';
export type Errors<F extends string> = Partial<Record<F, string>>;

export function emptySellerDraft(cityId = ''): SellerDraft {
  return { name: '', kind: '', cityId, area: '', whatsapp: '', phone: '', about: '', agreed: false };
}

/** The draft of a saved seller, for the Profile tab. The tick starts on: they agreed when they started. */
export function sellerDraftOf(s: Seller): SellerDraft {
  return {
    name: s.name,
    kind: s.kind,
    cityId: s.cityId,
    area: s.area,
    whatsapp: showMobile(s.contact.whatsapp),
    phone: showMobile(s.contact.phone),
    about: s.about,
    agreed: true,
  };
}

const NOT_MOBILE = 'Type a 10-digit Indian mobile number.';

/** Field errors; an empty object means the draft can be saved. */
export function checkSeller(d: SellerDraft): Errors<SellerField> {
  const e: Errors<SellerField> = {};
  const name = d.name.trim();
  if (!name) e.name = 'Give your shop a name.';
  else if (name.length > MAX.name) e.name = `Keep the name under ${MAX.name} characters.`;
  if (!d.kind) e.kind = 'Pick nursery, shop or individual.';
  if (!d.cityId) e.cityId = 'Pick your city from the list.';
  const area = d.area.trim();
  if (!area) e.area = 'Add your area, so buyers know how far it is.';
  else if (area.length > MAX.area) e.area = `Keep the area under ${MAX.area} characters.`;
  const wa = d.whatsapp.trim();
  const ph = d.phone.trim();
  if (wa && !normaliseMobile(wa)) e.whatsapp = NOT_MOBILE;
  if (ph && !normaliseMobile(ph)) e.phone = NOT_MOBILE;
  if (!wa && !ph) e.contact = 'Add a WhatsApp or phone number, so buyers can reach you.';
  if (d.about.trim().length > MAX.about) e.about = `Keep this under ${MAX.about} characters.`;
  if (!d.agreed) e.agreed = 'Tick the line above to save.';
  return e;
}

export function isClean(e: object): boolean {
  return Object.keys(e).length === 0;
}

/**
 * `sellers/{uid}`, written whole with `store.set`. `createdAt` is the first one on every later save
 * (the rules refuse a change). Throws when the draft does not pass `checkSeller`.
 */
export function buildSeller(uid: string, d: SellerDraft, createdAt: Ms): Seller {
  const errors = checkSeller(d);
  if (!isClean(errors)) throw new Error(Object.values(errors)[0]);
  const contact: Seller['contact'] = {};
  const wa = normaliseMobile(d.whatsapp);
  const ph = normaliseMobile(d.phone);
  if (wa) contact.whatsapp = wa;
  if (ph) contact.phone = ph;
  return {
    uid,
    name: d.name.trim(),
    kind: d.kind as Seller['kind'],
    cityId: d.cityId,
    area: d.area.trim(),
    contact,
    about: d.about.trim(),
    createdAt,
  };
}

/** The profile patch on Start selling. */
export function sellerFlag(): { isSeller: true } {
  return { isSeller: true };
}

/** The profile patch on Stop selling. */
export function sellerOffFlag(): { isSeller: false } {
  return { isSeller: false };
}

// ---------- listings ----------

export type ListingDraft = {
  title: string;
  category: Listing['category'] | '';
  price: string;
  unit: string;
  catalogId: string | null;
  fulfil: Listing['fulfil'];
  note: string;
  rewardText: string;
};

export type ListingField = 'title' | 'category' | 'price' | 'unit' | 'note' | 'rewardText';

export function emptyListingDraft(): ListingDraft {
  return { title: '', category: '', price: '', unit: 'per plant', catalogId: null, fulfil: 'pickup', note: '', rewardText: '' };
}

export function listingDraftOf(l: Listing): ListingDraft {
  return {
    title: l.title,
    category: l.category,
    price: paiseText(l.pricePaise),
    unit: l.unit,
    catalogId: l.catalogId ?? null,
    fulfil: l.fulfil,
    note: l.note,
    rewardText: l.rewardText ?? '',
  };
}

/** The price error: one number above zero. */
export const PRICE_ERROR = 'Type one price, like 120 or 120.50.';

export function checkListing(d: ListingDraft): Errors<ListingField> {
  const e: Errors<ListingField> = {};
  const title = d.title.trim();
  if (!title) e.title = 'Give it a title, like "Tulsi in a 6 inch pot".';
  else if (title.length > MAX.title) e.title = `Keep the title under ${MAX.title} characters.`;
  if (!d.category) e.category = 'Pick a category.';
  if (parsePaise(d.price) <= 0) e.price = PRICE_ERROR;
  const unit = d.unit.trim();
  if (!unit) e.unit = 'Say what the price is for: per plant, each, per kg.';
  else if (unit.length > MAX.unit) e.unit = `Keep the unit under ${MAX.unit} characters.`;
  if (d.note.trim().length > MAX.note) e.note = `Keep the note under ${MAX.note} characters.`;
  if (d.rewardText.trim().length > MAX.reward) e.rewardText = `Keep this under ${MAX.reward} characters.`;
  return e;
}

/** The fields a listing takes from its draft, with optional keys left out. */
function fromDraft(d: ListingDraft) {
  const errors = checkListing(d);
  if (!isClean(errors)) throw new Error(Object.values(errors)[0]);
  const out: Pick<Listing, 'title' | 'category' | 'pricePaise' | 'unit' | 'fulfil' | 'note'> & { catalogId?: string; rewardText?: string } = {
    title: d.title.trim(),
    category: d.category as Listing['category'],
    pricePaise: parsePaise(d.price),
    unit: d.unit.trim(),
    fulfil: d.fulfil,
    note: d.note.trim(),
  };
  if (d.catalogId) out.catalogId = d.catalogId;
  const reward = d.rewardText.trim();
  if (reward) out.rewardText = reward;
  return out;
}

/** A new listing for `store.put(paths.listings, listing)`: active, not hidden, under the seller's current name and city. */
export function buildListing(a: { id: string; seller: Seller; draft: ListingDraft; now: Ms; photo?: { photoId: string; thumb: string } }): Listing {
  const f = fromDraft(a.draft);
  const l: Listing = {
    id: a.id,
    seller: a.seller.uid,
    sellerName: a.seller.name,
    title: f.title,
    category: f.category,
    pricePaise: f.pricePaise,
    unit: f.unit,
    cityId: a.seller.cityId,
    fulfil: f.fulfil,
    note: f.note,
    status: 'active',
    hidden: false,
    createdAt: a.now,
    updatedAt: a.now,
  };
  if (f.catalogId) l.catalogId = f.catalogId;
  if (a.photo) {
    l.photoId = a.photo.photoId;
    l.thumb = a.photo.thumb;
  }
  if (f.rewardText) l.rewardText = f.rewardText;
  return l;
}

/**
 * The patch for an edited listing. Never touches seller, hidden or createdAt. A cleared plant link or
 * reward is `undefined`, which `store.patch` deletes. The name and city follow the seller document.
 */
export function listingEditPatch(seller: Seller, d: ListingDraft, now: Ms): Record<string, unknown> {
  const f = fromDraft(d);
  return {
    title: f.title,
    category: f.category,
    pricePaise: f.pricePaise,
    unit: f.unit,
    fulfil: f.fulfil,
    note: f.note,
    catalogId: f.catalogId,
    rewardText: f.rewardText,
    sellerName: seller.name,
    cityId: seller.cityId,
    updatedAt: now,
  };
}

/** Pause or Resume (or Sold). */
export function statusPatch(status: Listing['status'], now: Ms): { status: Listing['status']; updatedAt: Ms } {
  return { status, updatedAt: now };
}

/** A listing's photo pointer: the new photo, or cleared (`undefined` deletes the keys). */
export function photoPatch(saved: { photoId: string; thumb: string } | null, now: Ms): Record<string, unknown> {
  return saved ? { photoId: saved.photoId, thumb: saved.thumb, updatedAt: now } : { photoId: undefined, thumb: undefined, updatedAt: now };
}

/** After the seller document changed: the patch that brings one listing in line, or null when it already is. */
export function followSellerPatch(l: Pick<Listing, 'sellerName' | 'cityId'>, seller: Seller, now: Ms): Record<string, unknown> | null {
  const p: Record<string, unknown> = {};
  if (l.sellerName !== seller.name) p.sellerName = seller.name;
  if (l.cityId !== seller.cityId) p.cityId = seller.cityId;
  if (!Object.keys(p).length) return null;
  p.updatedAt = now;
  return p;
}
