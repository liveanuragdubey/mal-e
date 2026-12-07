// A plant's page at `/garden/plant/:id` (R-5, R-6): names, photo, space, then expectation, guide, log
// and photo help through slots. Edit, Move to another space, I bought it and Didn't make it.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { hasSlot, Slot } from '../app/slots';
import { carePlantFor, isGeneral } from '../care/engine';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import type { PlantEntry, Space } from '../domain/types';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  Field,
  Form,
  PhotoPicker,
  PlantThumb,
  Screen,
  Select,
  Sheet,
  TextInput,
  TopBar,
  photoErrorText,
  useToast,
} from '../ui';
import { archiveEntry, GONE_REASONS, moveToHave, updateEntry } from './actions';
import { BOUGHT_TOAST, demoPath, GONE_KIND, namesOf } from './shared';
import { checkEdit, editFormOf, type EditErrors, type EditForm } from './text';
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
  const [form, setForm] = useState<EditForm>(() => editFormOf(entry));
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
    setBusy(true);
    try {
      await updateEntry(services, entry.id, r.fields);
      toast.show('Saved.');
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
          <TextInput type="date" value={form.acquiredOn} onChange={set('acquiredOn')} data-testid="input-acquired" />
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
      toast.show('Saved. Its page and log stay here.');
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
  const { id = '' } = useParams();
  const { uid, demo, photos } = services;
  const { doc: entry, loading } = useDoc<PlantEntry>(uid && id ? `${paths.plants(uid)}/${id}` : null);
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const [sheet, setSheet] = useState<'edit' | 'move' | 'gone' | 'photo' | null>(null);
  const [busy, setBusy] = useState(false);

  const back = () => navigate(demoPath('/garden', demo));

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
      toast.show(ok);
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const setSpace = (spaceId: string | null) => {
    setSheet(null);
    if (spaceId === entry.spaceId) return;
    void run(() => updateEntry(services, entry.id, { spaceId }), spaceId ? 'Moved.' : 'Taken out of its space.');
  };

  const setPhoto = async (file: Blob) => {
    setSheet(null);
    if (busy) return;
    setBusy(true);
    try {
      const old = entry.photoId;
      const saved = await photos.save(file, 'plant', 'private');
      await updateEntry(services, entry.id, { photoId: saved.photoId, thumb: saved.thumb });
      if (old && old !== saved.photoId) await photos.remove(old).catch(() => undefined);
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
            <PlantThumb thumb={entry.thumb} seed={entry.id} size={88} alt={name} />
            <div className="garden-head__who">
              <h2 className="garden-head__name">{name}</h2>
              {english ? <p className="garden-head__hi">{english}</p> : null}
              {hindi ? (
                <p className="garden-head__hi" lang="hi">
                  {hindi}
                </p>
              ) : null}
              {botanical ? <p className="garden-head__bot">{botanical}</p> : null}
              <p className="garden-head__space" data-testid="plant-space">
                {space ? <Link to={demoPath(`/space/${space.id}`, demo)}>{space.name}</Link> : 'No space yet'}
              </p>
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
          {isGeneral(care) ? (
            <p className="garden-note" data-testid="plant-general">
              This plant is not in our list yet, so general care for a {care.english.toLowerCase()} applies.
            </p>
          ) : null}
          <Slot name="fit.badge" entryId={entry.id} />
          <Button onClick={() => setSheet('photo')} disabled={busy} data-testid="act-set-photo">
            {entry.thumb ? 'Change photo' : 'Add a photo'}
          </Button>
        </Card>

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
            {entry.status !== 'gone' ? (
              <Button onClick={() => setSheet('gone')} data-testid="act-gone-plant">
                Didn't make it
              </Button>
            ) : null}
          </div>
        </Card>
      </div>

      {sheet === 'edit' ? <EditSheet entry={entry} open onClose={() => setSheet(null)} /> : null}
      {sheet === 'gone' ? <GoneSheet entry={entry} open onClose={() => setSheet(null)} /> : null}
      <Sheet open={sheet === 'move'} onClose={() => setSheet(null)} title="Move to another space" testId="sheet-move">
        <SpaceChooser value={entry.spaceId} spaces={spaces} onChange={setSpace} />
      </Sheet>
      <Sheet open={sheet === 'photo'} onClose={() => setSheet(null)} title="Plant photo" testId="sheet-photo">
        <PhotoPicker onPick={(f) => void setPhoto(f)} disabled={busy} testId="plant-photo" />
      </Sheet>
    </Screen>
  );
}
