import { describe, expect, it, vi } from 'vitest';
import type * as FA from 'firebase/auth';
import { authDomainFor, firebaseConfig, isLocalHost } from './config';
import { createFirebaseAuth, nameFromEmail, type AuthApi } from './firebaseAuth';

type FakeUser = {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  getIdToken: ReturnType<typeof vi.fn>;
};

function fakeUser(over: Partial<FakeUser> = {}): FakeUser {
  return {
    uid: 'u-meera',
    displayName: 'Meera Joshi',
    email: null,
    photoURL: null,
    getIdToken: vi.fn(async (force?: boolean) => (force ? 'token-fresh' : 'token-1')),
    ...over,
  };
}

function setup(hostname: string, user: FakeUser | null = null) {
  const auth = { currentUser: user as unknown } as { currentUser: unknown };
  let stateCb: (() => void) | null = null;
  class Provider {
    params: Record<string, string> = {};
    setCustomParameters(p: Record<string, string>) {
      this.params = p;
      return this;
    }
  }
  const api = {
    GoogleAuthProvider: Provider,
    getRedirectResult: vi.fn(async () => null),
    onAuthStateChanged: vi.fn((_a: unknown, cb: () => void) => {
      stateCb = cb;
      queueMicrotask(cb);
      return () => undefined;
    }),
    signInWithRedirect: vi.fn(async (_a: unknown, _p: unknown) => undefined),
    signInWithPopup: vi.fn(async () => ({ user: auth.currentUser })),
    signInWithEmailAndPassword: vi.fn(async (_a: unknown, email: string) => {
      auth.currentUser = fakeUser({ uid: 'u-email', displayName: 'Already Named', email });
      return { user: auth.currentUser };
    }),
    createUserWithEmailAndPassword: vi.fn(async (_a: unknown, email: string) => {
      auth.currentUser = fakeUser({ uid: 'u-new', displayName: null, email });
      return { user: auth.currentUser };
    }),
    updateProfile: vi.fn(async (u: FakeUser, p: { displayName?: string }) => {
      u.displayName = p.displayName ?? u.displayName;
    }),
    signOut: vi.fn(async () => {
      auth.currentUser = null;
      stateCb?.();
    }),
    deleteUser: vi.fn(async () => undefined),
  };
  const adapter = createFirebaseAuth(api as unknown as AuthApi, auth as unknown as FA.Auth, { hostname });
  return { api, auth, adapter, fireState: () => stateCb?.() };
}

describe('config', () => {
  it('authDomain is the page’s own host off localhost and the firebaseapp.com domain on localhost', () => {
    expect(authDomainFor('demo-mal-e', { host: 'mal-e.example.app', hostname: 'mal-e.example.app' })).toBe('mal-e.example.app');
    expect(authDomainFor('demo-mal-e', { host: 'shop.example.in:8443', hostname: 'shop.example.in' })).toBe('shop.example.in:8443');
    expect(authDomainFor('demo-mal-e', { host: 'localhost:5173', hostname: 'localhost' })).toBe('demo-mal-e.firebaseapp.com');
    expect(authDomainFor('demo-mal-e', { host: '127.0.0.1:4173', hostname: '127.0.0.1' })).toBe('demo-mal-e.firebaseapp.com');
    expect(isLocalHost('[::1]')).toBe(true);
    expect(isLocalHost('mal-e.example.app')).toBe(false);
  });

  it('reads the web config from the environment', () => {
    const c = firebaseConfig(
      {
        VITE_FIREBASE_API_KEY: 'key',
        VITE_FIREBASE_PROJECT_ID: 'demo-mal-e',
        VITE_FIREBASE_APP_ID: 'app',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '42',
        VITE_FIREBASE_MEASUREMENT_ID: 'G-TEST',
      },
      { host: 'mal-e.example.app', hostname: 'mal-e.example.app' },
    );
    expect(c).toEqual({ apiKey: 'key', projectId: 'demo-mal-e', appId: 'app', messagingSenderId: '42', authDomain: 'mal-e.example.app', measurementId: 'G-TEST' });
    expect('measurementId' in firebaseConfig({ VITE_FIREBASE_PROJECT_ID: 'p' }, { host: 'a.b', hostname: 'a.b' })).toBe(false);
  });
});

describe('Firebase auth adapter', () => {
  it('reads the redirect result once at start and is ready after the first auth state', async () => {
    const { api, adapter } = setup('mal-e.example.app');
    await adapter.ready;
    expect(api.getRedirectResult).toHaveBeenCalledTimes(1);
    expect(api.onAuthStateChanged).toHaveBeenCalledTimes(1);
  });

  it('a failed redirect result leaves the person signed out without throwing', async () => {
    const { api, adapter } = setup('mal-e.example.app');
    api.getRedirectResult.mockRejectedValueOnce({ code: 'auth/web-storage-unsupported' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const second = createFirebaseAuth(api as unknown as AuthApi, { currentUser: null } as unknown as FA.Auth, { hostname: 'x.example.app' });
    await expect(second.ready).resolves.toBeUndefined();
    expect(second.user()).toBeNull();
    warn.mockRestore();
    await adapter.ready;
  });

  it('Google sign-in uses a redirect off localhost and a popup on localhost', async () => {
    const off = setup('mal-e.example.app');
    await off.adapter.signIn();
    expect(off.api.signInWithRedirect).toHaveBeenCalledTimes(1);
    expect(off.api.signInWithPopup).not.toHaveBeenCalled();
    expect(off.api.signInWithRedirect.mock.calls[0]![1]).toBeInstanceOf(off.api.GoogleAuthProvider);

    const local = setup('localhost');
    await local.adapter.signIn();
    expect(local.api.signInWithPopup).toHaveBeenCalledTimes(1);
    expect(local.api.signInWithRedirect).not.toHaveBeenCalled();
  });

  it('user() maps the Firebase user; onChange follows the auth state', async () => {
    const { adapter, auth, api, fireState } = setup('mal-e.example.app', fakeUser({ photoURL: 'https://example.com/p.png' }));
    expect(adapter.user()).toEqual({ uid: 'u-meera', displayName: 'Meera Joshi', photoUrl: 'https://example.com/p.png' });
    const cb = vi.fn();
    const off = adapter.onChange(cb);
    await adapter.signOut();
    expect(api.signOut).toHaveBeenCalledTimes(1);
    expect(adapter.user()).toBeNull();
    expect(cb).toHaveBeenCalled();
    off();
    cb.mockClear();
    auth.currentUser = fakeUser();
    fireState();
    expect(cb).not.toHaveBeenCalled();
  });

  it('idToken() returns the current token, or null when signed out', async () => {
    const user = fakeUser();
    const { adapter, auth } = setup('mal-e.example.app', user);
    expect(await adapter.idToken()).toBe('token-1');
    expect(user.getIdToken).toHaveBeenCalledWith();
    auth.currentUser = null;
    expect(await adapter.idToken()).toBeNull();
  });

  it('signInWithEmail creates an account, names it from the address and refreshes the token', async () => {
    const { adapter, api } = setup('mal-e.example.app');
    const cb = vi.fn();
    adapter.onChange(cb);
    await adapter.signInWithEmail('kabir.rao@example.com', 'long-password', 'create');
    expect(api.createUserWithEmailAndPassword).toHaveBeenCalledWith(expect.anything(), 'kabir.rao@example.com', 'long-password');
    expect(api.signInWithEmailAndPassword).not.toHaveBeenCalled();
    expect(api.updateProfile).toHaveBeenCalledWith(expect.anything(), { displayName: 'kabir.rao' });
    expect(adapter.user()).toEqual({ uid: 'u-new', displayName: 'kabir.rao' });
    const u = (api.createUserWithEmailAndPassword.mock.results[0]!.value as Promise<{ user: FakeUser }>);
    expect((await u).user.getIdToken).toHaveBeenCalledWith(true);
    expect(cb).toHaveBeenCalled();
  });

  it('signInWithEmail signs in an existing account and keeps its name', async () => {
    const { adapter, api } = setup('mal-e.example.app');
    await adapter.signInWithEmail('asha@example.com', 'long-password', 'sign-in');
    expect(api.signInWithEmailAndPassword).toHaveBeenCalledWith(expect.anything(), 'asha@example.com', 'long-password');
    expect(api.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    expect(api.updateProfile).not.toHaveBeenCalled();
    expect(adapter.user()?.displayName).toBe('Already Named');
    expect(nameFromEmail('ravi@example.com')).toBe('ravi');
  });

  it('deleteAccount deletes the Firebase user', async () => {
    const user = fakeUser();
    const { adapter, api } = setup('mal-e.example.app', user);
    await adapter.deleteAccount();
    expect(api.deleteUser).toHaveBeenCalledWith(user);
  });

  it('deleteAccount maps auth/requires-recent-login to code requires-recent-login; other errors pass through', async () => {
    const { adapter, api } = setup('mal-e.example.app', fakeUser());
    api.deleteUser.mockRejectedValueOnce(Object.assign(new Error('old session'), { code: 'auth/requires-recent-login' }));
    await expect(adapter.deleteAccount()).rejects.toMatchObject({ name: 'StoreError', code: 'requires-recent-login' });
    api.deleteUser.mockRejectedValueOnce(Object.assign(new Error('net'), { code: 'auth/network-request-failed' }));
    await expect(adapter.deleteAccount()).rejects.toMatchObject({ code: 'auth/network-request-failed' });
  });

  it('deleteAccount with nobody signed in does nothing', async () => {
    const { adapter, api } = setup('mal-e.example.app', null);
    await adapter.deleteAccount();
    expect(api.deleteUser).not.toHaveBeenCalled();
  });
});
