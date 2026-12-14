// Add or edit a listing, in a sheet. A new listing's photo is saved with it; a saved listing's photo is
// swapped through replacePhoto (changeListingPhoto) after its fields are saved.
import { useMemo, useState } from 'react';
import { getPlant, searchPlants } from '../../catalog/core';
import { useServices } from '../../data/core/services';
import { oldPhotoGone } from '../../data/core/photos';
import type { Listing, PhotoSquare, Seller } from '../../domain/types';
import { Button, Chip, Field, Form, PhotoPicker, PlantThumb, Segmented, Select, Sheet, TextArea, TextInput, photoErrorText, savedText, useToast } from '../../ui';
import { addListing, changeListingPhoto, editListing, removeListingPhoto } from './actions';
import {
  CATEGORIES,
  FULFIL,
  MAX,
  UNIT_HINTS,
  checkListing,
  emptyListingDraft,
  isClean,
  listingDraftOf,
  priceHint,
  type Errors,
  type ListingDraft,
  type ListingField,
} from './docs';

const PHOTO_ERRORS = ['PhotoTooLarge', 'PhotoUnreadable', 'PhotoCapReached', 'PhotoNeedsConnection', 'PhotoOldGone'];
function isPhotoError(e: unknown): boolean {
  const n = (e as { name?: unknown } | null)?.name;
  return typeof n === 'string' && PHOTO_ERRORS.includes(n);
}

export function ListingSheet({ open, seller, listing, onClose }: { open: boolean; seller: Seller; listing: Listing | null; onClose: () => void }) {
  if (!open) return null;
  return (
    <Sheet open onClose={onClose} title={listing ? 'Edit listing' : 'New listing'} testId="listing-sheet">
      <ListingForm key={listing?.id ?? 'new'} seller={seller} listing={listing} onDone={onClose} />
    </Sheet>
  );
}

function ListingForm({ seller, listing, onDone }: { seller: Seller; listing: Listing | null; onDone: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [d, setD] = useState<ListingDraft>(listing ? listingDraftOf(listing) : emptyListingDraft());
  const [file, setFile] = useState<Blob | null>(null);
  const [square, setSquare] = useState<PhotoSquare | undefined>();
  const [plantQ, setPlantQ] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const errors: Errors<ListingField> = tried ? checkListing(d) : {};
  const hits = useMemo(() => (plantQ.trim() ? searchPlants(plantQ, 5) : []), [plantQ]);
  const linked = d.catalogId ? getPlant(d.catalogId) : null;

  const set = <K extends keyof ListingDraft>(k: K, v: ListingDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  async function submit() {
    setTried(true);
    setFail(null);
    if (!isClean(checkListing(d))) return;
    setBusy(true);
    try {
      if (!listing) {
        await addListing(services, seller, d, file, square);
      } else {
        await editListing(services, seller, listing, d);
        if (file) await changeListingPhoto(services, listing, file, square);
      }
      toast.show(savedText(services.store, 'Listing saved.'));
      onDone();
    } catch (e) {
      if (oldPhotoGone(e)) {
        toast.show(photoErrorText(e), { tone: 'error' });
        onDone();
      } else {
        setFail(isPhotoError(e) ? photoErrorText(e) : 'Could not save the listing. Check the connection and try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function dropPhoto() {
    if (file || !listing) return setFile(null);
    setBusy(true);
    try {
      await removeListingPhoto(services, listing);
      toast.show('Photo removed.');
      onDone();
    } catch (e) {
      setFail(photoErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  const shownThumb = file ? null : listing?.thumb;

  return (
    <Form onSubmit={() => void submit()} className="sel-form" data-testid="listing-form">
      <Field label="Title" error={errors.title}>
        <TextInput value={d.title} maxLength={MAX.title} enterKeyHint="next" placeholder="Tulsi in a 6 inch pot" onChange={(e) => set('title', e.target.value)} data-testid="input-listing-title" />
      </Field>
      <Field label="Category" error={errors.category}>
        <Select
          value={d.category}
          onChange={(e) => set('category', e.target.value as ListingDraft['category'])}
          options={[{ value: '', label: 'Pick one' }, ...CATEGORIES]}
          data-testid="select-listing-category"
        />
      </Field>
      <div className="sel-pair">
        <Field label="Price in Rs" hint={priceHint(d.price)} error={errors.price}>
          <TextInput value={d.price} inputMode="decimal" enterKeyHint="next" placeholder="120" onChange={(e) => set('price', e.target.value)} data-testid="input-listing-price" />
        </Field>
        <Field label="Unit" error={errors.unit}>
          <TextInput value={d.unit} maxLength={MAX.unit} enterKeyHint="next" list="sel-units" onChange={(e) => set('unit', e.target.value)} data-testid="input-listing-unit" />
        </Field>
      </div>
      <datalist id="sel-units">
        {UNIT_HINTS.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>

      <Field label="Plant from the catalogue (optional)" hint={linked ? undefined : 'Linking it lets buyers open the care guide.'}>
        {linked ? (
          <div className="sel-linked">
            <Chip tone="leaf">{linked.english}</Chip>
            <Button variant="plain" onClick={() => set('catalogId', null)} data-testid="act-unlink-plant">
              Remove
            </Button>
          </div>
        ) : (
          <TextInput value={plantQ} enterKeyHint="search" autoComplete="off" placeholder="Search tulsi, money plant..." onChange={(e) => setPlantQ(e.target.value)} data-testid="input-listing-plant" />
        )}
      </Field>
      {!linked && hits.length ? (
        <ul className="sel-picks" aria-label="Plants">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                className="sel-pick"
                onClick={() => {
                  set('catalogId', h.id);
                  setPlantQ('');
                }}
                data-testid={`pick-plant-${h.id}`}
              >
                <span className="sel-pick__name">{h.plant.english}</span>
                <span className="sel-pick__meta">{h.plant.botanical}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="ui-field">
        <span className="ui-field__label">Photo (optional)</span>
        {file || shownThumb ? (
          <div className="sel-linked">
            {shownThumb ? <PlantThumb thumb={shownThumb} size={56} alt="" /> : <Chip tone="sun">New photo picked</Chip>}
            <Button variant="plain" disabled={busy} onClick={() => void dropPhoto()} data-testid="act-remove-listing-photo">
              Remove photo
            </Button>
          </div>
        ) : null}
        <PhotoPicker
          chooseSquare
          onPick={(f, sq) => {
            setFile(f);
            setSquare(sq);
          }}
          disabled={busy}
          cameraLabel={shownThumb ? 'New photo' : 'Take a photo'}
          testId="listing-photo"
        />
      </div>

      <div className="ui-field">
        <span className="ui-field__label">How buyers get it</span>
        <Segmented label="How buyers get it" options={FULFIL} value={d.fulfil} onChange={(v) => set('fulfil', v)} />
      </div>
      <Field label="Note (optional)" hint="Size, pot, how long it lasts, when you are open." error={errors.note}>
        <TextArea value={d.note} maxLength={MAX.note} rows={3} enterKeyHint="enter" onChange={(e) => set('note', e.target.value)} data-testid="input-listing-note" />
      </Field>
      <Field label="Reward for referrals (optional)" hint="Your own offer, which you honour yourself. The app pays nothing." error={errors.rewardText}>
        <TextInput value={d.rewardText} maxLength={MAX.reward} enterKeyHint="done" placeholder="Rs 20 off your next order for whoever sends a buyer" onChange={(e) => set('rewardText', e.target.value)} data-testid="input-listing-reward" />
      </Field>
      {fail ? (
        <p className="sel-error" role="alert">
          {fail}
        </p>
      ) : null}
      <Button type="submit" variant="main" block busy={busy} data-testid="act-save-listing">
        {listing ? 'Save changes' : 'Add listing'}
      </Button>
    </Form>
  );
}
