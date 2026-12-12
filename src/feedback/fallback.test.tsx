// s60 check 3 (ported from Orenda's fallback.test.tsx): when the formatting editor's chunk cannot load, the
// plain editor from the main bundle stands in, with one quiet line; the page, the subject and the files
// stay, and the message still goes, in the same document shape.
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { clearFeedbackDraft } from './draft';
import { NO_FORMATTING_LINE, docToPlain, plainToDoc } from './PlainEditor';
import { makeCore, mount } from './testkit';
import { paths } from '../data/core/paths';
import type { FeedbackMessage } from './core';

vi.mock('./Editor', () => {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/Editor-old.js');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearFeedbackDraft();
});

const SHAPE = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'First line' }] },
    { type: 'paragraph' },
    { type: 'paragraph', content: [{ type: 'text', text: 'Third line' }] },
  ],
};

it('check 3: falls back to plain text and still sends one paragraph per line', async () => {
  const posts: { doc: unknown; attachments: { name: string }[] }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        posts.push(JSON.parse(String(init!.body)));
        return new Response('{"ok":true,"stored":true,"mailed":false}', { status: 200 });
      }
      return new Response(JSON.stringify({ configured: true }), { status: 200 });
    }),
  );
  const f = await mount();
  expect(await screen.findByText(NO_FORMATTING_LINE)).toBeTruthy();
  expect(screen.getByTestId('feedback-editor')).toBeTruthy();
  expect(screen.getByTestId('act-go-back')).toBeTruthy();

  fireEvent.change(f.subject, { target: { value: 'Plain' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'First line\n\nThird line' } });
  await act(async () => {
    fireEvent.change(screen.getByTestId('input-feedback-file'), { target: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] } });
  });
  await screen.findByText('notes.txt');
  await waitFor(() => expect(f.send().disabled).toBe(false));
  await act(async () => {
    fireEvent.click(f.send());
  });
  expect(await screen.findByTestId('feedback-sent')).toBeTruthy();
  expect(posts[0]!.doc).toEqual(SHAPE);
  expect(posts[0]!.attachments.map((a) => a.name)).toEqual(['notes.txt']);
});

it('check 3: in the demo the plain editor keeps the same document shape in the store', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const core = makeCore({ demo: true });
  const f = await mount(core);
  expect(await screen.findByText(NO_FORMATTING_LINE)).toBeTruthy();
  fireEvent.change(f.subject, { target: { value: 'Plain' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'First line\n\nThird line' } });
  await waitFor(() => expect(f.send().disabled).toBe(false));
  await act(async () => {
    fireEvent.click(f.send());
  });
  await screen.findByTestId('feedback-sent');
  const all = await core.store.list<FeedbackMessage>(paths.feedback);
  expect(all).toHaveLength(1);
  expect(JSON.parse(all[0]!.docJson)).toEqual(SHAPE);
  expect(all[0]!.text).toBe('First line\n\nThird line');
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('turns a formatted document into lines and back', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'there', marks: [{ type: 'bold' }] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
      { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first' }] }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] },
    ],
  };
  expect(docToPlain(doc)).toBe('Hello there\n- one\n1. first\na\nb');
  expect(docToPlain(plainToDoc('x\n\ny'))).toBe('x\n\ny');
  expect(docToPlain(null)).toBe('');
  expect(plainToDoc('First line\n\nThird line')).toEqual(SHAPE);
});
