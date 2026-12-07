// Light photos: the sheet that adds one, and the strip of this season's photos by time of day.
import { useEffect, useState } from 'react';
import { track } from '../../analytics/core';
import { seasonFor } from '../../catalog/core';
import { paths } from '../../data/core/paths';
import { useServices } from '../../data/core/services';
import { newId } from '../../domain/ids';
import type { City, LightObs, Ms } from '../../domain/types';
import { Button, Card, Chip, Field, Form, PhotoPicker, Sheet, TextInput, photoErrorText, useToast } from '../../ui';
import { blockOf, istHour, type BlockName } from '../engine';
import { MARK_WORDS, MARKS, SEASON_NAME, clockText, fromLocalInput, listText, toLocalInput } from './text';

const BLOCKS: BlockName[] = ['morning', 'midday', 'afternoon'];

/** Saves one light photo: the photo, then the observation, then the event. */
export async function addLightPhoto(
  services: Pick<ReturnType<typeof useServices>, 'store' | 'photos' | 'uid'>,
  input: { spaceId: string; file: Blob; at: Ms; mark: LightObs['mark'] },
): Promise<LightObs> {
  if (!services.uid) throw new Error('Sign in to add light photos');
  const { photoId, thumb } = await services.photos.save(input.file, 'space', 'private');
  const obs: LightObs = { id: newId(), spaceId: input.spaceId, at: input.at, mark: input.mark, photoId, thumb };
  await services.store.put(paths.observations(services.uid), obs);
  track('light_photo_added', { mark: input.mark });
  return obs;
}

export function LightPhotoSheet({ open, onClose, spaceId }: { open: boolean; onClose: () => void; spaceId: string }) {
  const services = useServices();
  const toast = useToast();
  const [file, setFile] = useState<Blob | null>(null);
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (open) {
      setFile(null);
      setWhen(toLocalInput(services.clock.now()));
      setError(undefined);
    }
  }, [open, services.clock]);

  const save = async (mark: LightObs['mark']) => {
    if (!file) {
      setError('Take or choose a photo first.');
      return;
    }
    const at = fromLocalInput(when) ?? services.clock.now();
    if (at > services.clock.now() + 60_000) {
      setError('That time is still to come. Pick a time that has passed.');
      return;
    }
    setBusy(true);
    try {
      await addLightPhoto(services, { spaceId, file, at, mark });
      toast.show('Light photo saved. The figures use it from now on.');
      onClose();
    } catch (e) {
      setError(photoErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Add a light photo" testId="sheet-light-photo">
      <div className="light-sheet">
        {file ? (
          <p className="light-sheet__got" data-testid="light-photo-ready">
            Photo ready. <Chip tone="leaf">1 photo</Chip>
          </p>
        ) : (
          <PhotoPicker onPick={(f) => { setFile(f); setError(undefined); }} disabled={busy} testId="lightphoto" />
        )}
        <Form onSubmit={() => undefined}>
          <Field label="When was it taken?" hint="Now, unless you took it earlier.">
            <TextInput type="datetime-local" value={when} onChange={(e) => setWhen(e.currentTarget.value)} enterKeyHint="done" data-testid="input-light-time" />
          </Field>
        </Form>
        <p className="light-sheet__ask">Is the sun falling on the plants right now?</p>
        <div className="light-sheet__marks">
          {MARKS.map((m) => (
            <Button key={m.value} busy={busy} disabled={!file} onClick={() => void save(m.value)} data-testid={`mark-${m.value}`}>
              {m.label}
            </Button>
          ))}
        </div>
        {error ? (
          <p className="light-sheet__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

export function LightStrip({ obs, city, now }: { obs: LightObs[]; city: City; now: Ms }) {
  const season = seasonFor(city.zone, now);
  const rows = obs.filter((o) => seasonFor(city.zone, o.at) === season).sort((a, b) => istHour(a.at) - istHour(b.at));
  const missing = BLOCKS.filter((b) => !rows.some((o) => blockOf(istHour(o.at)) === b));
  return (
    <Card className="light-strip" data-testid="light-strip">
      <h2 className="light-card__title">Light photos this {SEASON_NAME[season].toLowerCase()}</h2>
      {rows.length ? (
        <ul className="light-strip__list">
          {rows.map((o) => (
            <li key={o.id} className="light-strip__item" data-testid="light-obs">
              {o.thumb ? <img src={o.thumb} alt="" width={72} height={72} className="light-strip__img" /> : <span className="light-strip__img" />}
              <span className="light-strip__time">{clockText(istHour(o.at))}</span>
              <span className="light-strip__mark">{MARK_WORDS[o.mark]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="light-strip__none">No light photos yet this season. One in the morning, one at midday and one in the afternoon teach the app what this spot really gets.</p>
      )}
      <p className="light-strip__missing" data-testid="light-missing">
        {missing.length ? `Still missing: ${listText(missing)}.` : 'Morning, midday and afternoon are all covered this season.'}
      </p>
    </Card>
  );
}
