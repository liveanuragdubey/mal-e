// Auth for the local adapter: no network. The demo starts signed in as the demo user; a local build
// with no Firebase project signs in a local user on this phone only.

import { StoreError, type Auth, type AuthUser } from './store';

export const LOCAL_USER: AuthUser = { uid: 'local-user', displayName: 'You' };

export type LocalAuthOptions = {
  /** The user at start (the demo user in demo mode). */
  user?: AuthUser | null;
  /** localStorage key that keeps the signed-in user across reloads; null keeps nothing. */
  persistKey?: string | null;
  storage?: Storage | null;
};

function safeLocal(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function createLocalAuth(opts: LocalAuthOptions = {}): Auth & { setUser(u: AuthUser | null): void } {
  const storage = opts.persistKey ? (opts.storage === undefined ? safeLocal() : opts.storage) : null;
  const key = opts.persistKey ?? null;
  let current: AuthUser | null = opts.user ?? null;
  if (current === null && storage && key) {
    try {
      const saved = storage.getItem(key);
      if (saved) current = JSON.parse(saved) as AuthUser;
    } catch {
      current = null;
    }
  }
  const listeners = new Set<() => void>();

  function setUser(u: AuthUser | null): void {
    current = u;
    if (storage && key) {
      try {
        if (u) storage.setItem(key, JSON.stringify(u));
        else storage.removeItem(key);
      } catch {
        // storage full or blocked: the session still works
      }
    }
    for (const fn of [...listeners]) fn();
  }

  return {
    setUser,
    user: () => current,
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async signIn() {
      setUser(current ?? LOCAL_USER);
    },
    async signInWithEmail(email, password, _mode) {
      if (!email.includes('@') || password.length < 8) throw new StoreError('invalid-argument', 'Email or password not accepted');
      setUser({ uid: LOCAL_USER.uid, displayName: email.split('@')[0] ?? LOCAL_USER.displayName });
    },
    async signOut() {
      setUser(null);
    },
    async idToken() {
      return null;
    },
    async deleteAccount() {
      setUser(null);
    },
  };
}
