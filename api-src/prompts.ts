// System prompts and the user text for the two tasks. Nothing here holds the image.
import names from '../src/catalog/core/names.json';

export type Task = 'identify' | 'diagnose';

/** What the client may send along with a photo. Every field is optional plain text. */
export type VisionContext = {
  plantName?: string;
  botanical?: string;
  city?: string;
  season?: string;
  note?: string;
};

type NameRow = { id: string; botanical: string; english: string };
const NAME_ROWS: readonly NameRow[] = (names as NameRow[]).map(({ id, botanical, english }) => ({ id, botanical, english }));

/** The catalogue ids the model may answer with. */
export const CATALOG_IDS: ReadonlySet<string> = new Set(NAME_ROWS.map((n) => n.id));

/** The catalogue's own names by id: what the screens show for a plant we know, whatever the model wrote. */
export const CATALOG_NAMES: ReadonlyMap<string, { english: string; botanical: string }> = new Map(NAME_ROWS.map((n) => [n.id, { english: n.english, botanical: n.botanical }]));

const CATALOG_LINES = NAME_ROWS.map((n) => `${n.id} | ${n.english} | ${n.botanical}`).join('\n');

export const IDENTIFY_SYSTEM = `You help beginners in Indian cities name the plant in a photo taken on a phone.

Answer in the given JSON shape:
- isPlant: false when the photo shows no plant (then give no candidates and say in note what to photograph instead).
- candidates: at most 3, the most likely first. For each: catalogId, botanical name, common name, confidence (high, medium or low), and why in one short sentence about what you can see.
- catalogId: the id from the catalogue below when the plant is in it; null when it is not. Never invent an id.
- common: one short name of at most six words. For a plant in the catalogue, copy its English name from the catalogue line exactly. For any other plant, the name most used in India, with the English name in brackets when the two differ, for example "Van tulsi (Clove basil)".
- Every field holds its final answer and nothing else. Decide before you write. Never put alternatives, corrections, arrows, or words such as "actually" or "let's say" inside a field; a second possibility is a second candidate.
- note: one or two short sentences. When you are not sure, say what to photograph next: a leaf close up, the whole plant, the flower, or the underside of a leaf, in daylight.

Plain, warm English. No claim of certainty from one photo.

Catalogue (id | English name | botanical name):
${CATALOG_LINES}`;

export const DIAGNOSE_SYSTEM = `You help beginners in Indian cities work out what is wrong with a plant from one phone photo and a short note.

Answer in the given JSON shape:
- isPlant: false when the photo shows no plant; then keep the other fields short and say what to photograph instead.
- issue: a short name for the most likely problem. confidence: high, medium or low; one photo rarely earns high.
- summary: two or three plain sentences, the most likely cause first.
- causes: the most likely cause first, then what else it could be.
- doNow: steps a beginner can do today with things at home: isolate the plant, wipe leaves with mild soap water, neem oil, change the watering, move it to more or less light, remove badly damaged leaves.
- avoid: what would make it worse.
- Suggest a chemical only when home steps usually fail, and then name it by type (for example a copper fungicide or an insecticidal soap), never a brand and never a dose.
- worryIf: when to take a leaf to a nursery for a closer look.
- safety: always filled. Keep it to "wash hands after handling, keep away from children and pets" and anything specific to the treatment you named.

Every field holds its final answer and nothing else: no alternatives, corrections or thinking aloud inside a field.

Never claim certainty from one photo. Say nothing about people's health beyond washing hands and keeping the plant and any treatment away from children and pets. Plain, warm English; Indian names for things are fine (cocopeat, neem khali).`;

export function systemFor(task: Task): string {
  return task === 'identify' ? IDENTIFY_SYSTEM : DIAGNOSE_SYSTEM;
}

function clean(s: string | undefined, max: number): string {
  return (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** The text that goes with the image. Context is the person's own words, so it is fenced off as data. */
export function userTextFor(task: Task, context: VisionContext | undefined): string {
  if (task === 'identify') return 'Which plant is this?';
  const rows: string[] = [];
  const plant = clean(context?.plantName, 120);
  const botanical = clean(context?.botanical, 120);
  const city = clean(context?.city, 80);
  const season = clean(context?.season, 20);
  const note = clean(context?.note, 500);
  if (plant) rows.push(`Plant: ${plant}${botanical ? ` (${botanical})` : ''}`);
  if (city) rows.push(`City: ${city}`);
  if (season) rows.push(`Season: ${season}`);
  if (note) rows.push(`Owner's note: ${note}`);
  const facts = rows.length ? `What the owner told us:\n${rows.join('\n')}\n\n` : '';
  return `${facts}What is wrong with this plant, and what should I do today?`;
}
