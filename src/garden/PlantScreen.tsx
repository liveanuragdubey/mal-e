// A plant's page at `/garden/plant/:id` (R-5, R-6): names, photo, space, then expectation, guide, log
// and photo help through slots. Edit, Move to another space, I bought it, Didn't make it and Remove.
// The space line in the head card has its own Change (s57), which opens the same move sheet.
// The back arrow returns to the screen it was opened from (the list keeps its view in the address).
// A custom plant whose request shipped offers "Use it" to take the catalogue guide (Flow D step 3).
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { hasSlot, Slot } from '../app/slots';
import { carePlantFor, isGeneral } from '../care/engine';
import { paths } from '../data/core/paths';
import { replacePhoto } from '../data/core/photos';
import { useCol, useDoc, useServices } from '../data/core/services';
import { APP_NAME } from '../config/app';
import type { PhotoSquare, PlantEntry, PlantRequest, Space } from '../domain/types';
import {
  Button,
  Card,
  Chip,
  ConfirmDialog,
  EmptyState,
  Field,
  Form,
  PhotoPicker,
  PhotoViewer,
  PlantThumb,
  Screen,
  Select,
  Sheet,
  TextInput,
  TopBar,
  SQUARE_CHANGED,
  photoErrorText,
  usePhotoUrl,
  useToast,
} from '../ui';
import { savedText } from '../ui/format';
import { adoptCatalogPlant, archiveEntry, GONE_REASONS, guideFor, moveToHave, removeEntry, removeEntryPhoto, updateEntry } from './actions';
import { BOUGHT_TOAST, demoPath, GONE_KIND, namesOf } from './shared';
import { checkEdit, editFormOf, type EditErrors, type EditFields, type EditForm } from './text';
import './garden.css';

const SAVE_FAILED = 'That did not save. Try again.';

/** The space.picker slot, or a plain select of the person's spaces while that slot is empty. */
function SpaceChooser({ value, spaces, onChange }: { value: string | null; spaces: Space[]; onChange: (id: string | null) => void }) {
  if (hasSlot('space.picker')) return <Slot name="space.picker" value={value} onChange={onChange} />;
  return (
    <Field label="Space" hint={spaces.length ? undefined : 'Add a space from My garden with New space.'}>
      <Select
        value={value ?? ''}
        onChange={(e) => onChange(e.currentTarget.value || null)}
        options={[{ value: '', label: 'No space yet' }, ...spaces.map((s) => ({ value: s.id, label: s.name }))]}
        data-testid="input-space"
      />
    </Field>
  );
}

function EditSheet({ entry, open, onClose }: { entry: PlantEntry; open: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  // The form as it opened: a save sends only the entries the person changed since then, so a value
  // another phone wrote while the sheet was open (the entry below is live) is never cleared.
  const [opened] = useState<EditForm>(() => editFormOf(entry));
  const [form, setForm] = useState<EditForm>(opened);
  const [errors, setErrors] = useState<EditErrors>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof EditForm) => (e: { currentTarget: { value: string } }) => {
    const v = e.currentTarget.value;
    setForm((f) => ({ ...f, [k]: v }));
  };

  const save = async () => {
    if (busy) return;
    const r = checkEdit(form, services.clock.now());
    setErrors(r.errors);
    if (!r.ok) return;
    // Only what the person changed in this form goes out, so a field set on another phone stays.
    const change: Partial<PlantEntry> = {};
    for (const k of Object.keys(r.fields) as (keyof EditFields)[]) if (form[k] !== opened[k]) Object.assign(change, { [k]: r.fields[k] });
    if (!Object.keys(change).length) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await updateEntry(services, entry.id, change);
      toast.show(savedText(services.store));
      onClose();
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Edit plant" testId="sheet-edit-plant">
      <Form onSubmit={() => void save()}>
        <Field label="Nickname" hint="Optional. Some people name their plants; the plants do not mind." error={errors.nickname}>
          <TextInput value={form.nickname} onChange={set('nickname')} maxLength={40} autoComplete="off" enterKeyHint="next" data-testid="input-nickname" />
        </Field>
        <Field label="Date bought" error={errors.acquiredOn}>
          <TextInput type="date" value={form.acquiredOn} onChange={set('acquiredOn')} enterKeyHint="next" data-testid="input-acquired" />
        </Field>
        <Field label="Age when bought, in months" hint="A guess is fine. Leave it empty if you have no idea." error={errors.ageMonthsAtAdd}>
          <TextInput inputMode="numeric" value={form.ageMonthsAtAdd} onChange={set('ageMonthsAtAdd')} enterKeyHint="next" data-testid="input-age" />
        </Field>
        <Field label="Height in cm" error={errors.heightCm}>
          <TextInput inputMode="decimal" value={form.heightCm} onChange={set('heightCm')} enterKeyHint="next" data-testid="input-height" />
        </Field>
        <Field label="Pot size in cm" hint="Across the top of the pot. Small pots dry out faster." error={errors.potCm}>
          <TextInput inputMode="decimal" value={form.potCm} onChange={set('potCm')} enterKeyHint="done" data-testid="input-pot" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-save-plant">
          Save
        </Button>
      </Form>
    </Sheet>
  );
}

function GoneSheet({ entry, open, onClose }: { entry: PlantEntry; open: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy || !reason) return;
    setBusy(true);
    try {
      await archiveEntry(services, entry.id, reason);
      toast.show(savedText(services.store, 'Saved. Its page and log stay here.'));
      onClose();
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Didn't make it" testId="sheet-gone">
      <p className="garden-kind">{GONE_KIND}</p>
      <p className="garden-kind">
        <b>What do you think happened?</b>
      </p>
      <div className="garden-reasons" role="group" aria-label="Reason">
        {GONE_REASONS.map((r) => (
          <Chip key={r} selected={reason === r} onClick={() => setReason(r)}>
            {r}
          </Chip>
        ))}
      </div>
      <Button variant="main" block busy={busy} disabled={!reason} onClick={() => void save()} data-testid="act-archive-plant">
        Save
      </Button>
    </Sheet>
  );
}

export function PlantScreen() {
  const services = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { id = '' } = useParams();
  const { uid, demo, photos } = services;
  const { doc: entry, loading } = useDoc<PlantEntry>(uid && id ? `${paths.plants(uid)}/${id}` : null);
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);
  // Only a custom plant asks for the person's own requests (the rules allow `by == uid`).
  const custom = !!entry && !entry.catalogId;
  const { rows: requests } = useCol<PlantRequest>(uid && custom ? paths.plantRequests : null, { where: [['by', '==', uid]] });
  const [sheet, setSheet] = useState<'edit' | 'move' | 'gone' | 'photo' | null>(null);
  const [confirm, setConfirm] = useState<'remove' | 'remove-photo' | null>(null);
  const [busy, setBusy] = useState(false);
  // s62: the photo full screen and whole; the full picture loads once the viewer opens.
  const [viewing, setViewing] = useState(false);
  const fullPhoto = usePhotoUrl(photos, entry?.photoId, viewing);

  // Back to where the page was opened from: the list with its view, a space, the plan or Today.
  // A page opened straight from a link (no earlier screen in this app) goes to My garden.
  const back = () => {
    if (location.key !== 'default') navigate(-1);
    else navigate(demoPath('/garden', demo), { replace: true });
  };

  if (loading) {
    return (
      <Screen name="garden-plant">
        <TopBar title="Plant" back={back} />
      </Screen>
    );
  }
  if (!entry) {
    return (
      <Screen name="garden-plant">
        <TopBar title="Plant" back={back} />
        <div className="ui-body">
          <Card>
            <EmptyState
              title="This plant is not in your garden"
              body="It may have been removed, or the link is from another phone."
              action={
                <Link className="ui-btn ui-btn--main" to={demoPath('/garden', demo)} data-testid="act-open-garden">
                  Go to My garden
                </Link>
              }
            />
          </Card>
        </div>
      </Screen>
    );
  }

  const { name, hindi, botanical, english } = namesOf(entry);
  const care = carePlantFor(entry);
  const space = entry.spaceId ? spaces.find((s) => s.id === entry.spaceId) : undefined;

  const run = async (fn: () => Promise<void>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.show(savedText(services.store, ok));
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const shipped = guideFor(entry, requests);

  const remove = async () => {
    setConfirm(null);
    if (busy) return;
    setBusy(true);
    try {
      await removeEntry(services, entry.id);
      toast.show(`Removed ${name}.`);
      back();
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
      setBusy(false);
    }
  };

  const removePhoto = () => {
    setConfirm(null);
    setSheet(null);
    void run(() => removeEntryPhoto(services, entry), 'Photo removed.');
  };

  const setSpace = (spaceId: string | null) => {
    setSheet(null);
    if (spaceId === entry.spaceId) return;
    void run(() => updateEntry(services, entry.id, { spaceId }), spaceId ? 'Moved.' : 'Taken out of its space.');
  };

  // s62: a new small picture cut from the stored photo; only the entry's thumb changes.
  const changeSquare =
    entry.photoId && photos.rethumb
      ? async (square: PhotoSquare) => {
          const thumb = await photos.rethumb!(entry.photoId!, square);
          await updateEntry(services, entry.id, { thumb });
          toast.show(savedText(services.store, SQUARE_CHANGED));
        }
      : undefined;

  const setPhoto = async (file: Blob, square?: PhotoSquare) => {
    setSheet(null);
    if (busy) return;
    setBusy(true);
    try {
      // s36, s45: replace keeps the old photo until the new one is on the server, and the entry is
      // re-pointed before the old photo is removed. At 60 photos the entry lets go of the old photo
      // before its slot is freed, so it never names a slot another photo can take. Photos with no
      // connection are refused before anything changes.
      const repoint = (saved: { photoId: string; thumb: string } | null) =>
        updateEntry(services, entry.id, saved ? { photoId: saved.photoId, thumb: saved.thumb } : { photoId: undefined, thumb: undefined });
      await replacePhoto(photos, entry.photoId, { file, kind: 'plant', visibility: 'private', ...(square ? { square } : {}) }, repoint);
      toast.show('Photo saved.');
    } catch (e) {
      toast.show(photoErrorText(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen name="garden-plant">
      <TopBar title={name} back={back} />
      <div className="ui-body garden-body">
        <Card data-testid="plant-head">
          <div className="garden-head">
            {entry.photoId ? (
              <button type="button" className="garden-head__photo" onClick={() => setViewing(true)} aria-label={`Open the photo of ${name}`} data-testid="act-open-plant-photo">
                <PlantThumb thumb={entry.thumb} seed={entry.id} size={88} alt={name} />
              </button>
            ) : (
              <PlantThumb thumb={entry.thumb} seed={entry.id} size={88} alt={name} />
            )}
            <div className="garden-head__who">
              <h2 className="garden-head__name">{name}</h2>
              {english ? <p className="garden-head__hi">{english}</p> : null}
              {hindi ? (
                <p className="garden-head__hi" lang="hi">
                  {hindi}
                </p>
              ) : null}
              {botanical ? <p className="garden-head__bot">{botanical}</p> : null}
              {/* s57: the space is a row with its own Change, so moving a plant needs no scroll to the foot. */}
              <div className="garden-head__space" data-testid="plant-space">
                {space ? (
                  <Link to={demoPath(`/space/${space.id}`, demo)} data-testid="plant-space-link">
                    {space.name}
                  </Link>
                ) : (
                  <span className="garden-head__nospace">No space yet</span>
                )}
                {entry.status !== 'gone' ? (
                  <Button variant="plain" className="garden-head__change" onClick={() => setSheet('move')} data-testid="act-change-space">
                    {space ? 'Change' : 'Choose a space'}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
          {entry.status === 'planned' ? (
            <p className="garden-note">
              <Chip tone="sun">Planned</Chip>
            </p>
          ) : null}
          {entry.status === 'gone' ? (
            <p className="garden-note" data-testid="plant-gone">
              <Chip tone="pink">Didn't make it</Chip> {entry.goneReason ?? ''}
            </p>
          ) : null}
          {isGeneral(care) && !shipped ? (
            <p className="garden-note" data-testid="plant-general">
              This plant is not in our list yet, so general care for a {care.english.toLowerCase()} applies.
            </p>
          ) : null}
          <Slot name="fit.badge" entryId={entry.id} />
          <Button onClick={() => setSheet('photo')} disabled={busy} data-testid="act-set-photo">
            {entry.thumb ? 'Change photo' : 'Add a photo'}
          </Button>
        </Card>

        {shipped?.catalogId ? (
          <Card data-testid="plant-guide-ready">
            <p className="garden-kind">
              <b>{APP_NAME} has a guide for this plant</b>
            </p>
            <p className="garden-note">Its care then comes from the guide. The name, space, photo and log stay as they are.</p>
            <Button
              variant="main"
              block
              busy={busy}
              onClick={() => void run(() => adoptCatalogPlant(services, entry.id, shipped.catalogId!), 'Done. Its guide is on this page.')}
              data-testid="act-use-guide"
            >
              Use it
            </Button>
          </Card>
        ) : null}

        {entry.status === 'planned' ? (
          <Card>
            <p className="garden-note">Got it home? Its watering and feeding start on Today from the day you bring it.</p>
            <Button variant="main" block busy={busy} onClick={() => void run(() => moveToHave(services, entry.id), BOUGHT_TOAST)} data-testid="act-bought-plant">
              I bought it
            </Button>
          </Card>
        ) : null}

        <Slot name="plant.expect" entryId={entry.id} />
        {entry.catalogId ? <Slot name="guide" catalogId={entry.catalogId} entryId={entry.id} /> : null}
        <Slot name="plant.log" entryId={entry.id} />
        <Slot name="plant.health" entryId={entry.id} />

        <Card>
          <div className="garden-actions">
            <Button onClick={() => setSheet('edit')} data-testid="act-edit-plant">
              Edit
            </Button>
            <Button onClick={() => setSheet('move')} data-testid="act-move-plant">
              Move to another space
            </Button>
            {entry.status === 'have' ? (
              <Button onClick={() => setSheet('gone')} data-testid="act-gone-plant">
                Didn't make it
              </Button>
            ) : null}
            {entry.status !== 'gone' ? (
              <Button onClick={() => setConfirm('remove')} disabled={busy} data-testid="act-remove-plant">
                Remove
              </Button>
            ) : null}
          </div>
        </Card>
      </div>

      {sheet === 'edit' ? <EditSheet entry={entry} open onClose={() => setSheet(null)} /> : null}
      {sheet === 'gone' ? <GoneSheet entry={entry} open onClose={() => setSheet(null)} /> : null}
      <Sheet open={sheet === 'move'} onClose={() => setSheet(null)} title="Which space is it in?" testId="sheet-move">
        <SpaceChooser value={entry.spaceId} spaces={spaces} onChange={setSpace} />
      </Sheet>
      <Sheet open={sheet === 'photo'} onClose={() => setSheet(null)} title="Plant photo" testId="sheet-photo">
        <PhotoPicker chooseSquare onPick={(f, sq) => void setPhoto(f, sq)} disabled={busy} testId="plant-photo" />
        {entry.photoId ? (
          <Button block onClick={() => setConfirm('remove-photo')} disabled={busy} data-testid="act-remove-plant-photo">
            Remove this photo
          </Button>
        ) : null}
      </Sheet>
      <PhotoViewer open={viewing && !!entry.photoId} src={fullPhoto} alt={name} onClose={() => setViewing(false)} onChangeSquare={changeSquare} />
      <ConfirmDialog
        open={confirm === 'remove'}
        title={`Remove ${name}?`}
        body={entry.status === 'have' ? "Its care log and photo go too. Use Didn't make it if the plant died." : 'Its notes and photo go too.'}
        confirmLabel="Remove"
        danger
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'remove-photo'}
        title="Remove this photo?"
        body="The plant stays. You can add a new photo any time."
        confirmLabel="Remove"
        danger
        onConfirm={removePhoto}
        onCancel={() => setConfirm(null)}
      />
    </Screen>
  );
}
