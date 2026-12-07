// Builds `{ store, auth }` on Firebase. Loaded only through the dynamic import in ./index.ts, and it
// loads `firebase/auth` and `firebase/firestore` itself with dynamic imports, so nothing from the
// `firebase` package is fetched in the demo or in a build with no VITE_FIREBASE_PROJECT_ID.

import type * as FS from 'firebase/firestore';
import type { AdapterFactory } from '../core/adapters';
import { getFirebaseApp } from './app';
import { createFirebaseAuth } from './firebaseAuth';
import { createFirestoreStore } from './firestoreStore';

/** How long the first screen waits for the saved sign-in before it shows what it has. */
const AUTH_WAIT_MS = 8000;

export const createFirebaseServices: AdapterFactory = async () => {
  const [app, authMod, fsMod] = await Promise.all([getFirebaseApp(), import('firebase/auth'), import('firebase/firestore')]);

  let db: FS.Firestore;
  try {
    // Offline use: documents are cached in IndexedDB and shared by every open tab.
    db = fsMod.initializeFirestore(app, {
      localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true,
    });
  } catch {
    db = fsMod.getFirestore(app); // already initialised (a second call on the same page)
  }

  const fbAuth = authMod.getAuth(app);
  const auth = createFirebaseAuth(authMod, fbAuth);
  await Promise.race([auth.ready, new Promise((r) => setTimeout(r, AUTH_WAIT_MS))]);

  const store = createFirestoreStore(fsMod, db, { uid: () => fbAuth.currentUser?.uid ?? null });
  return { store, auth };
};
