// The `post.attach` slot (s24's compose screen renders it): attach a Shop listing or an outside https link.
import { useEffect, useState } from 'react';
import { paths } from '../../data/core/paths';
import { useServices } from '../../data/core/services';
import type { Query } from '../../data/core/store';
import type { Listing, Post } from '../../domain/types';
import { Button, Field, Form, Sheet, TextInput } from '../../ui';
import { hostOf, LINK_MAX, parseLink } from './link';
import './referrals.css';

export type Attach = NonNullable<Post['attach']>;
export type AttachPickerProps = { value: Attach | undefined; onChange: (v: Attach | undefined) => void };

type Mode = 'listing' | 'link';

/** Active, visible listings, newest first: the one listings query the rules and indexes allow here. */
export const ACTIVE_LISTINGS: Query = { where: [['hidden', '==', false], ['status', '==', 'active']], orderBy: ['createdAt', 'desc'] };

export function AttachPicker({ value, onChange }: AttachPickerProps) {
  const { store } = useServices();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('listing');
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [chosenTitle, setChosenTitle] = useState<{ id: string; title: string | null } | null>(null);

  // Listings load when the sheet opens on the listing choice.
  useEffect(() => {
    if (!open || mode !== 'listing' || listings) return;
    let live = true;
    setFailed(false);
    store
      .list<Listing>(paths.listings, ACTIVE_LISTINGS)
      .then(
        (rows) => live && setListings(rows),
        () => live && setFailed(true),
      );
    return () => {
      live = false;
    };
  }, [open, mode, listings, store]);

  // The title of the attached listing, for the summary.
  const listingId = value?.type === 'listing' ? value.listingId : null;
  useEffect(() => {
    if (!listingId) return;
    if (chosenTitle?.id === listingId) return;
    let live = true;
    store.get<Listing>(`${paths.listings}/${listingId}`).then(
      (l) => live && setChosenTitle({ id: listingId, title: l?.title ?? null }),
      () => live && setChosenTitle({ id: listingId, title: null }),
    );
    return () => {
      live = false;
    };
  }, [listingId, chosenTitle, store]);

  const close = () => setOpen(false);
  const pick = (l: Listing) => {
    setChosenTitle({ id: l.id, title: l.title });
    onChange({ type: 'listing', listingId: l.id });
    close();
  };
  const saveLink = () => {
    const p = parseLink(link);
    if (!p) {
      setLinkError(link.trim().length > LINK_MAX ? `Keep the link under ${LINK_MAX} characters.` : 'Paste a full address that starts with https://');
      return;
    }
    setLinkError(null);
    onChange({ type: 'link', url: p.url });
    close();
  };

  const q = search.trim().toLowerCase();
  const shown = (listings ?? []).filter((l) => !q || l.title.toLowerCase().includes(q));
  const preview = parseLink(link);

  let summary: string | null = null;
  if (value?.type === 'listing') summary = chosenTitle?.id === value.listingId ? (chosenTitle.title ?? 'No longer listed') : 'A Shop listing';
  if (value?.type === 'link') summary = hostOf(value.url);

  return (
    <div className="rf-attach" data-testid="attach">
      {value ? (
        <div className="rf-attach__current" data-testid="attach-current">
          <span className="rf-attach__kind">{value.type === 'listing' ? 'Shop listing' : 'Link'}</span>
          <span className="rf-attach__what">{summary}</span>
          <div className="rf-attach__acts">
            <Button data-testid="act-attach-open" onClick={() => setOpen(true)}>
              Change
            </Button>
            <Button variant="plain" data-testid="act-attach-remove" onClick={() => onChange(undefined)}>
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <Button data-testid="act-attach-open" onClick={() => setOpen(true)}>
          Attach a product
        </Button>
      )}

      <Sheet open={open} onClose={close} title="Attach a product" testId="attach-sheet">
        <div className="rf-choices" role="group" aria-label="What to attach">
          <button type="button" className="rf-choice" aria-pressed={mode === 'listing'} data-testid="act-attach-listing" onClick={() => setMode('listing')}>
            A listing from the Shop
          </button>
          <button type="button" className="rf-choice" aria-pressed={mode === 'link'} data-testid="act-attach-link" onClick={() => setMode('link')}>
            An outside link
          </button>
        </div>

        {mode === 'listing' ? (
          <div className="rf-pick">
            <Form onSubmit={() => {}} role="search">
              <Field label="Search the Shop">
                <TextInput type="search" enterKeyHint="search" data-testid="input-attach-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tulsi, cocopeat, pots" />
              </Field>
            </Form>
            {failed ? (
              <p className="rf-fine">The Shop did not load. Check your connection and open this again.</p>
            ) : listings === null ? (
              <p className="rf-fine">Loading the Shop...</p>
            ) : shown.length === 0 ? (
              <p className="rf-fine" data-testid="attach-none">{listings.length === 0 ? 'Nothing is listed in the Shop yet. You can attach a link instead.' : 'No listing has that in its title.'}</p>
            ) : (
              <ul className="rf-list">
                {shown.map((l) => (
                  <li key={l.id}>
                    <button type="button" className="rf-pickrow" data-testid={`pick-listing-${l.id}`} aria-pressed={value?.type === 'listing' && value.listingId === l.id} onClick={() => pick(l)}>
                      <span className="rf-pickrow__title">{l.title}</span>
                      <span className="rf-pickrow__by">{l.sellerName}</span>
                      {l.rewardText ? <span className="rf-pickrow__reward">Seller's reward: {l.rewardText}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <Form onSubmit={saveLink} className="rf-pick">
            <Field label="Link to the product" hint="Only https links. People see the site's name before they tap." error={linkError ?? undefined}>
              <TextInput
                type="url"
                inputMode="url"
                enterKeyHint="done"
                data-testid="input-attach-link"
                value={link}
                maxLength={LINK_MAX + 50}
                onChange={(e) => {
                  setLink(e.target.value);
                  setLinkError(null);
                }}
                placeholder="https://"
              />
            </Field>
            {preview ? (
              <p className="rf-fine" data-testid="attach-host">
                Opens {preview.host}
              </p>
            ) : null}
            <Button type="submit" variant="main" block data-testid="act-attach-save-link">
              Attach this link
            </Button>
          </Form>
        )}
      </Sheet>
    </div>
  );
}
