// One Firebase app for the page, shared by the store, auth and the analytics sink.
// `firebase/app` is loaded only when something asks for the app, so the demo and a build with no
// project never download it.

import type { FirebaseApp } from 'firebase/app';
import { firebaseConfig, pageLocation, type FirebaseEnv } from './config';

let appPromise: Promise<FirebaseApp> | null = null;

export function getFirebaseApp(env: FirebaseEnv = import.meta.env): Promise<FirebaseApp> {
  appPromise ??= (async () => {
    const { getApps, initializeApp } = await import('firebase/app');
    const existing = getApps()[0];
    if (existing) return existing;
    return initializeApp(firebaseConfig(env, pageLocation()));
  })().catch((e: unknown) => {
    appPromise = null; // a failed chunk load may be retried
    throw e;
  });
  return appPromise;
}

/** Tests: forget the cached app. */
export function __resetFirebaseAppForTest(): void {
  appPromise = null;
}
