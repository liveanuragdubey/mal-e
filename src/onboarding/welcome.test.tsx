import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAnalyticsAllowed } from '../analytics/core';
import './index';
import { freshAnalytics, makeCore, renderGate, setUserAgent, UA, type Sent } from './testkit';
import { welcomeMode, whereAmI } from './where';

let sink: ReturnType<typeof freshAnalytics>;
const names = (sent: Sent[]) => sent.map((s) => s.name);
const flat = { touch: 0, standalone: false };

beforeEach(() => {
  sink = freshAnalytics();
});

afterEach(() => {
  cleanup();
  setUserAgent(UA.desktop);
  sessionStorage.clear();
});

function expectDemoLink() {
  const demo = screen.getByTestId('act-try-demo') as HTMLAnchorElement;
  expect(demo.textContent).toBe('Try the demo');
  expect(demo.getAttribute('href')).toBe('/?demo=1');
}

describe('whereAmI (copy of install.html detect)', () => {
  it('sorts the usual places', () => {
    expect(whereAmI(UA.whatsappIphone, flat)).toEqual({ view: 'ios-inapp', app: 'WhatsApp' });
    expect(whereAmI(UA.iphoneSafari, flat)).toEqual({ view: 'ios-safari' });
    expect(whereAmI(UA.iphoneSafari, { touch: 5, standalone: true })).toEqual({ view: 'installed' });
    expect(whereAmI(UA.androidChrome, flat)).toEqual({ view: 'android-chrome' });
    expect(whereAmI(UA.androidInstagram, flat)).toEqual({ view: 'android-inapp', app: 'Instagram' });
    expect(whereAmI(UA.desktop, flat)).toEqual({ view: 'desktop' });
    // An iPad asking for the desktop site still counts as iOS.
    expect(whereAmI(UA.iphoneSafari.replace('iPhone; CPU iPhone OS 17_5 like Mac OS X', 'Macintosh; Intel Mac OS X 10_15_7'), { touch: 5, standalone: false })).toEqual({ view: 'ios-safari' });
  });

  it('maps places to the Welcome mode', () => {
    expect(welcomeMode({ view: 'ios-inapp', app: 'WhatsApp' })).toEqual({ kind: 'in-app', app: 'WhatsApp', ios: true });
    expect(welcomeMode({ view: 'android-inapp', app: 'Instagram' }).kind).toBe('in-app');
    expect(welcomeMode({ view: 'ios-safari' }).kind).toBe('install-first');
    for (const view of ['installed', 'android-chrome', 'desktop'] as const) expect(welcomeMode({ view }).kind).toBe('normal');
  });
});

describe('Welcome step (R-18)', () => {
  it('WhatsApp on iPhone: "Open in Safari first" to /install.html, no Google button, and Try the demo', async () => {
    setUserAgent(UA.whatsappIphone);
    const core = makeCore(null);
    const signIn = vi.spyOn(core.auth, 'signIn');
    renderGate(core);
    await screen.findByTestId('screen-welcome');
    expect(screen.getByRole('heading', { name: 'Open in Safari first' })).toBeTruthy();
    expect(screen.getByText(/Google does not allow sign-in inside WhatsApp's browser/)).toBeTruthy();
    expect(screen.getByTestId('act-open-install').getAttribute('href')).toBe('/install.html');
    expect(screen.queryByTestId('act-sign-in')).toBeNull();
    expect(screen.queryByText(/Continue with Google/)).toBeNull();
    expectDemoLink();
    expect(signIn).not.toHaveBeenCalled();
    setAnalyticsAllowed(true);
    await vi.waitFor(() => expect(names(sink.sent)).toEqual(['welcome_shown', 'install_prompt_shown']));
    expect(sink.sent[1]!.params).toMatchObject({ where: 'in_app_browser' });
  });

  it('Instagram on Android says Chrome', async () => {
    setUserAgent(UA.androidInstagram);
    renderGate(makeCore(null));
    await screen.findByTestId('screen-welcome');
    expect(screen.getByRole('heading', { name: 'Open in Chrome first' })).toBeTruthy();
    expect(screen.queryByTestId('act-sign-in')).toBeNull();
    expectDemoLink();
  });

  it('iPhone Safari outside the Home Screen: "Add to Home Screen first", a smaller "Continue in Safari", and Try the demo', async () => {
    setUserAgent(UA.iphoneSafari);
    const core = makeCore(null);
    renderGate(core);
    await screen.findByTestId('screen-welcome');
    const install = screen.getByTestId('act-open-install');
    expect(install.textContent).toBe('Add to Home Screen first');
    expect(install.getAttribute('href')).toBe('/install.html');
    expect(install.className).toContain('ui-btn--main');
    const cont = screen.getByTestId('act-continue-safari');
    expect(cont.textContent).toBe('Continue in Safari');
    expect(cont.className).toContain('onb-small');
    expect(cont.className).not.toContain('ui-btn--main');
    expect(screen.queryByTestId('act-sign-in')).toBeNull();
    expectDemoLink();

    fireEvent.click(cont);
    fireEvent.click(screen.getByTestId('act-sign-in'));
    await screen.findByTestId('screen-invite');
    setAnalyticsAllowed(true);
    await vi.waitFor(() => expect(names(sink.sent)).toEqual(['welcome_shown', 'install_prompt_shown', 'sign_in_done']));
    expect(sink.sent[1]!.params).toMatchObject({ where: 'ios_safari' });
  });

  it('desktop and Android Chrome: the normal Welcome with Google and Try the demo, no email form while AUTH_EMAIL is off', async () => {
    for (const ua of [UA.desktop, UA.androidChrome]) {
      setUserAgent(ua);
      renderGate(makeCore(null));
      await screen.findByTestId('screen-welcome');
      expect(screen.getByTestId('act-sign-in').textContent).toContain('Continue with Google');
      expect(screen.queryByTestId('act-open-install')).toBeNull();
      expect(screen.queryByTestId('act-use-email')).toBeNull();
      expectDemoLink();
      cleanup();
    }
  });
});
