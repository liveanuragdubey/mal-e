// From the model's flat record to the catalogue's shape. `cleanCare` (shared with the screens) holds every
// number to its range and drops a record with a hole in it; tidy.ts then keeps it only when the plant
// built from it passes the catalogue's own validator.
import { cleanCare } from '../src/catalog/core/aiGuide';
import type { CareGuide } from '../src/domain/types';
import type { CareWire } from './schemas';

export function careFromWire(w: CareWire): CareGuide | null {
  return cleanCare({
    hindi: w.hindi,
    hinglish: w.hinglish,
    aliases: w.aliases,
    group: w.group,
    kind: w.kind,
    easy: w.easy,
    where: w.where,
    light: { text: w.light, why: w.lightWhy, need: w.lightNeed, ok: w.lightOk },
    water: {
      text: w.water,
      why: w.waterWhy,
      everyDays: { summer: w.daysSummer, monsoon: w.daysMonsoon, autumn: w.daysAutumn, winter: w.daysWinter },
      overSigns: w.overSigns,
      underSigns: w.underSigns,
    },
    soil: { text: w.soil, why: w.soilWhy, mix: w.soilMix },
    aeration: { text: w.air, why: w.airWhy },
    fertiliser: { text: w.feed, why: w.feedWhy, everyWeeks: w.feedWeeks, months: w.feedMonths },
    pruning: { text: w.prune, why: w.pruneWhy, months: w.pruneMonths },
    repotting: { text: w.repot, why: w.repotWhy, everyMonths: w.repotMonths },
    propagation: { text: w.grow, why: w.growWhy, methods: w.growBy },
    support: { text: w.support, why: w.supportWhy },
    pests: { text: w.pests, chemical: w.chemical },
    toxicity: { pets: w.toxPets, children: w.toxKids, text: w.tox },
    maturity: { flowers: w.flowers, fruits: w.fruits, bloomMonths: w.bloomMonths, note: w.maturity },
  });
}
