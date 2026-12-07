// Photo help (s15): identify and diagnose. Registers the `plant.health` slot and exports the screen.
import { registerSlot } from '../app/slots';
import { PlantHealth } from './HealthSlot';

registerSlot('plant.health', PlantHealth);

export { PhotoHelpScreen } from './PhotoHelpScreen';
export { PlantHealth } from './HealthSlot';
export { askVision, VisionError } from './client';
export type { VisionAnswer, VisionContext, VisionDeps, VisionErrorKind, VisionTask } from './client';
