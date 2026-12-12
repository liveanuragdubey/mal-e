// s60 checks 2 and the screen's behaviour, ported from Orenda's feedback.test.tsx with Mal-E's test ids:
// the POST is exactly FeedbackBody with the draft's id and the bearer token; the function's own reasons
// show and no other text does; a failed send keeps the draft and a retry reuses the id; a success clears it.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REASON } from './core';
import { DRAFT_KEY, clearFeedbackDraft } from './draft';
import { INTRO_LINE, SENT_LINE, SETUP_TITLE } from './FeedbackScreen';
import { NO_NETWORK_LINE, REFUSED_REASON, sendFeedback } from './send';
import { APP_VERSION } from '../settings/version';
import { makeCore, mount, stubFetch, type Call } from './testkit';

type Doc = { content?: { content?: { text?: string }[] }[] };

// Tiptap is lazy-loaded; a textarea stands in for it here. It starts from the first line of `initial`.
vi.mock('./Editor', () => ({
  default: ({ onChange, labelledBy, disabled, initial }: { onChange: (d: unknown) => void; labelledBy: string; disabled?: boolean; initial: unknown }) => (
    <div data-testid="feedback-editor">
      <textarea
        aria-labelledby={labelledBy}
        disabled={disabled}
        defaultValue={(initial as Doc | null)?.content?.[0]?.content?.[0]?.text ?? ''}
        onChange={(e) => onChange({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: e.target.value }] }] })}
      />
    </div>
  ),
}));

const META = { appVersion: '0.1.0', userAgent: 'test-agent' };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

type Fields = Awaited<ReturnType<typeof mount>>;

async function write(f: Fields, subject = 'Watering reminder', text = 'The reminder came twice.') {
  fireEvent.change(f.subject, { target: { value: subject } });
  fireEvent.change(f.message, { target: { value: text } });
  const input = screen.getByTestId('input-feedback-file') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] } });
  });
  await screen.findByText('notes.txt');
}

async function clickSend(f: Fields) {
  await waitFor(() => expect(f.send().disabled).toBe(false));
  await act(async () => {
    fireEvent.click(f.send());
  });
}

const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST');

describe('FeedbackScreen', () => {
  it('shows the line under the bar, and Back goes to Settings', async () => {
    stubFetch();
    await mount();
    expect(screen.getByTestId('screen-feedback')).toBeTruthy();
    expect(screen.getByText(INTRO_LINE)).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-go-back'));
    expect(await screen.findByText('Settings page')).toBeTruthy();
    expect(screen.getByTestId('settings-search').textContent).toBe('');
  });

  it('check 2: a send posts exactly FeedbackBody with the draft id and the bearer token, then says thank you and clears the form', async () => {
    const calls = stubFetch();
    const f = await mount();
    await waitFor(() => expect(f.send().disabled).toBe(true)); // empty so far
    await write(f);
    await clickSend(f);
    expect(await screen.findByTestId('feedback-sent')).toBeTruthy();
    expect(screen.getByText(SENT_LINE)).toBeTruthy();

    const [post] = posts(calls);
    expect(post!.url).toBe('/api/feedback');
    expect(post!.headers.authorization).toBe('Bearer token-1');
    const body = JSON.parse(post!.body!);
    expect(Object.keys(body).sort()).toEqual(['attachments', 'doc', 'id', 'meta', 'subject']);
    expect(body.id).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(body.subject).toBe('Watering reminder');
    expect(body.doc).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The reminder came twice.' }] }] });
    expect(body.attachments).toEqual([{ name: 'notes.txt', type: 'text/plain', data: btoa('hello') }]);
    expect(body.meta).toEqual({ appVersion: APP_VERSION, userAgent: navigator.userAgent });

    // The draft is gone; Write another opens an empty form.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    fireEvent.click(screen.getByTestId('act-write-another'));
    expect(((await screen.findByLabelText('Subject')) as HTMLInputElement).value).toBe('');
    expect(((await screen.findByLabelText('Message')) as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText('notes.txt')).toBeNull();
  });

  it('after a send, the link goes back to Settings', async () => {
    stubFetch();
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Hello' } });
    await clickSend(f);
    fireEvent.click(await screen.findByTestId('act-back-settings'));
    expect(await screen.findByText('Settings page')).toBeTruthy();
  });

  it('check 2: a 429 with REASON.gap shows that text, and the draft stays', async () => {
    stubFetch({ post: 429, reason: REASON.gap });
    const f = await mount();
    await write(f);
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toBe(REASON.gap);
    expect(f.subject.value).toBe('Watering reminder');
    expect(f.message.value).toBe('The reminder came twice.');
    expect(screen.getByText('notes.txt')).toBeTruthy();
  });

  it.each([
    [401, 'Resend says: owner@example.com is not verified', REASON.notSignedIn],
    [403, 'Forbidden by owner@example.com', REASON.notMember],
    [413, '<html>Request Entity Too Large</html>', REASON.tooLarge],
    [429, 'Rate limited by upstream', REASON.daily],
    [500, 'TypeError: cannot read x of undefined', REFUSED_REASON],
    [502, 'Firestore: PERMISSION_DENIED someone@example.com', REFUSED_REASON],
  ] as const)('check 2: a %i with an unknown reason never shows it, only the page\'s own line', async (status, reason, line) => {
    stubFetch({ post: status, reason });
    const f = await mount();
    await write(f);
    await clickSend(f);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(line);
    expect(document.body.textContent).not.toContain(reason);
    expect(document.body.textContent).not.toContain('example.com');
    expect(f.subject.value).toBe('Watering reminder');
    expect(screen.getByText('notes.txt')).toBeTruthy();
  });

  it("sendFeedback shows the function's own reasons and never any other text", async () => {
    const answers: [number, unknown, string][] = [
      [403, REASON.notMember, REASON.notMember],
      [429, REASON.gap, REASON.gap],
      [502, REASON.accountCheck, REASON.accountCheck],
      [502, REASON.notSaved, REASON.notSaved],
      [502, 'Resend says: owner@example.com is not verified', REFUSED_REASON],
      [403, 'Forbidden by owner@example.com', REASON.notMember],
      [400, { nested: 'object' }, REFUSED_REASON],
      [503, 'not set', 'Feedback is being set up. Your message is kept.'],
    ];
    for (const [status, reason, shown] of answers) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, reason }), { status })));
      const r = await sendFeedback({ token: 't', id: 'AAAAAAAAAAAAAAAAAAAA', subject: 's', doc: null, attachments: [], meta: META });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe(shown);
    }
  });

  it('check 2: a failed send keeps the draft and a retry reuses the id; a success clears it, and the next message has a new id', async () => {
    let answer = 502;
    const ids: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify({ configured: true }), { status: 200 });
        ids.push(JSON.parse(String(init!.body)).id);
        return answer === 200
          ? new Response(JSON.stringify({ ok: true, stored: true, mailed: false }), { status: 200 })
          : new Response(JSON.stringify({ ok: false, reason: REASON.notSaved }), { status: 502 });
      }),
    );
    const f = await mount();
    await write(f);
    await clickSend(f);
    expect(await screen.findByText(REASON.notSaved)).toBeTruthy();
    expect(f.subject.value).toBe('Watering reminder');
    // The draft on the phone holds the same id the try sent.
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).id).toBe(ids[0]);
    answer = 200;
    await clickSend(f);
    await screen.findByTestId('feedback-sent');
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();

    fireEvent.click(screen.getByTestId('act-write-another'));
    const g = { subject: (await screen.findByLabelText('Subject')) as HTMLInputElement, send: f.send };
    fireEvent.change(g.subject, { target: { value: 'Another' } });
    await waitFor(() => expect(g.send().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(g.send());
    });
    await screen.findByTestId('feedback-sent');
    expect(ids).toHaveLength(3);
    expect(ids[2]).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('a retry after a reload sends the same id', async () => {
    const ids: string[] = [];
    let answer = 502;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify({ configured: true }), { status: 200 });
        ids.push(JSON.parse(String(init!.body)).id);
        return answer === 200 ? new Response('{"ok":true,"stored":true,"mailed":true}', { status: 200 }) : new Response('{}', { status: 502 });
      }),
    );
    let f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Leaf spots' } });
    fireEvent.change(f.message, { target: { value: 'Brown spots on the money plant.' } });
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toBe(REFUSED_REASON);
    cleanup(); // the page goes away (a reload)
    answer = 200;
    f = await mount();
    expect(f.subject.value).toBe('Leaf spots');
    expect(f.message.value).toBe('Brown spots on the money plant.');
    await clickSend(f);
    await screen.findByTestId('feedback-sent');
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  });

  it('keeps the draft and says why when there is no network', async () => {
    stubFetch({ post: 'offline' });
    const f = await mount();
    await write(f);
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toMatch(/No network/);
    expect(f.subject.value).toBe('Watering reminder');
    expect(f.message.value).toBe('The reminder came twice.');
    expect(screen.getByText('notes.txt')).toBeTruthy();
  });

  it('says not signed in when there is no token, and sends nothing', async () => {
    const calls = stubFetch();
    const f = await mount(makeCore({ token: async () => null }));
    await write(f);
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toBe(REASON.notSignedIn);
    expect(posts(calls)).toHaveLength(0);
    expect(f.subject.value).toBe('Watering reminder');
  });

  it('a token that throws is treated as signed out', async () => {
    const calls = stubFetch();
    const f = await mount(
      makeCore({
        token: async () => {
          throw new Error('auth/network-request-failed');
        },
      }),
    );
    fireEvent.change(f.subject, { target: { value: 'Hello' } });
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toBe(REASON.notSignedIn);
    expect(posts(calls)).toHaveLength(0);
  });

  it('disables Send while feedback is not set up', async () => {
    const calls = stubFetch({ configured: false });
    const f = await mount();
    expect(await screen.findByText(SETUP_TITLE)).toBeTruthy();
    await write(f);
    expect(f.send().disabled).toBe(true);
    fireEvent.click(f.send());
    expect(posts(calls)).toHaveLength(0);
  });

  it('treats an address that does not answer JSON (local development) as not set up', async () => {
    stubFetch({ configured: 'down' });
    const f = await mount();
    expect(await screen.findByText(SETUP_TITLE)).toBeTruthy();
    expect(f.send().disabled).toBe(true);
  });

  it('a 503 answer shows the setup card', async () => {
    stubFetch({ post: 503, reason: 'x' });
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Hello' } });
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toBe('Feedback is being set up. Your message is kept.');
    expect(screen.getByText(SETUP_TITLE)).toBeTruthy();
  });

  it('shows each file with its size and removes it', async () => {
    stubFetch();
    const f = await mount();
    await write(f);
    expect(screen.getByTestId('feedback-files').textContent).toContain('1 KB');
    fireEvent.click(screen.getByTestId('act-remove-file-0'));
    expect(screen.queryByText('notes.txt')).toBeNull();
    expect(screen.queryByTestId('feedback-files')).toBeNull();
  });

  it('refuses a fourth file and a video with plain messages', async () => {
    stubFetch();
    await mount();
    const input = screen.getByTestId('input-feedback-file') as HTMLInputElement;
    const txt = (n: number) => new File(['a'], `${n}.txt`, { type: 'text/plain' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [txt(1), txt(2), txt(3), txt(4)] } });
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/Up to 3 files/);
    expect(screen.queryByText('4.txt')).toBeNull();
    expect((screen.getByTestId('act-add-file') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove 1.txt' }));
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['v'], 'clip.mp4', { type: 'video/mp4' })] } });
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/clip\.mp4.*3 MB/);
  });

  it('the Add files button opens the picker', async () => {
    stubFetch();
    await mount();
    const input = screen.getByTestId('input-feedback-file') as HTMLInputElement;
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByTestId('act-add-file'));
    expect(click).toHaveBeenCalled();
  });

  it('says "No network" when opened offline, and opens sending once online', async () => {
    let online = false;
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (!online) throw new TypeError('Failed to fetch');
        if ((init?.method ?? 'GET') === 'POST') {
          sent.push(String(init?.body));
          return new Response('{"ok":true,"stored":true,"mailed":false}', { status: 200 });
        }
        return new Response(JSON.stringify({ configured: true }), { status: 200 });
      }),
    );
    const f = await mount();
    expect(await screen.findByText(NO_NETWORK_LINE)).toBeTruthy();
    expect(screen.queryByText(SETUP_TITLE)).toBeNull();
    fireEvent.change(f.subject, { target: { value: 'Repotting' } });
    // Still offline: Send checks again first and says so plainly; nothing is posted.
    await clickSend(f);
    expect((await screen.findByRole('alert')).textContent).toMatch(/No network/);
    expect(sent).toHaveLength(0);
    online = true;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(screen.queryByText(NO_NETWORK_LINE)).toBeNull());
    await clickSend(f);
    expect(await screen.findByTestId('feedback-sent')).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it('checks the setup again before each Send', async () => {
    let configured = true;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push(method);
        if (method === 'POST') return new Response('{"ok":true}', { status: 200 });
        return new Response(JSON.stringify({ configured }), { status: 200 });
      }),
    );
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Repotting' } });
    await waitFor(() => expect(f.send().disabled).toBe(false));
    configured = false;
    await act(async () => {
      fireEvent.click(f.send());
    });
    expect(await screen.findByText(SETUP_TITLE)).toBeTruthy();
    expect(calls).toEqual(['GET', 'GET']);
    expect(f.subject.value).toBe('Repotting');
  });

  it('keeps the subject and the text after Back or a reload, and forgets them after a send or clearFeedbackDraft', async () => {
    stubFetch();
    let f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Watering reminder' } });
    fireEvent.change(f.message, { target: { value: 'The reminder came twice.' } });
    cleanup(); // Back: the page goes away
    f = await mount();
    expect(f.subject.value).toBe('Watering reminder');
    expect(f.message.value).toBe('The reminder came twice.');

    cleanup();
    clearFeedbackDraft(); // sign-out
    f = await mount();
    expect(f.subject.value).toBe('');
    expect(f.message.value).toBe('');

    fireEvent.change(f.subject, { target: { value: 'Second' } });
    await clickSend(f);
    expect(await screen.findByTestId('feedback-sent')).toBeTruthy();
    cleanup();
    f = await mount();
    expect(f.subject.value).toBe('');
  });

  it('the draft is kept on this phone and never shown to another person or to the demo', async () => {
    stubFetch();
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Mine only' } });
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).subject).toBe('Mine only');
    cleanup();
    const demo = await mount(makeCore({ demo: true }));
    expect(demo.subject.value).toBe('');
  });

  it('caps the subject at MAX_SUBJECT and counts near the end', async () => {
    stubFetch();
    const f = await mount();
    expect(f.subject.maxLength).toBe(120);
    fireEvent.change(f.subject, { target: { value: 'a'.repeat(110) } });
    expect(screen.getByText('110 of 120')).toBeTruthy();
  });

  for (const mailed of [true, false]) {
    it(`says "Sent. Thank you." the same when mailed is ${mailed}`, async () => {
      stubFetch({ body: { ok: true, stored: true, mailed } });
      const f = await mount();
      await write(f);
      await clickSend(f);
      expect(await screen.findByText(SENT_LINE)).toBeTruthy();
      expect(screen.queryByText(/mail/i)).toBeNull();
    });
  }

  it('the Send button is the form\'s submit, so the keyboard cannot skip it', async () => {
    stubFetch();
    const f = await mount();
    expect(f.send().type).toBe('submit');
    expect(f.send().closest('form')).toBe(f.subject.closest('form'));
    expect(f.subject.getAttribute('enterkeyhint')).toBe('next');
  });

  it('Next on the subject moves to the message and submits nothing', async () => {
    const calls = stubFetch();
    const f = await mount();
    fireEvent.change(f.subject, { target: { value: 'Hello' } });
    await waitFor(() => expect(f.send().disabled).toBe(false));
    f.subject.focus();
    fireEvent.keyDown(f.subject, { key: 'Enter' });
    expect(document.activeElement).toBe(f.message);
    expect(posts(calls)).toHaveLength(0);
    expect(screen.queryByTestId('feedback-sent')).toBeNull();
  });

  it('nothing of the message goes to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    try {
      stubFetch({ post: 502, reason: 'x' });
      const f = await mount();
      await write(f, 'Secret subject', 'Secret text');
      await clickSend(f);
      await screen.findByRole('alert');
      for (const s of spies) for (const call of s.mock.calls) expect(JSON.stringify(call)).not.toMatch(/Secret/);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

// A Send after a try that got no answer keeps the id only when the draft is unchanged.
describe('the draft id after a try that did not answer', () => {
  /** The first POST hangs until the page gives up; every later POST answers 200. Records each POST's id. */
  function stubHangThenOk() {
    const ids: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return Promise.resolve(new Response(JSON.stringify({ configured: true }), { status: 200 }));
        ids.push(JSON.parse(String(init!.body)).id);
        if (ids.length === 1) return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
        return Promise.resolve(new Response(JSON.stringify({ ok: true, stored: true, mailed: false }), { status: 200 }));
      }),
    );
    return ids;
  }

  /** Writes the draft, sends, and lets the page give up after its minute. Leaves fake timers on. */
  async function timeOut() {
    const ids = stubHangThenOk();
    const f = await mount();
    await write(f);
    await waitFor(() => expect(f.send().disabled).toBe(false));
    vi.useFakeTimers();
    fireEvent.click(f.send());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(screen.getByText('No answer after a minute. Your message is kept. It may still arrive, so wait a little before sending it again.')).toBeTruthy();
    expect(ids).toHaveLength(1);
    expect(ids[0]).toMatch(/^[A-Za-z0-9]{20}$/);
    return { f, ids };
  }

  async function sendAgain(f: Fields) {
    fireEvent.click(f.send());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText(SENT_LINE)).toBeTruthy();
  }

  it('timeout, then Send unchanged: the same id', async () => {
    const { f, ids } = await timeOut();
    await sendAgain(f);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  });

  it('timeout, then the text is edited: a new id', async () => {
    const { f, ids } = await timeOut();
    fireEvent.change(f.message, { target: { value: 'The reminder came twice. And a third time.' } });
    await sendAgain(f);
    expect(ids[1]).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it('timeout, then the subject is edited: a new id', async () => {
    const { f, ids } = await timeOut();
    fireEvent.change(f.subject, { target: { value: 'Watering reminder, more' } });
    await sendAgain(f);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it('timeout, then a file is removed: a new id', async () => {
    const { f, ids } = await timeOut();
    fireEvent.click(screen.getByTestId('act-remove-file-0'));
    await sendAgain(f);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it('timeout, then the file is swapped for another of the same name and size: a new id', async () => {
    const { f, ids } = await timeOut();
    vi.useRealTimers();
    fireEvent.click(screen.getByTestId('act-remove-file-0'));
    const input = screen.getByTestId('input-feedback-file') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['world'], 'notes.txt', { type: 'text/plain' })] } });
    });
    await screen.findByText('notes.txt');
    vi.useFakeTimers();
    await sendAgain(f);
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it('timeout, then edited and changed back: the draft equals the try, so the id is kept', async () => {
    const { f, ids } = await timeOut();
    fireEvent.change(f.message, { target: { value: 'Something else.' } });
    fireEvent.change(f.message, { target: { value: 'The reminder came twice.' } });
    await sendAgain(f);
    expect(ids[1]).toBe(ids[0]);
  });
});
