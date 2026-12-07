// Garden writes: add a plant, edit it, move a planned plant home, archive one that died, quick spaces.
// Every change ends with writeStats, so stats/{uid} always holds the current counts.
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import { dayString } from '../domain/dates';
import { newId } from '../domain/ids';
import type { Ms, PlantEntry, Space, Stats } from '../domain/types';

export type GardenServices = { store: Store; uid: string | null; clock: { now(): Ms } };

export type NewEntry = { catalogId: string | null; customName?: string; customGroup?: string; status: 'have' | 'planned'; spaceId: string | null };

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
    waterAdjDays: 0,
    createdAt: now,
    updatedAt: now,
  });
  await services.store.put(paths.plants(uid), entry);
  await writeStats(services);
  return entry;
}

/**
 * Changes fields on an entry. A field set to undefined is removed (the whole document is written back),
 * so clearing the height or the date bought works on every adapter.
 */
export async function updateEntry(services: GardenServices, id: string, fields: Partial<PlantEntry>): Promise<void> {
  const uid = needUid(services);
  const cur = await services.store.get<PlantEntry>(plantPath(uid, id));
  if (!cur) throw new Error('That plant is not in your garden');
  const next = clean({ ...cur, ...fields, id: cur.id, createdAt: cur.createdAt, updatedAt: services.clock.now() });
  await services.store.put(paths.plants(uid), next);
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

/** The quick "New space": a name and a kind. Facing and openness are set on the space screen later. */
export async function createSpace(services: GardenServices, input: { name: string; kind: Space['kind'] }): Promise<Space> {
  const uid = needUid(services);
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error('A space needs a name');
  const now = services.clock.now();
  const space: Space = { id: newId(), name, kind: input.kind, facing: null, openness: 'open', createdAt: now, updatedAt: now };
  await services.store.put(paths.spaces(uid), space);
  return space;
}
