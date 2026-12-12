// Garden writes: add a plant, edit it, move a planned plant home, archive one that died, remove one
// added by mistake, quick spaces. Every change ends with writeStats, so stats/{uid} holds the current counts.
// Edits patch only the fields that changed (s33), so a phone with a stale copy never undoes another phone's work.
import { allPlants, getPlant, isStub, NAMES, normalize, type AnyPlant } from '../catalog/core';
import { paths } from '../data/core/paths';
import { hasCode, type Photos, type Store } from '../data/core/store';
import { dayString } from '../domain/dates';
import { defaultOpenness } from '../domain/spaces';
import { newId } from '../domain/ids';
import type { CareEvent, EntryGuide, HealthRecord, Ms, PlantEntry, PlantRequest, Space, Stats } from '../domain/types';

export type GardenServices = { store: Store; uid: string | null; clock: { now(): Ms } };

/** guide: the AI-written care guide Photo help gave for a plant outside the catalogue (custom entries only). */
export type NewEntry = { catalogId: string | null; customName?: string; customGroup?: string; status: 'have' | 'planned'; spaceId: string | null; guide?: EntryGuide };

/** The reasons "Didn't make it" offers. */
export const GONE_REASONS = ['Too much water', 'Too little water', 'Not enough light', 'Too much sun', 'Pests or disease', 'I was away', 'Not sure'] as const;

export const SPACE_KINDS: { value: Space['kind']; label: string }[] = [
  { value: 'balcony', label: 'Balcony' },
  { value: 'window', label: 'Window' },
  { value: 'room', label: 'Room' },
  { value: 'terrace', label: 'Terrace' },
  { value: 'other', label: 'Other' },
];

function needUid(s: GardenServices): string {
  if (!s.uid) throw new Error('Sign in to keep a garden');
  return s.uid;
}

const plantPath = (uid: string, id: string) => `${paths.plants(uid)}/${id}`;

/** Drops undefined fields, so a cleared value leaves the document instead of being stored as undefined. */
function clean<T extends object>(doc: T): T {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(doc)) if (v !== undefined) out[k] = v;
  return out as T;
}

/** Recounts have, planned and gone and marks today active. */
export async function writeStats(services: GardenServices): Promise<void> {
  const uid = needUid(services);
  const rows = await services.store.list<PlantEntry>(paths.plants(uid));
  const stats: Stats = { have: 0, planned: 0, gone: 0, lastActiveDay: dayString(services.clock.now()) };
  for (const r of rows) if (r.status === 'have' || r.status === 'planned' || r.status === 'gone') stats[r.status]++;
  await services.store.set(paths.stat(uid), stats);
}

/** A new plant in the garden or the plan. A custom plant (catalogId null) needs a name. */
export async function addEntry(services: GardenServices, input: NewEntry): Promise<PlantEntry> {
  const uid = needUid(services);
  const now = services.clock.now();
  const customName = input.customName?.trim().slice(0, 60) || undefined;
  if (!input.catalogId && !customName) throw new Error('A plant from outside the list needs a name');
  const entry: PlantEntry = clean({
    id: newId(),
    catalogId: input.catalogId,
    customName: input.catalogId ? undefined : customName,
    customGroup: input.catalogId ? undefined : input.customGroup?.trim().slice(0, 40) || undefined,
    status: input.status,
    spaceId: input.spaceId,
    guide: input.catalogId ? undefined : input.guide,
    waterAdjDays: 0,
    createdAt: now,
    updatedAt: now,
  });
  await services.store.put(paths.plants(uid), entry);
  await writeStats(services);
  return entry;
}

/**
 * Changes fields on an entry: one patch with those fields and `updatedAt`, nothing else, so a field
 * another phone changed in between survives. A field set to undefined is removed from the document.
 */
export async function updateEntry(services: GardenServices, id: string, fields: Partial<PlantEntry>): Promise<void> {
  const uid = needUid(services);
  const change: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (k !== 'id' && k !== 'createdAt' && k !== 'updatedAt') change[k] = v;
  change.updatedAt = services.clock.now();
  try {
    await services.store.patch(plantPath(uid, id), change);
  } catch (e) {
    if (hasCode(e, 'not-found')) throw new Error('That plant is not in your garden');
    throw e;
  }
  await writeStats(services);
}

/** "I bought it": a planned plant comes home today and keeps its space. */
export async function moveToHave(services: GardenServices, id: string): Promise<void> {
  await updateEntry(services, id, { status: 'have', acquiredOn: dayString(services.clock.now()) });
}

/** "Didn't make it": status gone with the reason. The plant's page and log stay. */
export async function archiveEntry(services: GardenServices, id: string, reason: string): Promise<void> {
  const r = reason.trim().slice(0, 80) || 'Not sure';
  await updateEntry(services, id, { status: 'gone', goneReason: r });
}

/**
 * "Remove": for a plant added by mistake or a planned one the person decided against. Deletes its care
 * events and health records, the entry, then its photos. Only have and planned entries; stats.gone stays.
 */
export async function removeEntry(services: GardenServices & { photos?: Pick<Photos, 'remove'> }, id: string): Promise<void> {
  const uid = needUid(services);
  const { store } = services;
  const cur = await store.get<PlantEntry>(plantPath(uid, id));
  if (!cur) return;
  if (cur.status === 'gone') throw new Error('A plant that did not make it stays in your record');
  const events = await store.list<CareEvent>(paths.events(uid), { where: [['plantId', '==', id]] });
  const health = await store.list<HealthRecord>(paths.health(uid), { where: [['plantId', '==', id]] });
  for (const e of events) await store.remove(`${paths.events(uid)}/${e.id}`);
  for (const h of health) await store.remove(`${paths.health(uid)}/${h.id}`);
  await store.remove(plantPath(uid, id));
  const photoIds = [cur.photoId, ...health.map((h) => h.photoId)].filter((p): p is string => !!p);
  if (services.photos) for (const p of photoIds) await services.photos.remove(p).catch(() => undefined);
  await writeStats(services);
}

/** Takes the plant's own photo off: the entry is patched first, so it never points at a missing photo. */
export async function removeEntryPhoto(services: GardenServices & { photos: Pick<Photos, 'remove'> }, entry: PlantEntry): Promise<void> {
  const old = entry.photoId;
  await updateEntry(services, entry.id, { photoId: undefined, thumb: undefined });
  if (old) await services.photos.remove(old).catch(() => undefined);
}

/** A name compared with case and spaces ignored. */
export const sameName = (a: string, b: string) => a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();

/** A name as the Plants search folds it (case, punctuation, Hinglish spellings), with the spaces taken out. */
const nameKey = (s: string) => normalize(s).replace(/ /g, '');

/** The names a catalogue plant answers to: the same ones the Plants search indexes. */
function namesOf(p: AnyPlant): string[] {
  const out = [p.botanical, p.english, p.hindi, ...p.hinglish, ...p.aliases, p.id.replace(/-/g, ' ')];
  // "Madhumalti (Rangoon creeper)" also answers to "Madhumalti" and to "Rangoon creeper".
  const m = p.english.match(/^(.*?)\s*\((.*)\)\s*$/);
  if (m) out.push(m[1]!, m[2]!);
  return out;
}

/**
 * The catalogue plant with a guide whose name is this one: English, Hindi, Hinglish, botanical or an alias,
 * folded the way the Plants search folds it, admin extras included. Null when none matches, when the
 * plant has no guide yet (a stub), or when two plants share the name ("Lily", "Begonia"): a guess there
 * would hand the wrong care to the plant.
 */
export function catalogIdForName(name: string | undefined | null): string | null {
  const key = name ? nameKey(name) : '';
  if (!key) return null;
  const ids = new Set<string>([...NAMES.map((n) => n.id), ...allPlants().map((p) => p.id)]);
  const found = new Set<string>();
  for (const id of ids) {
    const p = getPlant(id);
    if (!p) continue;
    if (namesOf(p).some((n) => nameKey(n) === key)) found.add(p.id);
  }
  if (found.size !== 1) return null;
  const [id] = [...found];
  const p = getPlant(id!);
  return p && !isStub(p) ? p.id : null;
}

/**
 * The catalogue guide a custom plant can switch to: the person's own answered request for it (status
 * 'added' with a catalogId), or else a catalogue plant with the same name. The name match needs no request
 * document, so it still works after the admin clears the request or the person removes it.
 */
export function guideFor(entry: PlantEntry, requests: PlantRequest[] = []): { catalogId: string; via: 'request' | 'name' } | null {
  if (entry.catalogId || !entry.customName) return null;
  const req = requests.find((r) => r.status === 'added' && !!r.catalogId && sameName(r.name, entry.customName!) && !!getPlant(r.catalogId));
  if (req?.catalogId) return { catalogId: req.catalogId, via: 'request' };
  const byName = catalogIdForName(entry.customName);
  return byName ? { catalogId: byName, via: 'name' } : null;
}

/**
 * The person's own request that shipped for this custom plant, if any; with no request, a stand-in carrying
 * the catalogue id of a plant with the same name (see guideFor), so "Use it" shows either way. The stand-in
 * has an empty id and is never written. New code should call guideFor.
 */
export function shippedRequestFor(entry: PlantEntry, requests: PlantRequest[]): PlantRequest | null {
  if (entry.catalogId || !entry.customName) return null;
  const req = requests.find((r) => r.status === 'added' && !!r.catalogId && sameName(r.name, entry.customName!));
  if (req) return req;
  const byName = catalogIdForName(entry.customName);
  if (!byName) return null;
  return { id: '', by: '', name: entry.customName, status: 'added', catalogId: byName, createdAt: entry.createdAt, updatedAt: entry.updatedAt };
}

/**
 * The person's custom plants (have or planned) that can switch to this catalogue plant's guide: by their
 * own shipped request for it, or by name (see guideFor).
 */
export function customEntriesFor(catalogId: string, entries: PlantEntry[], requests: PlantRequest[] = []): PlantEntry[] {
  return entries.filter((e) => (e.status === 'have' || e.status === 'planned') && guideFor(e, requests)?.catalogId === catalogId);
}

/** "Use it": the custom plant takes the catalogue guide. Name, space, photo and log stay as they are. */
export async function adoptCatalogPlant(services: GardenServices, id: string, catalogId: string): Promise<void> {
  // The catalogue's guide takes over, so an AI-written one the entry carried goes.
  await updateEntry(services, id, { catalogId, guide: undefined });
}

/**
 * The quick "New space": a name and a kind. The openness starts from the kind (a balcony covered, a
 * terrace open: s57); the facing, and a different openness, are set on the space screen later.
 */
export async function createSpace(services: GardenServices, input: { name: string; kind: Space['kind'] }): Promise<Space> {
  const uid = needUid(services);
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error('A space needs a name');
  const now = services.clock.now();
  const space: Space = { id: newId(), name, kind: input.kind, facing: null, openness: defaultOpenness(input.kind), createdAt: now, updatedAt: now };
  await services.store.put(paths.spaces(uid), space);
  return space;
}
