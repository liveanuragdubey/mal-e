// The two slots this slice registers: `fit.badge` and `space.picker`.
import { useMemo, useState } from 'react';
import { getPlant, guidePlant, isStub, seasonFor } from '../../catalog/core';
import { paths } from '../../data/core/paths';
import { useCol, useDoc, useServices } from '../../data/core/services';
import { defaultOpenness } from '../../domain/spaces';
import type { LightObs, PlantEntry, Space } from '../../domain/types';
import { Button, Chip, Field, Form, Select, TextInput, useToast } from '../../ui';
import { fit, spaceLight } from '../engine';
import { saveNewSpace } from './actions';
import { KINDS } from './text';
import './picker.css';

/** For an entry with a space and a catalogue plant (or its own AI-written guide): nothing when the light suits, a quiet note for a stretch, a chip when poor. */
export function FitBadge({ entryId }: { entryId: string }) {
  const { uid, profile, clock } = useServices();
  const { doc: entry } = useDoc<PlantEntry>(uid ? `${paths.plants(uid)}/${entryId}` : null);
  const spaceId = entry?.spaceId ?? null;
  const { doc: space } = useDoc<Space>(uid && spaceId ? `${paths.spaces(uid)}/${spaceId}` : null);
  const { rows: obs } = useCol<LightObs>(uid && spaceId ? paths.observations(uid) : null, spaceId ? { where: [['spaceId', '==', spaceId]] } : undefined);
  const city = profile?.city ?? null;
  if (!entry || !space || !city) return null;
  const plant = entry.catalogId ? getPlant(entry.catalogId) : guidePlant(entry);
  if (!plant || isStub(plant)) return null;
  const now = clock.now();
  const light = spaceLight(space, obs, city, seasonFor(city.zone, now), now);
  if (!light) return null;
  const f = fit(plant, light);
  if (f.level === 'good') return null;
  if (f.level === 'stretch') {
    return (
      <p className="light-fit light-fit--stretch" data-testid="fit-badge" data-level="stretch">
        Light is a stretch here: {f.text}.
      </p>
    );
  }
  return (
    <span className="light-fit" data-testid="fit-badge" data-level="poor">
      <Chip tone="pink">Wrong light: {f.text}</Chip>
    </span>
  );
}

export type SpacePickerProps = { value: string | null; onChange: (id: string | null) => void; noneLabel?: string };

export const NEW_SPACE_NAME_ERROR = 'Give it a name, such as Living balcony.';

/**
 * The space picker (s58): a pill per space, oldest first, then the pill for no space, then "+ New space",
 * which opens a small form under the pills. Saving that form makes the space (a balcony starts covered,
 * see `defaultOpenness`) and selects it, so an add never has to leave its sheet to make a space.
 */
export function SpacePicker({ value, onChange, noneLabel }: SpacePickerProps) {
  const services = useServices();
  const toast = useToast();
  const { uid } = services;
  const { rows } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const spaces = useMemo(() => [...rows].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name)), [rows]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Space['kind']>('balcony');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const pick = (id: string | null) => {
    setAdding(false);
    setError(undefined);
    onChange(id);
  };

  const create = async () => {
    if (busy) return;
    if (!name.trim()) {
      setError(NEW_SPACE_NAME_ERROR);
      return;
    }
    setBusy(true);
    try {
      const s = await saveNewSpace(services, { name, kind, facing: null, openness: defaultOpenness(kind) });
      setAdding(false);
      setName('');
      setKind('balcony');
      setError(undefined);
      onChange(s.id);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const pill = (on: boolean) => `space-pick__pill${on ? ' space-pick__pill--on' : ''}`;

  return (
    <div className="space-pick" data-testid="space-picker">
      <div className="space-pick__pills" role="radiogroup" aria-label="Space">
        {spaces.map((s) => {
          const on = !adding && value === s.id;
          return (
            <button key={s.id} type="button" role="radio" aria-checked={on} className={pill(on)} onClick={() => pick(s.id)} data-testid={`space-opt-${s.id}`}>
              <span className="space-pick__text">{s.name}</span>
            </button>
          );
        })}
        <button type="button" role="radio" aria-checked={!adding && value === null} className={pill(!adding && value === null)} onClick={() => pick(null)} data-testid="space-opt-none">
          <span className="space-pick__text">{noneLabel ?? 'No space yet'}</span>
        </button>
        <button
          type="button"
          className={`space-pick__pill space-pick__pill--new${adding ? ' space-pick__pill--open' : ''}`}
          aria-expanded={adding}
          onClick={() => {
            setAdding((a) => !a);
            setError(undefined);
          }}
          data-testid="space-opt-new"
        >
          <span className="space-pick__text">+ New space</span>
        </button>
      </div>
      {adding ? (
        <Form onSubmit={() => void create()} className="space-pick__new" aria-label="New space">
          <Field label="Name of the new space" error={error}>
            <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} autoComplete="off" enterKeyHint="next" data-testid="input-new-space-name" />
          </Field>
          <Field label="Kind">
            <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as Space['kind'])} options={KINDS} data-testid="input-new-space-kind" />
          </Field>
          <Button type="submit" block busy={busy} data-testid="act-create-space">
            Add space
          </Button>
        </Form>
      ) : null}
    </div>
  );
}
