// "Request this plant": a name, an optional note and photo, then the choice to add it for now as a custom plant,
// with its type and the space it lives in (s58).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { track } from '../../analytics/core';
import { paths } from '../../data/core/paths';
import { useServices } from '../../data/core/services';
import { newId } from '../../domain/ids';
import { rememberSpace } from '../../domain/spaces';
import type { PhotoSquare, PlantEntry, PlantRequest } from '../../domain/types';
import { addEntry } from '../../garden/actions';
import { Button, Field, Form, PhotoPicker, Select, Sheet, TextArea, TextInput, photoErrorText, useToast } from '../../ui';
import { SpaceChoice, useSpaceChoice } from './PlantPage';
import { CUSTOM_TYPES, demoPath, msSincePlants } from './shared';

type Step = 'form' | 'sent' | 'added';

export function RequestSheet({ open, onClose, initialName }: { open: boolean; onClose: () => void; initialName: string }) {
  const services = useServices();
  const toast = useToast();
  const [step, setStep] = useState<Step>('form');
  const [name, setName] = useState(initialName);
  const [note, setNote] = useState('');
  const [file, setFile] = useState<Blob | null>(null);
  const [square, setSquare] = useState<PhotoSquare | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState(CUSTOM_TYPES[0]!.value);
  const [added, setAdded] = useState<PlantEntry | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('form');
    setName(initialName.trim().slice(0, 60).trim());
    setNote('');
    setFile(null);
    setError(null);
    setAdded(null);
  }, [open, initialName]);

  const send = async () => {
    if (busy) return;
    const n = name.trim().slice(0, 60);
    if (!n) {
      setError('Tell us the plant’s name, in any spelling.');
      return;
    }
    if (!services.uid) {
      setError('Sign in to send a request.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let photoId: string | undefined;
      if (file) photoId = (square ? await services.photos.save(file, 'request', 'private', square) : await services.photos.save(file, 'request', 'private')).photoId;
      const now = services.clock.now();
      const t = note.trim().slice(0, 500);
      const req: PlantRequest = { id: newId(), by: services.uid, name: n, status: 'new', createdAt: now, updatedAt: now };
      if (t) req.note = t;
      if (photoId) req.photoId = photoId;
      await services.store.put(paths.plantRequests, req);
      track('request_plant', { with_image: Boolean(photoId) });
      setStep('sent');
    } catch (e) {
      setError(file ? photoErrorText(e) : 'That did not send. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const addNow = async (spaceId: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      const entry = await addEntry(services, { catalogId: null, customName: name.trim(), customGroup: type, status: 'have', spaceId });
      rememberSpace(spaceId);
      track('plant_added', { source: 'request', status: 'have', ms_since_plants: msSincePlants(services.clock.now()) });
      setAdded(entry);
      setStep('added');
      toast.show('Added to your garden with general care.');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not add it. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Request this plant" testId="request-sheet">
      {step === 'form' ? (
        <Form onSubmit={send} aria-label="Request a plant">
          <Field label="Plant name" error={error ?? undefined}>
            <TextInput value={name} maxLength={60} onChange={(e) => setName(e.currentTarget.value)} enterKeyHint="send" data-testid="input-request-name" autoComplete="off" />
          </Field>
          <Field label="Anything that helps (optional)" hint="Where you saw it, what the nursery called it, its colour.">
            <TextArea value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.currentTarget.value)} data-testid="input-request-note" />
          </Field>
          <div className="cat-req-photo">
            <p className="cat-req-photo__hint">A photo helps (optional). The admin sees this photo to add the plant.</p>
            {file ? (
              <div className="cat-req-photo__chosen" data-testid="request-photo-chosen">
                Photo ready
                <Button variant="plain" onClick={() => setFile(null)} data-testid="act-remove-photo">
                  Remove
                </Button>
              </div>
            ) : (
              <PhotoPicker
                chooseSquare
                onPick={(f, sq) => {
                  setFile(f);
                  setSquare(sq);
                }}
                disabled={busy}
                testId="request-photo"
                cameraLabel="Take a photo"
                libraryLabel="Choose a photo"
              />
            )}
          </div>
          <Button type="submit" variant="main" block busy={busy} data-testid="act-send-request">
            Send request
          </Button>
        </Form>
      ) : step === 'sent' ? (
        <SentStep demo={services.demo} type={type} onType={setType} busy={busy} onAdd={(spaceId) => void addNow(spaceId)} onClose={onClose} />
      ) : (
        <div className="cat-req-sent" data-testid="request-added">
          <p className="cat-req-sent__lead">{name.trim()} is in your garden.</p>
          {added ? (
            <Link className="ui-btn ui-btn--main ui-btn--block" to={demoPath(`/garden/plant/${added.id}`, services.demo)} data-testid="act-open-custom">
              Open it
            </Link>
          ) : null}
          <Button block onClick={onClose}>
            Done
          </Button>
        </div>
      )}
    </Sheet>
  );
}

/** After the request is sent: add it for now, with its type and its space. */
function SentStep({ demo, type, onType, busy, onAdd, onClose }: { demo: boolean; type: string; onType: (t: string) => void; busy: boolean; onAdd: (spaceId: string | null) => void; onClose: () => void }) {
  // Here, not in the sheet, so the spaces are read only once the request is sent.
  const choice = useSpaceChoice();
  return (
    <div className="cat-req-sent" data-testid="request-sent">
      <p className="cat-req-sent__lead">
        Sent. You will see its status under <Link to={demoPath('/requests', demo)}>My requests</Link>.
      </p>
      <p className="cat-req-sent__body">Already have it at home? Add it for now with general care for its type, and it will not wait on us.</p>
      <Field label="What kind of plant is it?">
        <Select value={type} options={CUSTOM_TYPES} onChange={(e) => onType(e.currentTarget.value)} data-testid="input-custom-type" />
      </Field>
      <SpaceChoice value={choice.value} onChange={choice.set} spaces={choice.spaces} label="Where does it live?" />
      <Button variant="main" block busy={busy} onClick={() => onAdd(choice.value)} data-testid="act-add-custom">
        Add it for now
      </Button>
      <Button block onClick={onClose} data-testid="act-close-request">
        Done
      </Button>
    </div>
  );
}
