// Test fixtures: a made-up plant and entries. Only tests import this file.
import type { CatalogPlant } from '../catalog/core';
import type { CareEvent, Ms, PlantEntry } from '../domain/types';

export const DAY: Ms = 86_400_000;

/** Local noon on a date, so day arithmetic never crosses midnight by accident. */
export const at = (y: number, m: number, d: number): Ms => new Date(y, m - 1, d, 12).getTime();

export function fixturePlant(over: Partial<CatalogPlant> = {}): CatalogPlant {
  return {
    id: 'fixture-fern',
    botanical: 'Fixtura testensis',
    english: 'Test fern',
    hindi: 'परीक्षा',
    hinglish: ['test fern'],
    aliases: [],
    group: 'foliage',
    kind: 'fern',
    easy: 2,
    where: ['balcony'],
    light: { text: 'Keep it near a bright window.', why: 'Ferns grow under trees where light is soft all day.', need: 'bright-indirect', ok: ['bright-indirect', 'low'] },
    water: {
      text: 'Push a finger 2 cm into the soil and water when it is dry.',
      why: 'Fronds dry at the tips when the roots go thirsty for long.',
      everyDays: { summer: 3, monsoon: 3, autumn: 3, winter: 3 },
      overSigns: 'Soft grey stems at the base.',
      underSigns: 'Crisp brown frond tips.',
    },
    soil: { text: 'A light mix that drains in a minute.', why: 'Fine roots rot quickly in heavy clay that stays wet.', mix: '1 garden soil : 1 cocopeat : 1 compost' },
    aeration: { text: 'Keep the hole open and loosen the top soil.', why: 'A crust on top sends water off the edges of the pot.' },
    fertiliser: { text: 'Half a spoon of vermicompost each month in the warm months.', why: 'A small pot runs out of food within one growing season.', everyWeeks: 4, months: [3, 4, 5, 6, 7, 8, 9] },
    pruning: { text: 'Snip brown fronds at the base.', why: 'Old fronds shade the new ones and hide pests underneath.', months: [3] },
    repotting: { text: 'Move it to a pot 5 cm wider every two years.', why: 'Crowded roots dry the pot out within a single day.', everyMonths: 24 },
    propagation: { text: 'Divide the clump in March.', why: 'Each piece with roots grows into a full plant by monsoon.', methods: ['division'] },
    support: { text: 'No support needed.', why: 'The fronds arch on their own and need nothing to lean on.' },
    pests: { text: 'Wipe mealybugs off with neem oil and water.', chemical: false },
    toxicity: { pets: 'no-known', children: 'no-known', text: 'Not on the common lists of poisonous plants.', checked: false },
    maturity: { flowers: false, fruits: false, note: 'Grown for its fronds.' },
    ...over,
  };
}

export function fixtureEntry(over: Partial<PlantEntry> = {}): PlantEntry {
  return {
    id: 'entry-1',
    catalogId: 'fixture-fern',
    status: 'have',
    spaceId: null,
    waterAdjDays: 0,
    createdAt: at(2026, 1, 1),
    updatedAt: at(2026, 1, 1),
    ...over,
  };
}

export const ev = (plantId: string, kind: CareEvent['kind'], when: Ms, id = `${kind}-${when}`): CareEvent => ({ id, plantId, kind, at: when });
