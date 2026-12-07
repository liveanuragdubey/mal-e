// Care (s09): registers the `guide`, `plant.log` and `plant.expect` slots and exports Today and the engine.
import { registerSlot } from '../app/slots';
import { Guide } from './Guide';
import { PlantExpect, PlantLog } from './PlantSlots';

registerSlot('guide', Guide);
registerSlot('plant.log', PlantLog);
registerSlot('plant.expect', PlantExpect);

export { TodayScreen, entryName } from './Today';
export { Guide, GUIDE_TOPICS, TOX_LABEL, toxicLevel } from './Guide';
export { PlantLog, PlantExpect } from './PlantSlots';
export { SAFETY_LINE } from './safety';
export { addNote, logTask, reportGuide, skipWet, putOffTask, isPutOff, undoCare, deleteEvent } from './actions';
export {
  nextDue,
  dueTasks,
  expectation,
  waterGapDays,
  carePlantFor,
  generalProfile,
  isTopUp,
  repots,
  monthList,
  waterCheck,
  readAdj,
  seasonAdj,
  type CarePlant,
  type Due,
  type GeneralProfile,
} from './engine';
