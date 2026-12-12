// s61 (R-55): the admin's Feedback inbox. Ported from Orenda's inbox.test.tsx and its source checks,
// on Mal-E's Store: order and "Show more", the three sentAt shapes, no read for a member, mailto only
// for a verified address, a file saved under its savedFile name and type, chunks that do not add up
// refused, stored HTML never injected, and the inbox never writes.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_BYTES, savedFile } from '../core';
import { createLocalAuth } from '../../data/core/localAuth';
import { createLocalStore, type LocalStore } from '../../data/core/localStore';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider } from '../../data/core/services';
import type { Store } from '../../data/core/store';
import { FeedbackInboxScreen, mailtoOf, sentLabel, type SaveFile } from './FeedbackInboxScreen';
import { PAGE_SIZE, UnreadableFile, fileShapeOk, itemOf, readFile, readInbox, sentAtMs, textOfDoc } from './source';

const ADMIN = { uid: 'u-admin-test', displayName: 'Owner Test' };
const MEMBER = { uid: 'u-meera-test', displayName: 'Meera Test' };
const T0 = Date.UTC(2026, 11, 1, 6, 0); // 1 Dec 2026, 11:30 am in India
const clock = { now: () => T0 + 86_400_000 };

afterEach(() => cleanup());

/** A store that records every call, so a test can say what was read and that nothing was written. */
function spyStore(inner: Store) {
  const calls: { op: string; path: string; args: unknown[] }[] = [];
  const handler: ProxyHandler<Store> = {
    get(t, k, r) {
      const v = Reflect.get(t, k, r) as unknown;
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        calls.push({ op: String(k), path: String(a[0]), args: a });
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  };
  return { store: new Proxy(inner, handler), calls };
}

const pattern = (n: number, seed = 0) => Uint8Array.from({ length: n }, (_, k) => (seed * 31 + k * 7) % 256);

type Msg = {
  id: string;
  sentAt?: unknown;
  sentAtMs?: number;
  subject?: string;
  text?: string;
  docJson?: string;
  senderName?: string;
  senderEmail?: string;
  senderEmailVerified?: boolean;
  files?: { name: string; type: string; bytes: Uint8Array }[];
  /** The files list exactly as stored, in place of the one made from `files`. */
  storedFiles?: unknown[];
};

const id20 = (k: number | string) => `msg${String(k).padStart(17, '0')}`;

/** Writes a message and its chunks the way the function stores them. */
async function putMessage(store: LocalStore, m: Msg) {
  const files = m.files ?? [];
  await store.put(paths.feedback, {
    id: m.id,
    senderUid: MEMBER.uid,
    senderName: m.senderName ?? 'Meera Test',
    senderEmail: m.senderEmail ?? 'someone@example.com',
    senderEmailVerified: m.senderEmailVerified ?? false,
    sentAt: m.sentAt ?? m.sentAtMs ?? T0,
    subject: m.subject ?? 'A subject',
    text: m.text ?? `Text of ${m.subject ?? 'a message'}`,
    docJson: m.docJson ?? '',
    appVersion: '0.9.1',
    userAgent: 'TestPhone/1.0',
    files:
      m.storedFiles ??
      files.map((f) => ({ name: f.name, type: f.type, bytes: f.bytes.length, chunks: Math.ceil(f.bytes.length / CHUNK_BYTES) })),
    schema: 1,
  });
  for (let k = 0; k < files.length; k++) {
    const b = files[k]!.bytes;
    for (let c = 0; c * CHUNK_BYTES < b.length; c++) {
      await store.set(`${paths.feedbackFiles(m.id)}/${k}-${c}`, { file: k, chunk: c, data: b.subarray(c * CHUNK_BYTES, (c + 1) * CHUNK_BYTES) });
    }
  }
}

const many = (n: number): Msg[] => Array.from({ length: n }, (_, k) => ({ id: id20(k), sentAtMs: T0 + k * 60_000, subject: `Message ${k}` }));

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}

async function mount(opts: { who?: typeof ADMIN; messages?: Msg[]; at?: string; save?: SaveFile; refuse?: { fn: ((op: 'read' | 'write', path: string) => boolean) | null } } = {}) {
  const who = opts.who ?? ADMIN;
  const inner = createLocalStore({ persist: false, refuse: (op, path) => opts.refuse?.fn?.(op, path) ?? false });
  await inner.set(paths.admin(ADMIN.uid), { uid: ADMIN.uid });
  await inner.set(paths.member(MEMBER.uid), { code: 'MINT42', joinedAt: T0, uid: MEMBER.uid });
  for (const m of opts.messages ?? []) await putMessage(inner, m);
  const { store, calls } = spyStore(inner);
  calls.length = 0;
  const auth = createLocalAuth({ user: who, persistKey: null });
  const core = createLocalServices({ store, auth, clock });
  const save = vi.fn<SaveFile>(opts.save ?? (() => {}));
  render(
    <ServicesProvider core={core}>
      <MemoryRouter initialEntries={['/settings', opts.at ?? '/feedback/inbox']} initialIndex={1}>
        <Routes>
          <Route path="/feedback/inbox" element={<FeedbackInboxScreen save={save} />} />
          <Route path="/settings" element={<p>Settings here</p>} />
        </Routes>
        <Where />
      </MemoryRouter>
    </ServicesProvider>,
  );
  return { inner, calls, save };
}

const rowIds = () =>
  within(screen.getByTestId('inbox-list'))
    .getAllByRole('button')
    .map((b) => b.getAttribute('data-testid'));

const blobBytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

describe('sentAt in its three shapes', () => {
  it('a number, { seconds, nanoseconds } and anything with toMillis() give milliseconds', () => {
    expect(sentAtMs(T0)).toBe(T0);
    expect(sentAtMs({ seconds: T0 / 1000, nanoseconds: 123_456_789 })).toBe(T0 + 123);
    expect(sentAtMs({ toMillis: () => T0 + 5 })).toBe(T0 + 5);
    for (const bad of [null, undefined, 'yesterday', NaN, -5, {}, { seconds: 'x' }, { toMillis: () => 'x' }, { toMillis: () => { throw new Error('no'); } }]) {
      expect(sentAtMs(bad)).toBe(0);
    }
  });

  it('readInbox orders the three shapes newest first and asks the server for one more than a page', async () => {
    const rows = [
      { id: 'a', sentAt: { seconds: (T0 + 60_000) / 1000, nanoseconds: 0 }, subject: 'middle' },
      { id: 'b', sentAt: T0 + 120_000, subject: 'newest' },
      { id: 'c', sentAt: { toMillis: () => T0 }, subject: 'oldest' },
    ];
    const list = vi.fn(async () => rows);
    const page = await readInbox({ list } as unknown as Store, 2);
    expect(list).toHaveBeenCalledWith('feedback', { orderBy: ['sentAt', 'desc'], limit: 3 }, { source: 'server' });
    expect(page.items.map((i) => i.subject)).toEqual(['newest', 'middle']);
    expect(page.more).toBe(true);
    expect(sentLabel(T0)).toBe('1 Dec 2026, 11:30 am');
    expect(sentLabel(0)).toBe('Time unknown');
  });

  it('itemOf trusts no field: wrong kinds become empty, and a message without an id is dropped', () => {
    expect(itemOf({ subject: 'x' })).toBeNull();
    const it = itemOf({ id: 'm1', senderName: 5, senderEmailVerified: 'yes', subject: { html: 1 }, files: [{ name: 3, type: null, bytes: -1, chunks: 1.5 }, 'junk'] })!;
    expect(it.senderName).toBe('');
    expect(it.senderEmailVerified).toBe(false);
    expect(it.subject).toBe('');
    expect(it.files).toEqual([
      { name: '', type: '', bytes: 0, chunks: 0 },
      { name: '', type: '', bytes: 0, chunks: 0 },
    ]);
  });
});

describe('who may open it', () => {
  it('a member sees a line for the app owner with a link to Settings, and nothing under feedback is read', async () => {
    const { calls } = await mount({ who: MEMBER, messages: many(2) });
    expect(await screen.findByText('This page is for the app owner')).toBeTruthy();
    expect(screen.getByTestId('screen-feedback-inbox')).toBeTruthy();
    expect(screen.queryByTestId('inbox-list')).toBeNull();
    expect(calls.filter((c) => c.path.startsWith('feedback'))).toEqual([]);
    fireEvent.click(screen.getByTestId('act-open-settings'));
    expect(screen.getByTestId('where').textContent).toBe('/settings');
  });
});

describe('the list', () => {
  it('lists newest first, 25 at a time, and "Show more" reads again with a higher limit', async () => {
    const { calls } = await mount({ messages: many(30) });
    await screen.findByTestId('inbox-list');
    const ids = rowIds();
    expect(ids).toHaveLength(PAGE_SIZE);
    expect(ids[0]).toBe(`inbox-row-${id20(29)}`);
    expect(ids[24]).toBe(`inbox-row-${id20(5)}`);
    expect(screen.getByText('25+ messages, newest first')).toBeTruthy();
    const reads = () => calls.filter((c) => c.op === 'list' && c.path === 'feedback').map((c) => c.args.slice(1));
    expect(reads()).toEqual([[{ orderBy: ['sentAt', 'desc'], limit: 26 }, { source: 'server' }]]);
    fireEvent.click(screen.getByTestId('act-more-inbox'));
    await waitFor(() => expect(rowIds()).toHaveLength(30));
    expect(rowIds()[29]).toBe(`inbox-row-${id20(0)}`);
    expect(reads()[1]).toEqual([{ orderBy: ['sentAt', 'desc'], limit: 51 }, { source: 'server' }]);
    expect(screen.queryByTestId('act-more-inbox')).toBeNull();
  });

  it('exactly 25: no "Show more"', async () => {
    await mount({ messages: many(25) });
    await screen.findByTestId('inbox-list');
    expect(rowIds()).toHaveLength(25);
    expect(screen.queryByTestId('act-more-inbox')).toBeNull();
  });

  it('a row shows the sender, the subject (or "No subject"), when it was sent and how many files', async () => {
    await mount({
      messages: [
        { id: id20('a'), sentAtMs: T0, subject: 'Tulsi leaves curling', files: [{ name: 'leaf.jpg', type: 'image/jpeg', bytes: pattern(10) }, { name: 'n.txt', type: 'text/plain', bytes: pattern(4) }] },
        { id: id20('b'), sentAtMs: T0 - 1000, subject: '', senderName: '' },
      ],
    });
    const row = await screen.findByTestId(`inbox-row-${id20('a')}`);
    expect(row.textContent).toContain('Meera Test');
    expect(row.textContent).toContain('Tulsi leaves curling');
    expect(row.textContent).toContain('1 Dec 2026, 11:30 am');
    expect(row.textContent).toContain('2 files');
    const other = screen.getByTestId(`inbox-row-${id20('b')}`);
    expect(other.textContent).toContain('No subject');
    expect(other.textContent).toContain('Someone');
    expect(other.textContent).not.toContain('file');
  });

  it('empty: "No messages yet."', async () => {
    await mount({ messages: [] });
    expect(await screen.findByText('No messages yet.')).toBeTruthy();
    expect(screen.queryByTestId('inbox-list')).toBeNull();
  });

  it('a failed read shows a plain line and act-retry-inbox reads again', async () => {
    const refuse = { fn: ((op: 'read' | 'write', path: string) => op === 'read' && path === 'feedback') as ((op: 'read' | 'write', path: string) => boolean) | null };
    await mount({ messages: many(2), refuse });
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load the feedback. Check the connection and try again.');
    refuse.fn = null;
    fireEvent.click(screen.getByTestId('act-retry-inbox'));
    await screen.findByTestId('inbox-list');
    expect(rowIds()).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Show more" that fails says so and can be tried again', async () => {
    const refuse = { fn: null as ((op: 'read' | 'write', path: string) => boolean) | null };
    await mount({ messages: many(27), refuse });
    await screen.findByTestId('inbox-list');
    refuse.fn = (op, path) => op === 'read' && path === 'feedback';
    fireEvent.click(screen.getByTestId('act-more-inbox'));
    expect(await screen.findByText('Could not load more. Try again.')).toBeTruthy();
    refuse.fn = null;
    fireEvent.click(screen.getByTestId('act-more-inbox'));
    await waitFor(() => expect(rowIds()).toHaveLength(27));
  });

  it('Back goes to Settings', async () => {
    await mount({ messages: many(1) });
    await screen.findByTestId('inbox-list');
    fireEvent.click(screen.getByTestId('act-go-back'));
    expect(screen.getByTestId('where').textContent).toBe('/settings');
  });
});

describe('an opened message', () => {
  const files = [
    { name: 'balcony photo.jpg', type: 'image/jpeg', bytes: pattern(CHUNK_BYTES + 1234, 1) },
    { name: 'notes.txt', type: 'text/plain', bytes: pattern(9, 2) },
  ];

  it('opens with its sender, unverified address (no mailto), time, subject, text, files and small print', async () => {
    await mount({ messages: [{ id: id20(1), sentAtMs: T0, subject: 'Money plant', text: 'Line one\nLine two', files }] });
    fireEvent.click(await screen.findByTestId(`inbox-row-${id20(1)}`));
    const msg = await screen.findByTestId('inbox-message');
    expect(screen.getByTestId('where').textContent).toBe(`/feedback/inbox?m=${id20(1)}`);
    expect(msg.textContent).toContain('Meera Test');
    expect(msg.textContent).toContain('someone@example.com');
    expect(within(msg).getByTestId('inbox-unverified').textContent).toBe('not verified');
    expect(within(msg).queryByTestId('inbox-mailto')).toBeNull();
    expect(msg.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(msg.textContent).toContain('1 Dec 2026, 11:30 am');
    expect(within(msg).getByRole('heading', { level: 2 }).textContent).toBe('Money plant');
    expect(within(msg).getByTestId('inbox-text').textContent).toBe('Line one\nLine two');
    expect(within(msg).getByTestId('inbox-meta').textContent).toBe('Version 0.9.1 · TestPhone/1.0');
    expect(within(msg).getByTestId('inbox-file-0').textContent).toContain('balcony photo.jpg');
    expect(within(msg).getByTestId('inbox-file-0').textContent).toContain('701 KB');
    expect(within(msg).getByTestId('inbox-file-1').textContent).toContain('notes.txt');
    // Back closes the message and returns to the list, with no extra history step.
    fireEvent.click(screen.getByTestId('act-go-back'));
    await screen.findByTestId('inbox-list');
    expect(screen.getByTestId('where').textContent).toBe('/feedback/inbox');
  });

  it('a verified address gets a mailto: link; an address that is not plain never does', () => {
    expect(mailtoOf({ senderEmail: 'someone@example.com', senderEmailVerified: true })).toBe('mailto:someone@example.com');
    expect(mailtoOf({ senderEmail: 'someone@example.com', senderEmailVerified: false })).toBeNull();
    expect(mailtoOf({ senderEmail: 'a@example.com?bcc=b@example.com', senderEmailVerified: true })).toBeNull();
    expect(mailtoOf({ senderEmail: 'javascript:alert(1)//@x.com', senderEmailVerified: true })).toBeNull();
  });

  it('a verified sender shows the link and no "not verified"', async () => {
    await mount({ messages: [{ id: id20(2), senderEmailVerified: true }], at: `/feedback/inbox?m=${id20(2)}` });
    const msg = await screen.findByTestId('inbox-message');
    expect(within(msg).getByTestId('inbox-mailto').getAttribute('href')).toBe('mailto:someone@example.com');
    expect(within(msg).queryByTestId('inbox-unverified')).toBeNull();
  });

  it('opened by its address (a reload) it shows; one past the list is read on its own; a missing one says so', async () => {
    const { calls } = await mount({ messages: many(30), at: `/feedback/inbox?m=${id20(0)}` });
    const msg = await screen.findByTestId('inbox-message');
    expect(within(msg).getByRole('heading', { level: 2 }).textContent).toBe('Message 0');
    expect(calls.some((c) => c.op === 'get' && c.path === `feedback/${id20(0)}`)).toBe(true);
    cleanup();
    await mount({ messages: many(1), at: `/feedback/inbox?m=${id20(99)}` });
    expect(await screen.findByText('This message is not here')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-close-message'));
    await screen.findByTestId('inbox-list');
  });

  it('Save reads the chunks, joins them byte for byte and names the file with savedFile', async () => {
    const { save, calls } = await mount({ messages: [{ id: id20(3), files }], at: `/feedback/inbox?m=${id20(3)}` });
    await screen.findByTestId('inbox-message');
    fireEvent.click(screen.getByTestId('act-save-file-0'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [blob, name] = save.mock.calls[0]!;
    expect(name).toBe('balcony photo.jpg');
    expect(name).toBe(savedFile('balcony photo.jpg', 'image/jpeg').name);
    expect(blob.type).toBe('image/jpeg');
    expect(await blobBytes(blob)).toEqual(files[0]!.bytes);
    // Each chunk by its id, from the server; the sub-collection is never listed.
    const chunkReads = calls.filter((c) => c.path.startsWith(`feedback/${id20(3)}/files`));
    expect(chunkReads.map((c) => `${c.op} ${c.path}`)).toEqual([`get feedback/${id20(3)}/files/0-0`, `get feedback/${id20(3)}/files/0-1`]);
    expect(chunkReads.every((c) => (c.args[1] as { source?: string })?.source === 'server')).toBe(true);
    fireEvent.click(screen.getByTestId('act-save-file-1'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![1]).toBe('notes.txt');
    expect(await blobBytes(save.mock.calls[1]![0])).toEqual(files[1]!.bytes);
  });

  it('a stored name and type off the list are saved as .bin, application/octet-stream; a path and marks are cleaned off', async () => {
    const odd = [
      { name: 'page.html', type: 'text/html', bytes: pattern(5) },
      { name: '../../Open me‮gpj.exe', type: 'IMAGE/PNG', bytes: pattern(6) },
    ];
    const { save } = await mount({ messages: [{ id: id20(4), files: odd }], at: `/feedback/inbox?m=${id20(4)}` });
    await screen.findByTestId('inbox-message');
    fireEvent.click(screen.getByTestId('act-save-file-0'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![1]).toBe('page.bin');
    expect(save.mock.calls[0]![0].type).toBe('application/octet-stream');
    fireEvent.click(screen.getByTestId('act-save-file-1'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![1]).toBe('Open megpj.bin');
    expect(save.mock.calls[1]![0].type).toBe('application/octet-stream');
  });

  it('chunks that do not add up are refused: "This file could not be read." and nothing is saved', async () => {
    const id = id20(5);
    const { inner, save } = await mount({ messages: [{ id, files: [{ name: 'a.txt', type: 'text/plain', bytes: pattern(10) }, { name: 'b.txt', type: 'text/plain', bytes: pattern(10) }] }], at: `/feedback/inbox?m=${id}` });
    // a.txt: its only chunk is a byte short. b.txt: its chunk is gone.
    await inner.set(`${paths.feedbackFiles(id)}/0-0`, { file: 0, chunk: 0, data: pattern(9) });
    await inner.remove(`${paths.feedbackFiles(id)}/1-0`);
    await screen.findByTestId('inbox-message');
    fireEvent.click(screen.getByTestId('act-save-file-0'));
    await waitFor(() => expect(screen.getByTestId('inbox-file-0').textContent).toContain('This file could not be read.'));
    expect(screen.queryByTestId('act-save-file-0')).toBeNull();
    fireEvent.click(screen.getByTestId('act-save-file-1'));
    await waitFor(() => expect(screen.getByTestId('inbox-file-1').textContent).toContain('This file could not be read.'));
    expect(save).not.toHaveBeenCalled();
  });

  it('numbers out of range or in disagreement are refused before any read', async () => {
    const id = id20(6);
    const { calls, save } = await mount({
      messages: [{ id, storedFiles: [{ name: 'a.txt', type: 'text/plain', bytes: 10, chunks: 2 }, { name: 'b.pdf', type: 'application/pdf', bytes: 9_000_000, chunks: 13 }, { name: 'c.png', type: 'image/png', bytes: 0, chunks: 1 }] }],
      at: `/feedback/inbox?m=${id}`,
    });
    await screen.findByTestId('inbox-message');
    for (const k of [0, 1, 2]) {
      expect(screen.getByTestId(`inbox-file-${k}`).textContent).toContain('This file could not be read.');
      expect(screen.queryByTestId(`act-save-file-${k}`)).toBeNull();
    }
    expect(calls.filter((c) => c.path.includes('/files/'))).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('a read that fails for want of a connection says "Try again", and the next try saves', async () => {
    const id = id20(7);
    const refuse = { fn: null as ((op: 'read' | 'write', path: string) => boolean) | null };
    const { save } = await mount({ messages: [{ id, files: [{ name: 'a.txt', type: 'text/plain', bytes: pattern(10) }] }], at: `/feedback/inbox?m=${id}`, refuse });
    await screen.findByTestId('inbox-message');
    refuse.fn = (op, path) => op === 'read' && path.includes('/files/');
    fireEvent.click(screen.getByTestId('act-save-file-0'));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save a.txt. Try again.');
    refuse.fn = null;
    fireEvent.click(screen.getByTestId('act-save-file-0'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  });

  it('stored HTML is never injected: the subject and text show as plain text', async () => {
    const html = '<img src=x onerror="window.__hit=1"><b>bold</b><script>window.__hit=2</script>';
    await mount({ messages: [{ id: id20(8), subject: '<i>hi</i>', text: html, senderName: '<a href="https://example.com">x</a>' }], at: `/feedback/inbox?m=${id20(8)}` });
    const msg = await screen.findByTestId('inbox-message');
    expect(msg.querySelector('img, b, i, script, a[href^="https"]')).toBeNull();
    expect(within(msg).getByTestId('inbox-text').textContent).toBe(html);
    expect(within(msg).getByRole('heading', { level: 2 }).textContent).toBe('<i>hi</i>');
    expect((window as { __hit?: number }).__hit).toBeUndefined();
  });

  it('an empty text falls back to the words of the stored document, still as plain text', async () => {
    const doc = JSON.stringify({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'First <b>line</b>', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second' }, { type: 'hardBreak' }, { type: 'text', text: 'third' }] },
      ],
    });
    expect(textOfDoc(doc)).toBe('First <b>line</b>\nSecond\nthird');
    expect(textOfDoc('not json')).toBe('');
    await mount({ messages: [{ id: id20(9), text: '', docJson: doc }], at: `/feedback/inbox?m=${id20(9)}` });
    const msg = await screen.findByTestId('inbox-message');
    expect(within(msg).getByTestId('inbox-text').textContent).toBe('First <b>line</b>\nSecond\nthird');
    expect(msg.querySelector('b, a[href^="javascript"]')).toBeNull();
  });
});

describe('readFile and the checks behind it', () => {
  const file = (bytes: number, chunks: number) => ({ name: 'a.txt', type: 'text/plain', bytes, chunks });

  it('fileShapeOk: 1 byte to 3 MiB, 1 to 5 chunks, as many chunks as 700 KiB pieces', () => {
    expect(fileShapeOk(file(1, 1))).toBe(true);
    expect(fileShapeOk(file(CHUNK_BYTES, 1))).toBe(true);
    expect(fileShapeOk(file(CHUNK_BYTES + 1, 2))).toBe(true);
    expect(fileShapeOk(file(3 * 1024 * 1024, 5))).toBe(true);
    expect(fileShapeOk(file(0, 1))).toBe(false);
    expect(fileShapeOk(file(CHUNK_BYTES + 1, 1))).toBe(false);
    expect(fileShapeOk(file(10, 2))).toBe(false);
    expect(fileShapeOk(file(3 * 1024 * 1024 + 1, 5))).toBe(false);
    expect(fileShapeOk(file(1.5, 1))).toBe(false);
  });

  it('takes a Firestore Bytes (toUint8Array) as well as a Uint8Array; a chunk too long or without bytes is refused', async () => {
    const data = pattern(12);
    const docs: Record<string, unknown> = { [`feedback/${id20(1)}/files/0-0`]: { data: { toUint8Array: () => data } } };
    const store = { get: async (p: string) => docs[p] ?? null } as unknown as Store;
    expect(await readFile(store, id20(1), 0, file(12, 1))).toEqual(data);
    await expect(readFile(store, id20(1), 0, file(11, 1))).rejects.toBeInstanceOf(UnreadableFile);
    docs[`feedback/${id20(1)}/files/0-0`] = { data: 'AAAA' };
    await expect(readFile(store, id20(1), 0, file(3, 1))).rejects.toBeInstanceOf(UnreadableFile);
    await expect(readFile(store, '../x', 0, file(3, 1))).rejects.toBeInstanceOf(UnreadableFile);
  });
});

describe('the inbox only reads', () => {
  it('opening the list, a message and a file makes no write of any kind', async () => {
    const { calls, save } = await mount({ messages: [{ id: id20(1), files: [{ name: 'a.txt', type: 'text/plain', bytes: pattern(10) }] }] });
    fireEvent.click(await screen.findByTestId(`inbox-row-${id20(1)}`));
    await screen.findByTestId('inbox-message');
    fireEvent.click(screen.getByTestId('act-save-file-0'));
    await waitFor(() => expect(save).toHaveBeenCalled());
    await act(async () => {});
    expect(calls.filter((c) => ['put', 'set', 'patch', 'remove'].includes(c.op))).toEqual([]);
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });
});
