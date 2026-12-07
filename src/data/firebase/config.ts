// The Firebase web config from import.meta.env, and the choices that depend on the page's host.
// No import from the `firebase` package here: this file is safe to load in the demo.

export type FirebaseEnv = {
  VITE_FIREBASE_API_KEY?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_APP_ID?: string;
  VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  VITE_FIREBASE_MEASUREMENT_ID?: string;
};

export type FirebaseWebConfig = {
  apiKey: string;
  projectId: string;
  appId: string;
  messagingSenderId: string;
  authDomain: string;
  measurementId?: string;
};

/** localhost, 127.0.0.1, ::1 and *.localhost: the dev machine, where Google sign-in uses a popup. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost');
}

/**
 * `authDomain` is the page's own host (Firebase's "proxy auth requests" option: dist/vercel.json forwards
 * `/__/auth/` to the project's firebaseapp.com domain), except on localhost, where it is that domain itself.
 */
export function authDomainFor(projectId: string, loc: { host: string; hostname: string }): string {
  return isLocalHost(loc.hostname) ? `${projectId}.firebaseapp.com` : loc.host;
}

export function firebaseConfig(env: FirebaseEnv, loc: { host: string; hostname: string }): FirebaseWebConfig {
  const projectId = env.VITE_FIREBASE_PROJECT_ID ?? '';
  const config: FirebaseWebConfig = {
    apiKey: env.VITE_FIREBASE_API_KEY ?? '',
    projectId,
    appId: env.VITE_FIREBASE_APP_ID ?? '',
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
    authDomain: authDomainFor(projectId, loc),
  };
  if (env.VITE_FIREBASE_MEASUREMENT_ID) config.measurementId = env.VITE_FIREBASE_MEASUREMENT_ID;
  return config;
}

export function pageLocation(): { host: string; hostname: string } {
  if (typeof location === 'undefined') return { host: 'localhost', hostname: 'localhost' };
  return { host: location.host, hostname: location.hostname };
}
