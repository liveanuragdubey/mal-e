// Onboarding (s13): sign-in, invite code, consent and city. Importing this file registers the `gate`
// slot; the integrator adds `import '../onboarding';` to src/app/mount.ts.
import { registerSlot } from '../app/slots';
import { Gate } from './Gate';

registerSlot('gate', Gate);

export { Gate };
export { signOut, normalizeCode, cityRecord } from './actions';
export { whereAmI, welcomeMode, type Where, type WhereFacts } from './where';
