// The `plant.log` slot (R-15) and the `plant.expect` slot (R-5).
import { useState } from 'react';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import type { Query } from '../data/core/store';
import type { CareEvent, PlantEntry } from '../domain/types';
import { Button, Card, ConfirmDialog, Field, Form, TextInput, formatDay, useToast } from '../ui';
import { addNote, deleteEvent, type CareEventAdj } from './actions';
import { carePlantFor, expectation } from './engine';
import './care.css';

const DEFAULT_ZONE = 'north-plains' as const;

const LABEL: Record<CareEvent['kind'], string> = {
  water: 'Watered',
  'skip-wet': 'Soil still wet, skipped',
  fertilise: 'Fed',
  prune: 'Pruned',
  repot: 'Repotted',
  note: 'Note',
};

export function PlantLog({ entryId }: { entryId: string }) {
  const services = useServices();
  const toast = useToast();
  const { uid, profile } = services;
  const q: Query = { where: [['plantId', '==', entryId]], orderBy: ['at', 'desc'], limit: 60 };
  const { rows, loading } = useCol<CareEvent>(uid ? paths.events(uid) : null, q);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<CareEvent | null>(null);
  // Newest first, whatever order the store hands back.
  const events = [...rows].sort((a, b) => b.at - a.at);

  const save = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      await addNote(services, entryId, text);
      setText('');
    } catch {
      toast.show('The note did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const e = toDelete;
    setToDelete(null);
    if (!e) return;
    try {
      // A skip or a late watering also takes back what it did to this season's gap.
      await deleteEvent(services, e, profile?.city?.zone ?? DEFAULT_ZONE);
      toast.show('Removed from the log.');
    } catch {
      toast.show('That did not delete. Try again.', { tone: 'error' });
    }
  };

  return (
    <Card data-testid="plant-log">
      <h2 className="care-h">Log</h2>
      {loading ? null : events.length ? (
        <ul className="care-log">
          {events.map((e, i) => (
            <li key={e.id} className="care-log__item" data-testid="log-item">
              <span className="care-log__what">
                {LABEL[e.kind]}
                {e.note ? <span className="care-log__note">: {e.note}</span> : null}
              </span>
              <span className="care-log__when">{formatDay(e.at)}</span>
              {/* only the newest row: enough to take back a wrong tap without rewriting history */}
              {i === 0 ? (
                <button type="button" className="care-log__del" onClick={() => setToDelete(e)} data-testid="act-delete-log" aria-label={`Delete ${LABEL[e.kind].toLowerCase()}, ${formatDay(e.at)}`}>
                  Delete
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="care-why">Nothing logged yet. Watering, feeding and notes show up here.</p>
      )}
      <Form onSubmit={() => void save()}>
        <Field label="Add a note">
          <TextInput value={text} onChange={(e) => setText(e.currentTarget.value)} maxLength={500} enterKeyHint="done" data-testid="input-note" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} disabled={!text.trim()} data-testid="act-add-note">
          Save note
        </Button>
      </Form>
      <ConfirmDialog
        open={!!toDelete}
        title="Delete this log entry?"
        body={
          toDelete
            ? `${LABEL[toDelete.kind]}, ${formatDay(toDelete.at)}. Today works out the next task from what is left${
                (toDelete as CareEventAdj).adj ? ', and the watering gap goes back to what it was.' : '.'
              }`
            : undefined
        }
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
        onCancel={() => setToDelete(null)}
      />
    </Card>
  );
}

export function PlantExpect({ entryId }: { entryId: string }) {
  const { uid, profile, clock } = useServices();
  const { doc: entry } = useDoc<PlantEntry>(uid ? `${paths.plants(uid)}/${entryId}` : null);
  if (!entry) return null;
  const x = expectation(entry, carePlantFor(entry), clock.now(), profile?.city?.zone ?? DEFAULT_ZONE);
  if (!x) return null;
  return (
    <Card className="care-expect" data-testid="plant-expect">
      <h2 className="care-h">{x.headline}</h2>
      <p>{x.detail}</p>
    </Card>
  );
}
