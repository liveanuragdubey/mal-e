// s60 check 4: in the demo no fetch is made and the message lands in the demo store at feedback/<id>.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { paths } from '../data/core/paths';
import { DEMO_USER } from '../data/core/demo';
import type { FeedbackMessage } from './core';
import { DEMO_SENT_LINE } from './demoSend';
import { DRAFT_KEY, clearFeedbackDraft } from './draft';
import { SENT_LINE } from './FeedbackScreen';
import { APP_VERSION } from '../settings/version';
import { NOW, makeCore, mount } from './testkit';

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
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

describe('the demo', () => {
  it('check 4: makes no fetch, and Send keeps the message in the store at feedback/<id>', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const core = makeCore({ demo: true });
    const f = await mount(core);
    expect(screen.queryByText(/Checking/)).toBeNull();
    fireEvent.change(f.subject, { target: { value: 'Love the plan view' } });
    fireEvent.change(f.message, { target: { value: 'The balcony boxes are clear.' } });
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-feedback-file'), { target: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] } });
    });
    await screen.findByText('notes.txt');
    const id = JSON.parse(localStorage.getItem(DRAFT_KEY)!).id ?? null;
    expect(id).toBeNull(); // the id is made on the first Send
    await waitFor(() => expect(f.send().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(f.send());
    });
    const sent = await screen.findByTestId('feedback-sent');
    expect(sent.textContent).toContain(SENT_LINE);
    expect(sent.textContent).toContain(DEMO_SENT_LINE);
    expect(fetchSpy).not.toHaveBeenCalled();

    const all = await core.store.list<FeedbackMessage>(paths.feedback);
    expect(all).toHaveLength(1);
    const msg = all[0]!;
    expect(msg.id).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(await core.store.get(paths.feedbackMessage(msg.id))).toEqual(msg);
    expect(msg).toEqual({
      id: msg.id,
      senderUid: DEMO_USER.uid,
      senderName: DEMO_USER.displayName,
      senderEmail: '',
      senderEmailVerified: false,
      sentAt: NOW,
      subject: 'Love the plan view',
      text: 'The balcony boxes are clear.',
      docJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The balcony boxes are clear.' }] }] }),
      appVersion: APP_VERSION,
      userAgent: navigator.userAgent,
      files: [],
      schema: 1,
    });
    // The draft is cleared after the send.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('keeps the demo in the address on Back', async () => {
    vi.stubGlobal('fetch', vi.fn());
    await mount(makeCore({ demo: true }));
    fireEvent.click(screen.getByTestId('act-go-back'));
    expect(await screen.findByText('Settings page')).toBeTruthy();
    expect(screen.getByTestId('settings-search').textContent).toBe('?demo=1');
  });

  it('keeps the demo in the address on the link back after a send', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const f = await mount(makeCore({ demo: true }));
    fireEvent.change(f.subject, { target: { value: 'Hello' } });
    await waitFor(() => expect(f.send().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(f.send());
    });
    fireEvent.click(await screen.findByTestId('act-back-settings'));
    expect(await screen.findByText('Settings page')).toBeTruthy();
    expect(screen.getByTestId('settings-search').textContent).toBe('?demo=1');
  });

  it('a demo store that refuses the write keeps the draft and says so', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const core = makeCore({ demo: true });
    core.store.set = async () => {
      throw new Error('quota');
    };
    const f = await mount(core);
    fireEvent.change(f.subject, { target: { value: 'Love the plan view' } });
    await waitFor(() => expect(f.send().disabled).toBe(false));
    await act(async () => {
      fireEvent.click(f.send());
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/Your message is kept/);
    expect(f.subject.value).toBe('Love the plan view');
  });
});
