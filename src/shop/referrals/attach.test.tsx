import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { hasSlot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Post } from '../../domain/types';
import { AttachPicker, type Attach } from './AttachPicker';
import { listing } from './fixtures';
import { parseLink } from './link';
import './index';

afterEach(() => cleanup());

const UID = 'u-author-tara';

async function seed(): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Tara Menon' } });
  await core.store.put(paths.listings, listing('l-tulsi', { title: 'Tulsi in a 6 inch pot', rewardText: 'A free neem khali pack', createdAt: 3 }));
  await core.store.put(paths.listings, listing('l-coco', { title: 'Cocopeat block, 5 kg', createdAt: 2 }));
  await core.store.put(paths.listings, listing('l-paused', { title: 'Tulsi seeds', status: 'paused', createdAt: 1 }));
  await core.store.put(paths.listings, listing('l-hidden', { title: 'Tulsi cutting', hidden: true, createdAt: 4 }));
  return core;
}

function Host({ initial, log }: { initial?: Attach; log: (Post['attach'] | undefined)[] }) {
  const [v, setV] = useState<Attach | undefined>(initial);
  return (
    <AttachPicker
      value={v}
      onChange={(n) => {
        log.push(n);
        setV(n);
      }}
    />
  );
}

function show(core: CoreServices, log: (Post['attach'] | undefined)[], initial?: Attach) {
  return render(
    <MemoryRouter>
      <ServicesProvider core={core}>
        <Host initial={initial} log={log} />
      </ServicesProvider>
    </MemoryRouter>,
  );
}

describe('parseLink', () => {
  it('accepts https up to 500 characters and gives the host; refuses http, other schemes, junk and long links', () => {
    expect(parseLink(' https://shop.example.in/p/42?x=1 ')).toEqual({ url: 'https://shop.example.in/p/42?x=1', host: 'shop.example.in' });
    expect(parseLink('http://shop.example.in/p/42')).toBeNull();
    expect(parseLink('javascript:alert(1)')).toBeNull();
    expect(parseLink('shop.example.in')).toBeNull();
    expect(parseLink('')).toBeNull();
    expect(parseLink('https://a.example/' + 'x'.repeat(483))).toBeNull();
    expect(parseLink('https://a.example/' + 'x'.repeat(482))).not.toBeNull();
  });
});

describe('the post.attach slot', () => {
  it('is registered by the slice index', () => {
    expect(hasSlot('post.attach')).toBe(true);
  });

  it('lets the author search active listings and pick one, returning { type: listing, listingId }', async () => {
    const core = await seed();
    const log: (Post['attach'] | undefined)[] = [];
    show(core, log);
    fireEvent.click(await screen.findByTestId('act-attach-open'));
    const sheet = screen.getByTestId('attach-sheet');
    fireEvent.click(within(sheet).getByTestId('act-attach-listing'));
    // Only active, visible listings, newest first.
    await within(sheet).findByTestId('pick-listing-l-tulsi');
    expect(within(sheet).queryByTestId('pick-listing-l-paused')).toBeNull();
    expect(within(sheet).queryByTestId('pick-listing-l-hidden')).toBeNull();
    expect(within(sheet).getByText("Seller's reward: A free neem khali pack")).toBeTruthy();
    fireEvent.change(within(sheet).getByTestId('input-attach-search'), { target: { value: 'coco' } });
    expect(within(sheet).queryByTestId('pick-listing-l-tulsi')).toBeNull();
    fireEvent.click(within(sheet).getByTestId('pick-listing-l-coco'));
    expect(log).toEqual([{ type: 'listing', listingId: 'l-coco' }]);
    expect(screen.queryByTestId('attach-sheet')).toBeNull();
    expect((await screen.findByText('Cocopeat block, 5 kg')).closest('[data-testid="attach-current"]')).toBeTruthy();
  });

  it('takes a pasted https link, shows its host, refuses http, and returns { type: link, url }', async () => {
    const core = await seed();
    const log: (Post['attach'] | undefined)[] = [];
    show(core, log);
    fireEvent.click(await screen.findByTestId('act-attach-open'));
    const sheet = screen.getByTestId('attach-sheet');
    fireEvent.click(within(sheet).getByTestId('act-attach-link'));
    const input = within(sheet).getByTestId('input-attach-link');
    fireEvent.change(input, { target: { value: 'http://pots.example.in/terracotta' } });
    fireEvent.click(within(sheet).getByTestId('act-attach-save-link'));
    expect(log).toEqual([]);
    expect(within(sheet).getByRole('alert').textContent).toContain('https://');
    fireEvent.change(input, { target: { value: 'https://pots.example.in/terracotta' } });
    expect(within(sheet).getByTestId('attach-host').textContent).toBe('Opens pots.example.in');
    fireEvent.click(within(sheet).getByTestId('act-attach-save-link'));
    expect(log).toEqual([{ type: 'link', url: 'https://pots.example.in/terracotta' }]);
    expect(screen.getByTestId('attach-current').textContent).toContain('pots.example.in');
  });

  it('Remove clears the choice with onChange(undefined)', async () => {
    const core = await seed();
    const log: (Post['attach'] | undefined)[] = [];
    show(core, log, { type: 'listing', listingId: 'l-tulsi' });
    await waitFor(() => expect(screen.getByTestId('attach-current').textContent).toContain('Tulsi in a 6 inch pot'));
    fireEvent.click(screen.getByTestId('act-attach-remove'));
    expect(log).toEqual([undefined]);
    expect(screen.queryByTestId('attach-current')).toBeNull();
    expect(screen.getByTestId('act-attach-open').textContent).toBe('Attach a product');
  });
});
