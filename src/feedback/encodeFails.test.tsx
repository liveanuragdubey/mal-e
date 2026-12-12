// Ported from Orenda's encodeFails.test.tsx: when the browser decodes a photo but the canvas step fails
// (iOS out of canvas memory, toBlob gives null), the photo is refused with a plain line and the page never
// stays on "Adding…" with Send off.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { ImageReader } from './files';
import { clearFeedbackDraft } from './index';
import { mount, stubFetch } from './testkit';

vi.mock('./Editor', () => ({
  default: ({ onChange, labelledBy, disabled }: { onChange: (d: unknown) => void; labelledBy: string; disabled?: boolean }) => (
    <textarea
      aria-labelledby={labelledBy}
      disabled={disabled}
      onChange={(e) => onChange({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: e.target.value }] }] })}
    />
  ),
}));

// Decodes fine; the canvas step fails, as browserImage's encode rejects with 'no canvas' or 'encode failed'.
const canvasFails: ImageReader = async () => ({ width: 4032, height: 3024, encode: async () => Promise.reject(new Error('no canvas')), close: () => {} });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

describe('a photo whose re-encoding fails', () => {
  it('leaves the page able to send, with a plain line about the photo', async () => {
    stubFetch();
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    const f = await mount(undefined, { readImage: canvasFails });
    fireEvent.change(f.subject, { target: { value: 'Leaf photo' } });
    fireEvent.change(f.message, { target: { value: 'See the photo.' } });
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0])], 'IMG_0001.jpg', { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-feedback-file'), { target: { files: [jpeg] } });
      await new Promise((r) => setTimeout(r, 50));
    });
    process.off('unhandledRejection', onUnhandled);
    expect(screen.queryByText('Adding…')).toBeNull();
    expect(f.send().disabled).toBe(false);
    expect(screen.getByText(/"IMG_0001\.jpg" could not be opened on this phone\. Send a screenshot or a JPEG instead\./)).toBeTruthy();
    expect(screen.queryByTestId('feedback-files')).toBeNull();
    expect(unhandled).toEqual([]);
  });

  it('prepareFile itself answers with the refusal instead of throwing', async () => {
    const { prepareFile } = await import('./files');
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])], 'a.jpg', { type: 'image/jpeg' });
    const r = await prepareFile(jpeg, 4_000_000, canvasFails);
    expect(r).toEqual({ ok: false, reason: '"a.jpg" could not be opened on this phone. Send a screenshot or a JPEG instead.' });
  });
});
