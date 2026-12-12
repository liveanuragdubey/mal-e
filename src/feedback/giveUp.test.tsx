// Ported from Orenda's giveUp.test.tsx: the setup check gives up after 10 s ("unknown") and the whole Send
// (re-check, token, POST) ends within 60 s with a plain line, the fields unlocked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { clearFeedbackDraft } from './draft';
import { CHECK_TIMEOUT_MS, OFFLINE_REASON, TIMEOUT_REASON, checkConfigured } from './send';
import { makeCore, mount, stubFetch } from './testkit';

vi.mock('./Editor', () => ({
  default: ({ onChange, labelledBy, disabled }: { onChange: (d: unknown) => void; labelledBy: string; disabled?: boolean }) => (
    <textarea
      aria-labelledby={labelledBy}
      disabled={disabled}
      onChange={(e) => onChange({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: e.target.value }] }] })}
    />
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

describe('the 60-second give-up covers the whole Send', () => {
  it('a Send whose setup re-check never answers gives up within about a minute', async () => {
    let gets = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        if (method === 'GET') {
          gets += 1;
          if (gets === 1) return Promise.resolve(new Response(JSON.stringify({ configured: true }), { status: 200 }));
          // The re-check before Send: the network is dead, the request hangs (it honours a signal if given).
          return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }),
    );
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Watering reminder' } });
    fireEvent.change(f.message, { target: { value: 'It came at 3 am.' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    vi.useFakeTimers();
    fireEvent.click(f.send());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(screen.queryAllByText('Sending…')).toHaveLength(0);
    expect(f.subject.disabled).toBe(false);
    // The re-check gave up after 10 s and said so plainly.
    expect(screen.getByText(OFFLINE_REASON)).toBeTruthy();
  });

  it('a token that never comes: the page gives up within the minute with the plain timeout line', async () => {
    const calls = stubFetch();
    const f = await mount(makeCore({ token: () => new Promise<string>(() => {}) }));
    fireEvent.change(f.subject, { target: { value: 'Watering reminder' } });
    fireEvent.change(f.message, { target: { value: 'It came at 3 am.' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    vi.useFakeTimers();
    fireEvent.click(f.send());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000);
    });
    expect(screen.queryAllByText('Sending…').length).toBeGreaterThan(0);
    expect(f.subject.disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.queryAllByText('Sending…')).toHaveLength(0);
    expect(screen.getByText(TIMEOUT_REASON)).toBeTruthy();
    expect(f.subject.value).toBe('Watering reminder');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a POST that never answers: the page gives up at the minute and keeps the message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) =>
        (init?.method ?? 'GET') === 'GET'
          ? Promise.resolve(new Response(JSON.stringify({ configured: true }), { status: 200 }))
          : new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
      ),
    );
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Watering reminder' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    vi.useFakeTimers();
    fireEvent.click(f.send());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(screen.getByText(TIMEOUT_REASON)).toBeTruthy();
    expect(f.subject.value).toBe('Watering reminder');
  });

  it('checkConfigured answers unknown when the server does not answer within 10 seconds', async () => {
    expect(CHECK_TIMEOUT_MS).toBe(10_000);
    vi.stubGlobal(
      'fetch',
      vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))),
    );
    vi.useFakeTimers();
    const p = checkConfigured('/api/feedback');
    await vi.advanceTimersByTimeAsync(10_001);
    await expect(p).resolves.toBe('unknown');
  });
});
