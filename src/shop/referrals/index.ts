// Referrals (s27): registers the `post.attach` slot and exports the /referrals screen.
// The feed (s23) imports recordTap from './taps' directly.
import { registerSlot } from '../../app/slots';
import { AttachPicker } from './AttachPicker';

registerSlot('post.attach', AttachPicker);

export { AttachPicker } from './AttachPicker';
export type { Attach, AttachPickerProps } from './AttachPicker';
export { ReferralsScreen, REWARD_LINE, HONEST_LINE } from './ReferralsScreen';
export { recordTap } from './taps';
export type { TapInput, TapServices } from './taps';
export { tapDoc, tapIdFor } from './docs';
