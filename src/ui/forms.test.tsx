// s49: a form submits only itself, and the keyboard's Search, Next, Done and Send keys do what they say.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { City, Listing, Profile, Seller } from '../domain/types';
import { AttachPicker, type Attach } from '../shop/referrals/AttachPicker';
import { listing } from '../shop/referrals/fixtures';
import { ListingSheet } from '../shop/seller/ListingSheet';
import { ReportForm } from '../social/feed/ReportForm';
import { Button, Field, Form, PhotoPicker, PlantThumb, Select, Sheet, TextArea, TextInput, ToastProvider } from './index';

afterEach(() => cleanup());

const enter = (el: Element, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(el, { key: 'Enter', code: 'Enter', keyCode: 13, ...init });

/* ---------- phone-1, phone-2: a form in a Sheet opened from inside another form ---------- */

function Nested({ outer, inner }: { outer: () => void; inner: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Form onSubmit={outer} data-testid="outer-form">
      <Field label="Post">
        <TextInput data-testid="outer-text" />
      </Field>
      <Button onClick={() => setOpen(true)} data-testid="open-sheet">
        Attach a product
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Attach" testId="inner-sheet">
        <Form onSubmit={() => {}} role="search">
          <Field label="Search the Shop">
            <TextInput type="search" enterKeyHint="search" data-testid="inner-search" />
          </Field>
        </Form>
        <Form onSubmit={inner} data-testid="inner-form">
          <Field label="Link">
            <TextInput type="url" enterKeyHint="done" data-testid="inner-link" />
          </Field>
          <Button type="submit" data-testid="inner-save">
            Attach this link
          </Button>
        </Form>
      </Sheet>
      <Button type="submit" variant="main" data-testid="outer-save">
        Post
      </Button>
    </Form>
  );
}

describe('a Form inside a Sheet opened from inside another Form', () => {
  function setup() {
    const outer = vi.fn();
    const inner = vi.fn();
    render(<Nested outer={outer} inner={inner} />);
    fireEvent.click(screen.getByTestId('open-sheet'));
    const sheet = screen.getByTestId('inner-sheet');
    // The sheet is portalled to body: in the page it sits outside the outer form.
    expect(screen.getByTestId('outer-form').contains(sheet)).toBe(false);
    return { outer, inner, sheet };
  }

  it('submits only itself from its submit button', () => {
    const { outer, inner, sheet } = setup();
    fireEvent.click(within(sheet).getByTestId('inner-save'));
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('submits only itself from Enter on its Done field', () => {
    const { outer, inner, sheet } = setup();
    enter(within(sheet).getByTestId('inner-link'));
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('submits only itself when its submit event fires directly', () => {
    const { outer, inner } = setup();
    fireEvent.submit(screen.getByTestId('inner-form'));
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('submits nothing from Enter in the inner search field', () => {
    const { outer, inner, sheet } = setup();
    const search = within(sheet).getByTestId('inner-search');
    search.focus();
    const notCancelled = enter(search);
    expect(notCancelled).toBe(false);
    expect(inner).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(search);
  });

  it('leaves the outer form working: its own button still submits it once', () => {
    const { outer, inner } = setup();
    fireEvent.click(screen.getByTestId('outer-save'));
    expect(outer).toHaveBeenCalledOnce();
    expect(inner).not.toHaveBeenCalled();
  });
});

/* The real attach picker inside a compose-like form (phone-1 and phone-2 as they happened). */

const UID = 'u-author-meera';

async function attachCore(): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Rao' } });
  await core.store.put(paths.listings, listing('l-coco', { title: 'Cocopeat block, 5 kg', createdAt: 2 }));
  return core;
}

function Compose({ onPost, log }: { onPost: (a: Attach | undefined) => void; log: (Attach | undefined)[] }) {
  const [attach, setAttach] = useState<Attach | undefined>(undefined);
  return (
    <Form onSubmit={() => onPost(attach)} data-testid="compose-form">
      <Field label="Your post">
        <TextArea data-testid="input-post-text" />
      </Field>
      <AttachPicker
        value={attach}
        onChange={(v) => {
          log.push(v);
          setAttach(v);
        }}
      />
      <Button type="submit" variant="main" data-testid="act-post">
        Post
      </Button>
    </Form>
  );
}

describe('AttachPicker inside the compose form', () => {
  async function setup() {
    const core = await attachCore();
    const onPost = vi.fn();
    const log: (Attach | undefined)[] = [];
    render(
      <MemoryRouter>
        <ServicesProvider core={core}>
          <Compose onPost={onPost} log={log} />
        </ServicesProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId('act-attach-open'));
    return { onPost, log, sheet: screen.getByTestId('attach-sheet') };
  }

  it('"Attach this link" attaches the link and leaves the post unsent (phone-1)', async () => {
    const { onPost, log, sheet } = await setup();
    fireEvent.click(within(sheet).getByTestId('act-attach-link'));
    fireEvent.change(within(sheet).getByTestId('input-attach-link'), { target: { value: 'https://example.com/pots' } });
    fireEvent.click(within(sheet).getByTestId('act-attach-save-link'));
    expect(log).toEqual([{ type: 'link', url: 'https://example.com/pots' }]);
    expect(onPost).not.toHaveBeenCalled();
    expect(await screen.findByTestId('attach-current')).toBeTruthy();
    expect(screen.queryByTestId('attach-sheet')).toBeNull();
  });

  it('the keyboard Done on the link attaches it and leaves the post unsent', async () => {
    const { onPost, log, sheet } = await setup();
    fireEvent.click(within(sheet).getByTestId('act-attach-link'));
    const input = within(sheet).getByTestId('input-attach-link');
    fireEvent.change(input, { target: { value: 'https://example.com/pots' } });
    enter(input);
    expect(log).toEqual([{ type: 'link', url: 'https://example.com/pots' }]);
    expect(onPost).not.toHaveBeenCalled();
  });

  it('the Search key in "Search the Shop" keeps the sheet open and sends nothing (phone-2)', async () => {
    const { onPost, log, sheet } = await setup();
    const input = within(sheet).getByTestId('input-attach-search');
    fireEvent.change(input, { target: { value: 'coco' } });
    enter(input);
    expect(onPost).not.toHaveBeenCalled();
    expect(log).toEqual([]);
    expect(screen.getByTestId('attach-sheet')).toBeTruthy();
    expect(await within(sheet).findByTestId('pick-listing-l-coco')).toBeTruthy();
  });

  it('the post still goes out from its own button, carrying the attachment', async () => {
    const { onPost, sheet } = await setup();
    fireEvent.click(within(sheet).getByTestId('act-attach-link'));
    fireEvent.change(within(sheet).getByTestId('input-attach-link'), { target: { value: 'https://example.com/pots' } });
    fireEvent.click(within(sheet).getByTestId('act-attach-save-link'));
    fireEvent.click(screen.getByTestId('act-post'));
    expect(onPost).toHaveBeenCalledOnce();
    expect(onPost).toHaveBeenCalledWith({ type: 'link', url: 'https://example.com/pots' });
  });
});

/* ---------- phone-3, phone-5: Search and Next submit nothing; the last field's Done submits once ---------- */

function EditForm({ onSubmit, busy = false }: { onSubmit: () => void; busy?: boolean }) {
  return (
    <Form onSubmit={onSubmit}>
      <Field label="Nickname">
        <TextInput enterKeyHint="next" data-testid="nick" />
      </Field>
      <Field label="Kind">
        <Select options={[{ value: 'a', label: 'A' }]} data-testid="kind" />
      </Field>
      <Field label="Plant">
        <TextInput enterKeyHint="search" data-testid="plant" />
      </Field>
      <PhotoPicker onPick={() => {}} testId="pic" />
      <label>
        <input type="checkbox" data-testid="tick" /> Show it
      </label>
      <Field label="Disabled">
        <TextInput disabled data-testid="off" />
      </Field>
      <Field label="Height">
        <TextInput enterKeyHint="next" data-testid="height" />
      </Field>
      <Field label="Note">
        <TextArea enterKeyHint="enter" data-testid="note" />
      </Field>
      <Field label="Pot size">
        <TextInput enterKeyHint="done" data-testid="pot" />
      </Field>
      <Button type="submit" variant="main" busy={busy} data-testid="save">
        Save
      </Button>
    </Form>
  );
}

describe('the keyboard keys on a form', () => {
  it('Search submits nothing and lets go of the keyboard', () => {
    const onSubmit = vi.fn();
    render(<EditForm onSubmit={onSubmit} />);
    const plant = screen.getByTestId('plant');
    plant.focus();
    expect(enter(plant)).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(plant);
  });

  it('Next moves to the next field of the form and submits nothing', () => {
    const onSubmit = vi.fn();
    render(<EditForm onSubmit={onSubmit} />);
    const nick = screen.getByTestId('nick');
    nick.focus();
    expect(enter(nick)).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('kind'));
    // Past the photo buttons, their hidden file inputs, the tick box and a disabled field.
    const height = screen.getByTestId('height');
    height.focus();
    expect(enter(height)).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('note'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Next on the last entry lets go of the keyboard and submits nothing', () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <TextInput enterKeyHint="next" data-testid="only" />
        <Button type="submit">Save</Button>
      </Form>,
    );
    const only = screen.getByTestId('only');
    only.focus();
    expect(enter(only)).toBe(false);
    expect(document.activeElement).not.toBe(only);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Done on the last field submits once', () => {
    const onSubmit = vi.fn();
    render(<EditForm onSubmit={onSubmit} />);
    expect(enter(screen.getByTestId('pot'))).toBe(false);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('Done submits nothing while the submit button is busy', () => {
    const onSubmit = vi.fn();
    render(<EditForm onSubmit={onSubmit} busy />);
    enter(screen.getByTestId('pot'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter while a word is still being composed does nothing', () => {
    const onSubmit = vi.fn();
    render(<EditForm onSubmit={onSubmit} />);
    const pot = screen.getByTestId('pot');
    expect(enter(pot, { keyCode: 229 })).toBe(true);
    expect(enter(pot, { isComposing: true } as Partial<KeyboardEventInit>)).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter in a TextArea that is not a Send box adds a line and submits nothing', () => {
    const onSubmit = vi.fn();
    render(<EditForm onSubmit={onSubmit} />);
    expect(enter(screen.getByTestId('note'))).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a field's own onKeyDown runs first and can take the key", () => {
    const onSubmit = vi.fn();
    const own = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <Form onSubmit={onSubmit}>
        <TextInput enterKeyHint="done" onKeyDown={own} data-testid="x" />
        <Button type="submit">Save</Button>
      </Form>,
    );
    enter(screen.getByTestId('x'));
    expect(own).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/* ---------- phone-4: Send on a TextArea ---------- */

function CommentBox({ sent }: { sent: string[] }) {
  const [text, setText] = useState('');
  return (
    <Form onSubmit={() => sent.push(text)}>
      <Field label="Your comment">
        <TextArea value={text} onChange={(e) => setText(e.currentTarget.value)} enterKeyHint="send" data-testid="comment" />
      </Field>
      <Button type="submit" variant="main">
        Send
      </Button>
    </Form>
  );
}

describe('Send on a TextArea', () => {
  it('Enter without Shift submits once, with trailing blank lines trimmed', () => {
    const sent: string[] = [];
    render(<CommentBox sent={sent} />);
    const box = screen.getByTestId('comment') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Mine did the same in May\nTwice, in fact\n\n  \n' } });
    expect(enter(box)).toBe(false);
    expect(sent).toEqual(['Mine did the same in May\nTwice, in fact']);
    expect(box.value).toBe('Mine did the same in May\nTwice, in fact');
  });

  it('Shift+Enter adds a line and submits nothing', () => {
    const sent: string[] = [];
    render(<CommentBox sent={sent} />);
    const box = screen.getByTestId('comment');
    fireEvent.change(box, { target: { value: 'First line' } });
    expect(enter(box, { shiftKey: true })).toBe(true);
    expect(sent).toEqual([]);
  });

  it('the report box sends its reason on Enter', async () => {
    const send = vi.fn(async (_reason: string) => {});
    const onDone = vi.fn();
    render(
      <ToastProvider>
        <ReportForm send={send} onDone={onDone} testId="report-form" />
      </ToastProvider>,
    );
    const box = screen.getByTestId('report-reason');
    fireEvent.change(box, { target: { value: 'Selling a plant that is not real\n\n' } });
    await act(async () => {
      enter(box);
    });
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith('Selling a plant that is not real');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });
});

/* ---------- New listing: Next on Unit and Search on the plant keep the sheet open (phone-3, phone-5) ---------- */

const SELLER_UID = 'u-seller-ravi';
const NOW = 1_765_022_400_000;
const DELHI: City = { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' };
const SELLER: Seller = { uid: SELLER_UID, name: 'Ravi Pots', kind: 'individual', cityId: 'delhi', area: 'Saket', contact: { whatsapp: '+919000000001' }, about: '', createdAt: NOW };

function Wrap({ core, children }: { core: CoreServices; children: ReactNode }) {
  return (
    <MemoryRouter>
      <ServicesProvider core={core}>
        <ToastProvider>{children}</ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}

describe('New listing', () => {
  async function setup() {
    const core = createLocalServices({ user: { uid: SELLER_UID, displayName: 'Ravi Pots' }, clock: { now: () => NOW } });
    const profile: Profile = { uid: SELLER_UID, displayName: 'Ravi Pots', city: DELHI, consentAt: NOW, analyticsOn: true, isSeller: true, createdAt: NOW };
    await core.store.set(paths.user(SELLER_UID), profile);
    await core.store.set(paths.seller(SELLER_UID), SELLER);
    const onClose = vi.fn();
    render(
      <Wrap core={core}>
        <ListingSheet open seller={SELLER} listing={null} onClose={onClose} />
      </Wrap>,
    );
    await screen.findByTestId('listing-form');
    const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
    type('input-listing-title', 'Clay pot test');
    fireEvent.change(screen.getByTestId('select-listing-category'), { target: { value: 'pot' } });
    type('input-listing-price', '150');
    type('input-listing-unit', 'each');
    return { core, onClose, type };
  }

  it('Next on Unit moves to the plant search and saves nothing', async () => {
    const { core, onClose } = await setup();
    const unit = screen.getByTestId('input-listing-unit');
    unit.focus();
    expect(enter(unit)).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('input-listing-plant'));
    await act(async () => {});
    expect(screen.getByTestId('listing-form')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(await core.store.list<Listing>(paths.listings)).toEqual([]);
  });

  it('Search on the plant field keeps the sheet open and saves nothing', async () => {
    const { core, onClose, type } = await setup();
    type('input-listing-plant', 'tulsi');
    expect(enter(screen.getByTestId('input-listing-plant'))).toBe(false);
    await act(async () => {});
    expect(screen.getByTestId('listing-form')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(await core.store.list<Listing>(paths.listings)).toEqual([]);
    expect(screen.getAllByTestId(/^pick-plant-/).length).toBeGreaterThan(0);
  });

  it('Done on the reward, the last field, saves the listing once', async () => {
    const { core, onClose } = await setup();
    expect(screen.getByTestId('input-listing-reward').getAttribute('enterkeyhint')).toBe('done');
    await act(async () => {
      enter(screen.getByTestId('input-listing-reward'));
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(await core.store.list<Listing>(paths.listings)).toHaveLength(1);
  });
});

/* ---------- harm-1, the component part ---------- */

describe('PlantThumb', () => {
  it('draws a stored thumb only when it is a data:image/ URL', () => {
    const { container, rerender } = render(<PlantThumb thumb="data:image/jpeg;base64,AAAA" alt="Money plant" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    for (const bad of ['https://tracker.example.net/p.gif', 'http://example.com/a.jpg', '//example.com/a.jpg', 'javascript:alert(1)', 'blob:https://example.com/x', 'data:text/html,hi', '/assets/a.jpg', '']) {
      rerender(<PlantThumb thumb={bad} alt="Money plant" />);
      expect(container.querySelector('img'), bad).toBeNull();
      expect(container.querySelector('svg'), bad).toBeTruthy();
    }
  });

  it('draws a picture shipped with the app from src, and never one from another host', () => {
    const { container, rerender } = render(<PlantThumb src="/assets/money-plant-1a2b.jpg" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/assets/money-plant-1a2b.jpg');
    for (const bad of ['https://example.com/a.jpg', '//example.com/a.jpg', '/\\example.com/a.jpg', 'javascript:alert(1)']) {
      rerender(<PlantThumb src={bad} />);
      expect(container.querySelector('img'), bad).toBeNull();
    }
  });
});
