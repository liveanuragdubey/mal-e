// The floor plan (s16, s56). The route `/garden/plan` shows PlanScreen; My garden shows the read-only
// preview through the slot `plan.preview`.
import { registerSlot } from '../app/slots';
import { PlanPreview } from './PlanPreview';

registerSlot('plan.preview', PlanPreview);

export { PlanScreen, layoutPlan } from './PlanScreen';
export { PlanPreview } from './PlanPreview';
export { setPlanPhoto, placeArea, putInSpace, adoptLoose } from './actions';
export { areaOf, fitMarkers, DEFAULT_AREA } from './areas';
export { toFraction } from './geometry';
export { DEMO_PLAN_URL, DEMO_PLAN_AREA, DEMO_PLAN_POS } from './demoPlan';
