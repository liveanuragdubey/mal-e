// Test helpers for the onboarding slice: services on a memory store, a recording analytics sink,
// and a page that renders the `gate` slot around stand-in app content.
import { render } from '@testing-library/react';
import { __resetForTest, __setEnvForTest, __setSinkForTest, type Sink } from '../analytics/core/gate';
import type { Params } from '../analytics/core/privacy';
import { SlotOr } from '../app/slots';
import { createLocalAuth } from '../data/core/localAuth';
import { createLocalStore } from '../data/core/localStore';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { AuthUser } from '../data/core/store';
import type { Profile } from '../domain/types';

export const GOOD_CODE = 'MINT42';
export const USER: AuthUser = { uid: 'u-made-up-7', displayName: 'Meera Test' };

export type Sent = { name: string; params: Params };

export function recordingSink(): Sink & { sent: Sent[] } {
  const s = {
    sent: [] as Sent[],
    start: async () => true,
    send: (name: string, params: Params) => void s.sent.push({ name, params }),
    stop: () => undefined,
  };
  return s;
}

/** Fresh analytics with a recording sink, as if on a real build with a measurement id. */
export function freshAnalytics(): Sink & { sent: Sent[] } {
  __resetForTest();
  sessionStorage.clear();
  const sink = recordingSink();
  __setSinkForTest(sink);
  __setEnvForTest({ measurementId: 'G-TEST000' });
  return sink;
}

/** Services whose store refuses a members/{uid} write unless the code is GOOD_CODE (standing in for the rules). */
export function makeCore(user: AuthUser | null = null): CoreServices & { auth: ReturnType<typeof createLocalAuth> } {
  const store = createLocalStore({
    persist: false,
    refuse: (op, path, doc) => op === 'write' && path.startsWith('members/') && (doc as { code?: string } | undefined)?.code !== GOOD_CODE,
  });
  const auth = createLocalAuth({ user, persistKey: null });
  return createLocalServices({ store, auth }) as CoreServices & { auth: ReturnType<typeof createLocalAuth> };
}

export function profile(p: Partial<Profile> = {}): Profile {
  return {
    uid: USER.uid,
    displayName: USER.displayName,
    city: null,
    consentAt: null,
    analyticsOn: null,
    isSeller: false,
    createdAt: 1_700_000_000_000,
    ...p,
  };
}

export function renderGate(core: CoreServices) {
  return render(
    <ServicesProvider core={core}>
      <SlotOr name="gate">
        <div data-testid="app-inside">The app</div>
      </SlotOr>
    </ServicesProvider>,
  );
}

export function setUserAgent(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

export const UA = {
  whatsappIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/24.10.75',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidInstagram:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 312.0.0.0',
  desktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
