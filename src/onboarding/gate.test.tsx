import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyticsState, setAnalyticsAllowed, track } from '../analytics/core';
import { hasSlot } from '../app/slots';
import { ensureDemoSeed } from '../data/core/demo';
import { createLocalAuth, LOCAL_USER } from '../data/core/localAuth';
import { createLocalStore } from '../data/core/localStore';
import { createLocalServices } from '../data/core/services';
import { PRIVACY_ROWS } from '../domain/privacy';
import { StoreError } from '../data/core/store';
import type { Profile } from '../domain/types';
import { __resetDeleteForTest, CONNECTION_TEXT, deleteEverything, FINISH_TITLE, markPendingDelete, readPendingDelete, REAUTH_TEXT } from '../settings/deleteAll';
import { CITIES } from '../catalog/core';
import { signOut } from './actions';
import './index';
import { DELETED_LINE } from './Gate';
import { CODE_REFUSED, LOCATION_REFUSED, USAGE_NOTE } from './Steps';
import { freshAnalytics, GOOD_CODE, makeCore, profile, renderGate, setUserAgent, UA, USER, type Sent } from './testkit';

let sink: ReturnType<typeof freshAnalytics>;
const names = (sent: Sent[]) => sent.map((s) => s.name);

beforeEach(() => {
  sink = freshAnalytics();
  setUserAgent(UA.desktop);
  __resetDeleteForTest();
});

afterEach(() => {
  cleanup();
  __resetDeleteForTest();
  sessionStorage.clear();
  Reflect.deleteProperty(window.navigator, 'geolocation');
});

function type(testId: string, value: string) {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

describe('gate (R-18, R-29, R-32, R-52, R-53)', () => {
  it('index.ts registers the gate slot', () => {
    expect(hasSlot('gate')).toBe(true);
  });

  it('walks sign-in, invite, consent and city in order, then shows the app, firing each funnel event once', async () => {
    const core = makeCore(null);
    renderGate(core);

    await screen.findByTestId('screen-welcome');
    expect(screen.queryByTestId('app-inside')).toBeNull();
    fireEvent.click(screen.getByTestId('act-sign-in'));

    await screen.findByTestId('screen-invite');
    expect(screen.queryByTestId('app-inside')).toBeNull();
    expect(screen.getByText(LOCAL_USER.uid)).toBeTruthy();
    type('invite-code', '  mint42 ');
    fireEvent.click(screen.getByTestId('act-join-invite'));

    await screen.findByTestId('screen-consent');
    expect(screen.queryByTestId('app-inside')).toBeNull();
    fireEvent.click(screen.getByTestId('consent-agree'));
    fireEvent.click(screen.getByTestId('act-agree-consent'));

    await screen.findByTestId('screen-city');
    expect(screen.queryByTestId('app-inside')).toBeNull();
    type('city-search', 'gurgaon');
    fireEvent.click(screen.getByTestId('city-gurugram'));
    fireEvent.click(screen.getByTestId('act-save-city'));

    await screen.findByTestId('app-inside');
    const member = await core.store.get<{ code: string; uid?: string }>(`members/${LOCAL_USER.uid}`);
    expect(member?.code).toBe(GOOD_CODE);
    expect(member?.uid).toBe(LOCAL_USER.uid); // s39: the admin's counts cleanup reads it
    const p = await core.store.get<Profile>(`users/${LOCAL_USER.uid}`);
    expect(p?.city?.id).toBe('gurugram');
    expect(typeof p?.consentAt).toBe('number');

    await waitFor(() => expect(names(sink.sent)).toEqual(['welcome_shown', 'sign_in_done', 'invite_ok', 'consent_done', 'city_set']));
    expect(sink.sent[1]!.params).toMatchObject({ method: 'google' });
    expect(sink.sent[2]!.params).not.toHaveProperty('code');
    expect(sink.sent[4]!.params).toMatchObject({ city: 'Gurugram', how: 'search' });
    expect(JSON.stringify(sink.sent)).not.toContain(GOOD_CODE);
    expect(JSON.stringify(sink.sent)).not.toContain(LOCAL_USER.uid);
  });

  it('in demo mode renders the app at once and fires nothing', async () => {
    const core = createLocalServices({ demo: true });
    await ensureDemoSeed(core.store, 1_700_000_000_000);
    renderGate(core);
    await screen.findByTestId('app-inside');
    expect(screen.queryByTestId('screen-welcome')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(sink.sent).toEqual([]);
    expect(sessionStorage.length).toBe(0);
  });

  it('lets an admin past the invite step with no code', async () => {
    const core = makeCore(USER);
    await core.store.set(`admins/${USER.uid}`, { at: 1 });
    renderGate(core);
    await screen.findByTestId('screen-consent');
  });

  it('skips steps already done', async () => {
    const core = makeCore(USER);
    await core.store.set(`members/${USER.uid}`, { code: GOOD_CODE, joinedAt: 1 });
    await core.store.set(`users/${USER.uid}`, profile({ consentAt: 1, analyticsOn: true }));
    renderGate(core);
    await screen.findByTestId('screen-city');
  });
});

describe('invite step', () => {
  it('a refused code says so; an accepted one (trimmed, upper-cased) moves on', async () => {
    const core = makeCore(USER);
    renderGate(core);
    await screen.findByTestId('screen-invite');
    expect(screen.getByText(USER.uid)).toBeTruthy();

    type('invite-code', 'wrong-1');
    fireEvent.click(screen.getByTestId('act-join-invite'));
    expect(await screen.findByText(CODE_REFUSED)).toBeTruthy();
    expect(await core.store.get(`members/${USER.uid}`)).toBeNull();
    expect(screen.getByTestId('screen-invite')).toBeTruthy();

    type('invite-code', ' Mint42\n');
    fireEvent.submit(screen.getByTestId('invite-form'));
    await screen.findByTestId('screen-consent');
    expect(await core.store.get(`members/${USER.uid}`)).toMatchObject({ code: 'MINT42' });
    expect(names(sink.sent)).toEqual([]); // queued until consent
  });

  it('"Use another account" signs out back to the Welcome step', async () => {
    const core = makeCore(USER);
    renderGate(core);
    await screen.findByTestId('screen-invite');
    fireEvent.click(screen.getByTestId('act-sign-out'));
    await screen.findByTestId('screen-welcome');
    expect(core.auth.user()).toBeNull();
  });
});

describe('consent step (R-54, D15)', () => {
  async function atConsent() {
    const core = makeCore(USER);
    await core.store.set(`members/${USER.uid}`, { code: GOOD_CODE, joinedAt: 1 });
    renderGate(core);
    await screen.findByTestId('screen-consent');
    return core;
  }

  it('lists every privacy row, points usage counts to Settings, and has no analytics switch', async () => {
    await atConsent();
    const list = screen.getByTestId('privacy-rows');
    expect(list.querySelectorAll('li').length).toBe(PRIVACY_ROWS.length);
    for (const r of PRIVACY_ROWS) expect(screen.getByText(r.what)).toBeTruthy();
    expect(PRIVACY_ROWS.some((r) => /usage counts/i.test(r.what))).toBe(true);
    expect(screen.getByTestId('usage-note').textContent).toBe(USAGE_NOTE);
    expect(USAGE_NOTE).toMatch(/on/);
    expect(USAGE_NOTE).toMatch(/Settings/);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.queryByText(/analytics switch|turn analytics/i)).toBeNull();
  });

  it('keeps Continue disabled until "I agree", then saves consentAt with analyticsOn true and allows analytics', async () => {
    const core = await atConsent();
    const btn = screen.getByTestId('act-agree-consent') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(await core.store.get(`users/${USER.uid}`)).toBeNull();

    fireEvent.click(screen.getByLabelText('I agree'));
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await screen.findByTestId('screen-city');
    const p = await core.store.get<Profile>(`users/${USER.uid}`);
    expect(p).toMatchObject({ uid: USER.uid, displayName: USER.displayName, analyticsOn: true, city: null, isSeller: false });
    expect(typeof p?.consentAt).toBe('number');
    expect(p).not.toHaveProperty('photoUrl');
    await waitFor(() => expect(analyticsState()).toBe('on'));
    await waitFor(() => expect(names(sink.sent)).toEqual(['consent_done']));
  });

  it('patches an existing profile without touching its other fields', async () => {
    const core = makeCore(USER);
    await core.store.set(`members/${USER.uid}`, { code: GOOD_CODE, joinedAt: 1 });
    await core.store.set(`users/${USER.uid}`, profile({ isSeller: true, createdAt: 5 }));
    renderGate(core);
    await screen.findByTestId('screen-consent');
    fireEvent.click(screen.getByTestId('consent-agree'));
    fireEvent.click(screen.getByTestId('act-agree-consent'));
    await screen.findByTestId('screen-city');
    expect(await core.store.get(`users/${USER.uid}`)).toMatchObject({ isSeller: true, createdAt: 5, analyticsOn: true });
  });
});

describe('city step', () => {
  async function atCity() {
    const core = makeCore(USER);
    await core.store.set(`members/${USER.uid}`, { code: GOOD_CODE, joinedAt: 1 });
    await core.store.set(`users/${USER.uid}`, profile({ consentAt: 1, analyticsOn: true }));
    renderGate(core);
    await screen.findByTestId('screen-city');
    return core;
  }

  it('finds Gurugram for "gurgaon" and Bengaluru for "bangalore"', async () => {
    await atCity();
    type('city-search', 'gurgaon');
    expect(screen.getByTestId('city-gurugram').textContent).toContain('Gurugram');
    type('city-search', 'bangalore');
    expect(screen.getByTestId('city-bengaluru').textContent).toContain('Bengaluru');
  });

  it('saves the top match when the form is submitted with nothing picked', async () => {
    const core = await atCity();
    type('city-search', 'bangalore');
    fireEvent.submit(screen.getByTestId('city-form'));
    await screen.findByTestId('app-inside');
    expect((await core.store.get<Profile>(`users/${USER.uid}`))?.city?.id).toBe('bengaluru');
  });

  it('"Use my location" stores the nearest city with the city\'s own coordinates, never the phone\'s', async () => {
    const core = await atCity();
    const phone = { latitude: 12.935217, longitude: 77.624481 };
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: phone } as GeolocationPosition) },
    });
    fireEvent.click(screen.getByTestId('act-use-location'));
    await screen.findByTestId('app-inside');
    const city = (await core.store.get<Profile>(`users/${USER.uid}`))!.city!;
    const listed = CITIES.find((c) => c.id === 'bengaluru')!;
    expect(city).toEqual({ id: listed.id, name: listed.name, state: listed.state, lat: listed.lat, lng: listed.lng, zone: listed.zone });
    expect(city.lat).toBe(Math.round(city.lat * 100) / 100);
    expect(city.lng).toBe(Math.round(city.lng * 100) / 100);
    expect(city.lat).not.toBe(phone.latitude);
    expect(city.lng).not.toBe(phone.longitude);
    // The city's name goes out once consent is given (here the app's tracker would allow it); coordinates never do.
    setAnalyticsAllowed(true);
    await waitFor(() => expect(names(sink.sent)).toContain('city_set'));
    const ev = sink.sent.find((s) => s.name === 'city_set')!;
    expect(ev.params).toMatchObject({ city: 'Bengaluru', how: 'location' });
    expect(JSON.stringify(sink.sent)).not.toMatch(/12\.9|77\.6/);
  });

  it('a refused location permission asks for a search', async () => {
    await atCity();
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (_ok: PositionCallback, no: PositionErrorCallback) => no({ code: 1 } as GeolocationPositionError) },
    });
    fireEvent.click(screen.getByTestId('act-use-location'));
    expect(await screen.findByText(LOCATION_REFUSED)).toBeTruthy();
    expect(screen.getByTestId('screen-city')).toBeTruthy();
  });
});

describe('sign-out', () => {
  it('switches analytics off first: after sign-out the state is off and track sends nothing', async () => {
    const core = makeCore(USER);
    setAnalyticsAllowed(true);
    await waitFor(() => expect(analyticsState()).toBe('on'));
    track('invite_ok');
    expect(names(sink.sent)).toEqual(['invite_ok']);

    await act(async () => signOut(core.auth));
    expect(core.auth.user()).toBeNull();
    expect(analyticsState()).toBe('off');
    track('welcome_shown');
    await new Promise((r) => setTimeout(r, 10));
    expect(names(sink.sent)).toEqual(['invite_ok']);
  });
});

describe('Finish deleting your account (s38, data-1)', () => {
  /** A member who is all set up, with a garden of one plant, and an auth that knows its sign-in time. */
  async function member(signedIn: number | null) {
    // A store with no stand-in rules: the testkit's refuses every members/ write without the code, deletes included.
    const auth = createLocalAuth({ user: USER, persistKey: null });
    const core = createLocalServices({ store: createLocalStore({ persist: false }), auth }) as ReturnType<typeof makeCore>;
    Object.assign(core.auth, { signedInAt: async () => signedIn });
    await core.store.set(`members/${USER.uid}`, { code: GOOD_CODE, joinedAt: 1 });
    const city = CITIES.find((c) => c.id === 'gurugram')!;
    await core.store.set(`users/${USER.uid}`, profile({ consentAt: 1, analyticsOn: true, city }));
    await core.store.put(`users/${USER.uid}/plants`, { id: 'pl1', catalogId: 'tulsi', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: 1, updatedAt: 1 });
    return core;
  }

  it('when the account step fails after the data is gone, the gate shows Finish in place of the invite step, and its retry completes', async () => {
    const core = await member(Date.now());
    let calls = 0;
    const del = vi.spyOn(core.auth, 'deleteAccount').mockImplementation(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('offline'), { code: 'auth/network-request-failed' });
      core.auth.setUser(null);
    });
    renderGate(core);
    await screen.findByTestId('app-inside');

    let first: Awaited<ReturnType<typeof deleteEverything>> | null = null;
    await act(async () => {
      first = await deleteEverything({ ...core, uid: USER.uid });
    });
    expect(first).toMatchObject({ ok: false, failedAt: 'account' });
    expect(await core.store.get(`members/${USER.uid}`)).toBeNull();
    expect(await core.store.get(`users/${USER.uid}`)).toBeNull();
    expect(readPendingDelete()?.uid).toBe(USER.uid);

    await screen.findByTestId('screen-finish-delete');
    expect(screen.queryByTestId('screen-invite')).toBeNull();
    expect(screen.getByTestId('act-finish-delete').textContent).toBe('Try again');
    expect(document.body.textContent).toContain(FINISH_TITLE);

    await act(async () => {
      fireEvent.click(screen.getByTestId('act-finish-delete'));
    });
    await screen.findByTestId('screen-deleted');
    expect(del).toHaveBeenCalledTimes(2);
    expect(core.auth.user()).toBeNull();
    expect(readPendingDelete()).toBeNull();
    expect(screen.getByTestId('deleted-done').textContent).toBe(DELETED_LINE);
    fireEvent.click(screen.getByTestId('act-open-welcome'));
    await screen.findByTestId('screen-welcome');
  });

  it('the account step needs a sign-in and the redirect is away: the gate shows the sign-in note, never the invite step', async () => {
    const core = await member(Date.now());
    vi.spyOn(core.auth, 'deleteAccount').mockRejectedValue(new StoreError('requires-recent-login'));
    vi.spyOn(core.auth, 'signIn').mockImplementation(() => new Promise<void>(() => undefined));
    renderGate(core);
    await screen.findByTestId('app-inside');
    await act(async () => {
      void deleteEverything({ ...core, uid: USER.uid });
    });
    await waitFor(async () => expect(await core.store.get(`members/${USER.uid}`)).toBeNull());
    expect((await screen.findByTestId('finish-status')).textContent).toBe(REAUTH_TEXT);
    expect(screen.queryByTestId('screen-invite')).toBeNull();
    expect(readPendingDelete()?.uid).toBe(USER.uid);
  });

  it('back from the redirect with the marker and a fresh sign-in: the gate finishes at once', async () => {
    const core = makeCore(USER);
    Object.assign(core.auth, { signedInAt: async () => Date.now() - 5_000 });
    markPendingDelete(USER.uid, Date.now() - 60_000);
    const del = vi.spyOn(core.auth, 'deleteAccount');
    renderGate(core);
    await screen.findByTestId('screen-deleted');
    expect(del).toHaveBeenCalledTimes(1);
    expect(readPendingDelete()).toBeNull();
  });

  it('a marker with an old sign-in waits for the button, which signs in again and finishes', async () => {
    const core = makeCore(USER);
    markPendingDelete(USER.uid, Date.now() - 60_000);
    const signIn = vi.spyOn(core.auth, 'signIn');
    const del = vi.spyOn(core.auth, 'deleteAccount');
    renderGate(core);
    const btn = await screen.findByTestId('act-finish-delete');
    expect(btn.textContent).toBe(FINISH_TITLE);
    await new Promise((r) => setTimeout(r, 20));
    expect(del).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(btn);
    });
    await screen.findByTestId('screen-deleted');
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('s44: a write still waiting for the server stops the finish step with the connection message; the sign-in record stays until it lands', async () => {
    const core = await member(Date.now());
    await core.store.remove(`users/${USER.uid}/plants/pl1`);
    await core.store.remove(`users/${USER.uid}`);
    await core.store.remove(`members/${USER.uid}`);
    let waiting = 1;
    Object.assign(core.store, { pendingWrites: () => waiting });
    markPendingDelete(USER.uid, Date.now() - 60_000);
    const del = vi.spyOn(core.auth, 'deleteAccount');
    renderGate(core);
    expect((await screen.findByTestId('finish-failed')).textContent).toBe(CONNECTION_TEXT);
    expect(del).not.toHaveBeenCalled();
    expect(readPendingDelete()?.uid).toBe(USER.uid);
    expect(screen.getByTestId('act-finish-delete').textContent).toBe('Try again');

    waiting = 0;
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-finish-delete'));
    });
    await screen.findByTestId('screen-deleted');
    expect(del).toHaveBeenCalledTimes(1);
  });

  it("another person's marker does not change this person's invite step", async () => {
    const core = makeCore(USER);
    markPendingDelete('u-someone-else', Date.now());
    renderGate(core);
    await screen.findByTestId('screen-invite');
  });
});
