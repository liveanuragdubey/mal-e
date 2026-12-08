// s54 (review round 2: phone-r2-1, phone-r2-2, phone-r2-3): a key says what it does. A TextArea's key says
// return and adds a line; only send submits. A field that says next never publishes: at the last entry of its
// form it puts the keyboard away. The New space name says next.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../data/core/paths';
import { istMs } from '../light/engine';
import { makeServices, resetEvents, SpaceRoutes, UID } from '../light/ui/testkit';
import { Button, Field, Form, Select, TextArea, TextInput } from './index';

afterEach(() => {
  cleanup();
  resetEvents();
  vi.restoreAllMocks();
});

const enter = (el: Element, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(el, { key: 'Enter', code: 'Enter', keyCode: 13, ...init });

describe('a TextArea key (phone-r2-3)', () => {
  it('says enter by default, and Enter adds a line: the key press goes through and nothing submits', () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <TextArea data-testid="note" />
        <Button type="submit">Post</Button>
      </Form>,
    );
    const note = screen.getByTestId('note');
    expect(note.getAttribute('enterkeyhint')).toBe('enter');
    note.focus();
    // true: the default action (a new line) is not prevented.
    expect(enter(note)).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(note);
  });

  it('only send submits: Enter submits once, Shift+Enter adds a line', () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <TextArea enterKeyHint="send" defaultValue="Nice tulsi" data-testid="comment" />
        <Button type="submit">Send</Button>
      </Form>,
    );
    const comment = screen.getByTestId('comment');
    expect(comment.getAttribute('enterkeyhint')).toBe('send');
    expect(enter(comment, { shiftKey: true })).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(enter(comment)).toBe(false);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('an explicit enter behaves like the default', () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <TextArea enterKeyHint="enter" data-testid="note" />
      </Form>,
    );
    expect(enter(screen.getByTestId('note'))).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('a next TextInput (phone-r2-1, phone-r2-2)', () => {
  it('with no later field in its form, Enter puts the keyboard away and calls no submit (with a submit button)', () => {
    const onSubmit = vi.fn();
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit');
    render(
      <Form onSubmit={onSubmit}>
        <Field label="Post">
          <TextArea data-testid="text" />
        </Field>
        <Field label="Video link">
          <TextInput type="url" enterKeyHint="next" data-testid="video" />
        </Field>
        <Button onClick={() => {}}>Add a photo</Button>
        <Button type="submit">Post</Button>
      </Form>,
    );
    const video = screen.getByTestId('video');
    video.focus();
    expect(document.activeElement).toBe(video);
    expect(enter(video)).toBe(false);
    expect(document.activeElement).not.toBe(video);
    expect(requestSubmit).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('with no later field and no submit button (a one-field form), Enter still submits nothing', () => {
    const onSubmit = vi.fn();
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit');
    render(
      <Form onSubmit={onSubmit}>
        <TextInput enterKeyHint="next" data-testid="name" />
      </Form>,
    );
    const name = screen.getByTestId('name');
    name.focus();
    expect(enter(name)).toBe(false);
    expect(document.activeElement).not.toBe(name);
    expect(requestSubmit).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('with a later entry, Enter moves to it and submits nothing', () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <TextInput enterKeyHint="next" data-testid="name" />
        <Select options={[{ value: 'balcony', label: 'Balcony' }]} data-testid="kind" />
      </Form>,
    );
    const name = screen.getByTestId('name');
    name.focus();
    expect(enter(name)).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('kind'));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('the New space name (phone-r2-2)', () => {
  it('says next; Enter moves to Kind and saves nothing, and Save space still saves', async () => {
    const core = await makeServices({ t: istMs(2026, 4, 15, 12) });
    render(<SpaceRoutes core={core} path="/space/new" />);
    const name = await screen.findByTestId('input-space-name');
    expect(name.getAttribute('enterkeyhint')).toBe('next');
    fireEvent.change(name, { target: { value: 'Bedroom window' } });
    name.focus();
    expect(enter(name)).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('input-space-kind'));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('act-save-space')).toBeTruthy();
    expect(await core.store.list(paths.spaces(UID))).toHaveLength(0);

    fireEvent.click(screen.getByTestId('act-save-space'));
    await waitFor(async () => expect(await core.store.list(paths.spaces(UID))).toHaveLength(1));
  });
});
