// Test helpers for the Feedback page's tests (not imported by the app).
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { AuthUser } from '../data/core/store';
import { FeedbackScreen, type FeedbackScreenProps } from './FeedbackScreen';
import type { ImageReader } from './files';

export const NOW = Date.UTC(2026, 11, 12, 6, 0, 0);
export const ME: AuthUser = { uid: 'u-mira-test', displayName: 'Mira Test' };

/** A picture reader that never draws anything real. */
export const noImages: ImageReader = async () => ({ width: 100, height: 100, encode: async () => new Blob(['x']), close: () => {} });

export function makeCore(opts: { demo?: boolean; token?: () => Promise<string | null> } = {}): CoreServices {
  const core = createLocalServices({ demo: opts.demo ?? false, user: opts.demo ? undefined : ME, clock: { now: () => NOW } });
  core.auth.idToken = opts.token ?? (async () => 'token-1');
  return core;
}

/** Stands in for Settings, and shows the query it was opened with. */
function SettingsStub() {
  const { search } = useLocation();
  return (
    <>
      <p>Settings page</p>
      <p data-testid="settings-search">{search}</p>
    </>
  );
}

export function renderFeedback(core: CoreServices = makeCore(), props: FeedbackScreenProps = {}) {
  return render(
    <MemoryRouter initialEntries={['/feedback']}>
      <ServicesProvider core={core}>
        <Routes>
          <Route path="/feedback" element={<FeedbackScreen readImage={noImages} {...props} />} />
          <Route path="/settings" element={<SettingsStub />} />
        </Routes>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

/** Renders the page and hands back its fields once the services are ready and the editor has loaded. */
export async function mount(core?: CoreServices, props?: FeedbackScreenProps) {
  renderFeedback(core, props);
  const subject = (await screen.findByLabelText('Subject')) as HTMLInputElement;
  const message = (await screen.findByLabelText('Message')) as HTMLTextAreaElement;
  return {
    subject,
    message,
    send: () => screen.getByTestId('act-send-feedback') as HTMLButtonElement,
  };
}

export type Call = { url: string; method: string; body?: string; headers: Record<string, string> };

/**
 * A fetch stand-in: GET answers the setup check, POST answers `post` (a status, or 'offline' for a
 * request that never reaches the function). Records every call.
 */
export function stubFetch(opts: { configured?: boolean | 'down'; post?: number | 'offline'; reason?: unknown; body?: unknown } = {}) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body as string | undefined, headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) } });
    if (method === 'GET') {
      if (opts.configured === 'down') return new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      return new Response(JSON.stringify({ configured: opts.configured ?? true }), { status: 200 });
    }
    if (opts.post === 'offline') throw new TypeError('Failed to fetch');
    const status = opts.post ?? 200;
    const body = opts.body ?? (status === 200 ? { ok: true, stored: true, mailed: false } : { ok: false, reason: opts.reason ?? 'x' });
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}
