import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyticsState, setAnalyticsAllowed, track } from '../analytics/core';
import { hasSlot } from '../app/slots';
import { ensureDemoSeed } from '../data/core/demo';
import { LOCAL_USER } from '../data/core/localAuth';
import { createLocalServices } from '../data/core/services';
import { PRIVACY_ROWS } from '../domain/privacy';
import type { Profile } from '../domain/types';
import { CITIES } from '../catalog/core';
import { signOut } from './actions';
import './index';
import { CODE_REFUSED, LOCATION_REFUSED, USAGE_NOTE } from './Steps';
import { freshAnalytics, GOOD_CODE, makeCore, profile, renderGate, setUserAgent, UA, USER, type Sent } from './testkit';

let sink: ReturnType<typeof freshAnalytics>;
const names = (sent: Sent[]) => sent.map((s) => s.name);

beforeEach(() => {
  sink = freshAnalytics();
  setUserAgent(UA.desktop);
});

afterEach(() => {
  cleanup();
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
    const member = await core.store.get<{ code: string }>(`members/${LOCAL_USER.uid}`);
    expect(member?.code).toBe(GOOD_CODE);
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
