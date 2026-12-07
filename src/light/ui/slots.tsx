// The two slots this slice registers: `fit.badge` and `space.picker`.
import { useState } from 'react';
import { getPlant, isStub, seasonFor } from '../../catalog/core';
import { paths } from '../../data/core/paths';
import { useCol, useDoc, useServices } from '../../data/core/services';
import type { LightObs, PlantEntry, Space } from '../../domain/types';
import { Button, Chip, Field, Form, Select, TextInput, useToast } from '../../ui';
import { fit, spaceLight } from '../engine';
import { saveNewSpace } from './actions';
import { KINDS } from './text';

/** For an entry with a space and a catalogue plant: nothing when the light suits, a quiet note for a stretch, a chip when poor. */
export function FitBadge({ entryId }: { entryId: string }) {
  const { uid, profile, clock } = useServices();
  const { doc: entry } = useDoc<PlantEntry>(uid ? `${paths.plants(uid)}/${entryId}` : null);
  const spaceId = entry?.spaceId ?? null;
  const { doc: space } = useDoc<Space>(uid && spaceId ? `${paths.spaces(uid)}/${spaceId}` : null);
  const { rows: obs } = useCol<LightObs>(uid && spaceId ? paths.observations(uid) : null, spaceId ? { where: [['spaceId', '==', spaceId]] } : undefined);
  const city = profile?.city ?? null;
  if (!entry || !entry.catalogId || !space || !city) return null;
  const plant = getPlant(entry.catalogId);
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

const NEW = '__new__';

/** A select of the person's spaces with "No space yet" and "New space". */
export function SpacePicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const services = useServices();
  const toast = useToast();
  const { uid } = services;
  const { rows } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const spaces = [...rows].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Space['kind']>('balcony');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim()) {
      setError('Give it a name, such as Living balcony.');
      return;
    }
    setBusy(true);
    try {
      const s = await saveNewSpace(services, { name, kind, facing: null, openness: 'open' });
      setAdding(false);
      setName('');
      setError(undefined);
      onChange(s.id);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="light-picker" data-testid="space-picker">
      <Field label="Space">
        <Select
          value={adding ? NEW : value ?? ''}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (v === NEW) {
              setAdding(true);
              return;
            }
            setAdding(false);
            onChange(v || null);
          }}
          options={[{ value: '', label: 'No space yet' }, ...spaces.map((s) => ({ value: s.id, label: s.name })), { value: NEW, label: 'New space' }]}
          data-testid="input-space"
        />
      </Field>
      {adding ? (
        <Form onSubmit={() => void create()} className="light-picker__new">
          <Field label="Name of the new space" error={error}>
            <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} autoComplete="off" enterKeyHint="done" data-testid="input-new-space-name" />
          </Field>
          <Field label="Kind">
            <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as Space['kind'])} options={KINDS} data-testid="input-new-space-kind" />
          </Field>
          <Button type="submit" variant="main" block busy={busy} data-testid="act-create-space">
            Add space
          </Button>
        </Form>
      ) : null}
    </div>
  );
}
