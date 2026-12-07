// Registers the Firebase adapter (src/app/mount.ts imports this file). The adapter itself, and every
// module of the `firebase` package with it, loads through a dynamic import only when src/data/core
// picks it: VITE_FIREBASE_PROJECT_ID set and no `?demo=1`.

import { registerAdapter, type AdapterFactory } from '../core/adapters';

export const firebaseFactory: AdapterFactory = async (opts) => {
  const { createFirebaseServices } = await import('./adapter');
  return createFirebaseServices(opts);
};

registerAdapter('firebase', firebaseFactory);
