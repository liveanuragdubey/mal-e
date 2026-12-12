// Ported from Orenda's editor.test.tsx: the real Tiptap editor has only five tools, and links are http(s) only.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import FeedbackEditor, { normaliseLink } from './Editor';

afterEach(() => cleanup());

describe('the message editor', () => {
  it('has only bold, italic, bullet list, numbered list and link, as plain text buttons', async () => {
    render(
      <>
        <p id="m">Message</p>
        <FeedbackEditor initial={null} labelledBy="m" onChange={() => {}} />
      </>,
    );
    const bar = await screen.findByRole('toolbar', { name: 'Formatting' });
    const buttons = Array.from(bar.querySelectorAll('button'));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Bold', 'Italic', 'Bullet list', 'Numbered list', 'Link']);
    // Text glyphs only: no icon picture inside any of them.
    expect(buttons.every((b) => b.querySelector('svg, img') === null && (b.textContent ?? '').length > 0)).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy();
    expect(screen.getByTestId('feedback-editor')).toBeTruthy();
  });

  it('starts from a kept draft', async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Kept words' }] }] };
    render(
      <>
        <p id="m">Message</p>
        <FeedbackEditor initial={doc} labelledBy="m" onChange={() => {}} />
      </>,
    );
    expect((await screen.findByRole('textbox', { name: 'Message' })).textContent).toBe('Kept words');
  });

  it('accepts only http and https links', () => {
    expect(normaliseLink('example.com/a')).toBe('https://example.com/a');
    expect(normaliseLink('http://example.com')).toBe('http://example.com/');
    expect(normaliseLink('javascript:alert(1)')).toBeNull();
    expect(normaliseLink('mailto:a@example.com')).toBeNull();
    expect(normaliseLink('localhost')).toBeNull();
    expect(normaliseLink('   ')).toBeNull();
  });
});
