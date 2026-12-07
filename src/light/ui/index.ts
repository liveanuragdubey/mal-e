// Spaces and their light (s12): the space screen and the `fit.badge` and `space.picker` slots.
import { registerSlot } from '../../app/slots';
import { FitBadge, SpacePicker } from './slots';

registerSlot('fit.badge', FitBadge);
registerSlot('space.picker', SpacePicker);

export { SpaceScreen } from './SpaceScreen';
export { FitBadge, SpacePicker } from './slots';
export { saveNewSpace, patchSpace, deleteSpace, removeLightPhoto } from './actions';
export { addLightPhoto } from './LightPhotos';
