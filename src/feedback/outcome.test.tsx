// Ported from Orenda's outcome.test.tsx: with the real formatting editor, the outcome of a send stays on
// the page (making the editor editable again must not fire an update, which would clear the line).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { REASON } from './core';
import { clearFeedbackDraft } from './draft';
import { OFFLINE_REASON, REFUSED_REASON } from './send';
import { renderFeedback, stubFetch } from './testkit';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

async function writeAndSend() {
  renderFeedback();
  await screen.findByRole('toolbar', { name: 'Formatting' }); // the real editor has loaded
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Watering reminder' } });
  const send = screen.getByTestId('act-send-feedback') as HTMLButtonElement;
  await vi.waitFor(() => expect(send.disabled).toBe(false));
  await act(async () => {
    fireEvent.click(send);
  });
  // Let the send finish and the editor settle, as a person would read the line a moment later.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300));
  });
}

describe('the sender sees the outcome with the real editor', () => {
  it('"Sent. Thank you." stays on the page', async () => {
    stubFetch();
    await writeAndSend();
    expect(screen.getByText('Sent. Thank you.')).toBeTruthy();
  });

  it.each([
    [401, 'x', REASON.notSignedIn],
    [403, REASON.notMember, REASON.notMember],
    [413, 'x', 'Too large. Files can add up to 3.0 MB in all.'],
    [429, REASON.daily, REASON.daily],
    [429, REASON.gap, REASON.gap],
    [502, 'x', REFUSED_REASON],
    [502, REASON.accountCheck, REASON.accountCheck],
    ['offline', 'x', OFFLINE_REASON],
  ] as const)('a %s answer leaves its line on the page', async (post, reason, line) => {
    stubFetch({ post, reason });
    await writeAndSend();
    expect(screen.getByRole('alert').textContent).toBe(line);
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('Watering reminder');
  });
});
