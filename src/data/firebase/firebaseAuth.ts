// The Auth interface on Firebase Authentication. The functions of `firebase/auth` are passed in
// (loaded lazily by ./adapter.ts), so this file imports nothing from the `firebase` package at run time.
//
// Google sign-in: a redirect off localhost (authDomain is the page's own host, see ./config.ts, so the
// flow stays on the app's domain and works where third-party storage is blocked: Safari, installed web
// apps) and a popup on localhost, where no `/__/auth/` proxy exists.

import type * as FA from 'firebase/auth';
import { StoreError, type Auth, type AuthUser } from '../core/store';
import { isLocalHost } from './config';

export type AuthApi = Pick<
  typeof FA,
  | 'GoogleAuthProvider'
  | 'getRedirectResult'
  | 'onAuthStateChanged'
  | 'signInWithRedirect'
  | 'signInWithPopup'
  | 'signInWithEmailAndPassword'
  | 'createUserWithEmailAndPassword'
  | 'updateProfile'
  | 'signOut'
  | 'deleteUser'
>;

export type FirebaseAuthOptions = {
  /** The page's hostname; decides popup (localhost) or redirect. Default: location.hostname. */
  hostname?: string;
};

/** The name the rules compare with the token's `name`: the part of the address before the @. */
export function nameFromEmail(email: string): string {
  return email.split('@')[0]?.trim() || 'Gardener';
}

function toUser(u: FA.User | null): AuthUser | null {
  if (!u) return null;
  const out: AuthUser = { uid: u.uid, displayName: u.displayName ?? (u.email ? nameFromEmail(u.email) : '') };
  if (u.photoURL) out.photoUrl = u.photoURL;
  return out;
}

export type FirebaseAuthAdapter = Auth & {
  /** Resolves once the first auth state and any pending redirect result are known. */
  ready: Promise<void>;
};

export function createFirebaseAuth(api: AuthApi, auth: FA.Auth, opts: FirebaseAuthOptions = {}): FirebaseAuthAdapter {
  const hostname = opts.hostname ?? (typeof location !== 'undefined' ? location.hostname : 'localhost');
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch (e) {
        console.warn('auth listener failed', e);
      }
    }
  };

  let firstState: () => void = () => undefined;
  const stateKnown = new Promise<void>((resolve) => (firstState = resolve));
  api.onAuthStateChanged(auth, () => {
    firstState();
    notify();
  });

  // Once at start: finishes a Google redirect sign-in. Errors (a closed window, a blocked cookie) leave
  // the person signed out and are only logged; the sign-in step offers the button again.
  const redirect = api.getRedirectResult(auth).then(
    () => undefined,
    (e: unknown) => console.warn('Google sign-in did not finish:', (e as { code?: string })?.code ?? e),
  );

  return {
    ready: Promise.all([stateKnown, redirect]).then(() => undefined),

    user: () => toUser(auth.currentUser),

    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    async signIn() {
      const provider = new api.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      if (isLocalHost(hostname)) await api.signInWithPopup(auth, provider);
      else await api.signInWithRedirect(auth, provider);
    },

    async signInWithEmail(email, password, mode) {
      const cred =
        mode === 'create'
          ? await api.createUserWithEmailAndPassword(auth, email, password)
          : await api.signInWithEmailAndPassword(auth, email, password);
      const u = cred.user;
      if (!u.displayName) {
        await api.updateProfile(u, { displayName: nameFromEmail(email) });
        // The rules read the name from the token, so take a fresh one that carries it.
        await u.getIdToken(true);
        notify();
      }
    },

    async signOut() {
      await api.signOut(auth);
    },

    async idToken() {
      const u = auth.currentUser;
      return u ? u.getIdToken() : null;
    },

    async deleteAccount() {
      const u = auth.currentUser;
      if (!u) return;
      try {
        await api.deleteUser(u);
      } catch (e) {
        if ((e as { code?: unknown })?.code === 'auth/requires-recent-login') {
          throw new StoreError('requires-recent-login', 'Sign in again, then delete the account.');
        }
        throw e;
      }
    },
  };
}
