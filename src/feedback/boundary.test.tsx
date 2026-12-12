// Ported from Orenda's boundary.test.tsx: a render error inside the editor area shows a line and the plain
// editor; the page, the subject and what was typed so far stay, and the app is never blanked.
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { clearFeedbackDraft, draftOwner, saveFeedbackDraft } from './draft';
import { NO_FORMATTING_LINE } from './PlainEditor';
import { ME, mount, stubFetch } from './testkit';

vi.mock('./Editor', () => ({
  default: () => {
    throw new Error('the editor broke while drawing');
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

it('a render error in the editor leaves the page standing, with the text kept', async () => {
  stubFetch();
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    saveFeedbackDraft(draftOwner(false, ME.uid), {
      subject: 'Kept',
      doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Typed before' }] }] },
    });
    const f = await mount();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(await screen.findByText(NO_FORMATTING_LINE)).toBeTruthy();
    expect(f.subject.value).toBe('Kept');
    const message = screen.getByLabelText('Message') as HTMLTextAreaElement;
    expect(message.value).toBe('Typed before');
    fireEvent.change(message, { target: { value: 'Typed after' } });
    expect(f.send().disabled).toBe(false);
    expect(screen.getByTestId('feedback-editor')).toBeTruthy();
  } finally {
    spy.mockRestore();
  }
});
