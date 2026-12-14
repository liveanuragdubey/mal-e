// The `plant.log` slot (R-15, R-57) and the `plant.expect` slot (R-5).
import { useId, useState } from 'react';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import type { Query } from '../data/core/store';
import { addDays, dayString } from '../domain/dates';
import type { CareEvent, Ms, PlantEntry, TaskKind, Zone } from '../domain/types';
import { Button, Card, ConfirmDialog, Field, Form, Sheet, TextInput, dayDiff, formatDay, savedText, useToast } from '../ui';
import { LOG_BACK_DAYS, LogWhenRefused, NOTE_MAX, addNote, deleteEvent, logCare, logTimeFor, logWhenFault, type CareEventAdj } from './actions';
import { seasonFor } from '../catalog/core';
import { carePlantFor, expectation, nextDue, readAdj, writeAdj, type CarePlant } from './engine';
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

/* ---------- Log care: Watered, Fed, Pruned, Repotted, whenever it happened (s63, R-57) ---------- */

const CARE_KINDS: TaskKind[] = ['water', 'fertilise', 'prune', 'repot'];

/** The button, the sheet title, the toast's verb and the "Next ..." line, for each kind. */
export const CARE_WORDS: Record<TaskKind, { button: string; title: string; done: string; noun: string }> = {
  water: { button: 'Watered', title: 'Log watering', done: 'watered', noun: 'watering' },
  fertilise: { button: 'Fed', title: 'Log feeding', done: 'fed', noun: 'feeding' },
  prune: { button: 'Pruned', title: 'Log pruning', done: 'pruned', noun: 'pruning' },
  repot: { button: 'Repotted', title: 'Log repotting', done: 'repotted', noun: 'repotting' },
};

type When = 'today' | 'yesterday' | 'other';

/** "Logged: watered today." or "Logged: watered on 12 Dec." */
export function loggedText(kind: TaskKind, at: Ms, now: Ms): string {
  const day = dayString(at) === dayString(now) ? 'today' : `on ${formatDay(at)}`;
  return `Logged: ${CARE_WORDS[kind].done} ${day}.`;
}

/** "Next watering in 3 days.", worked out by the engine from the events after the save; '' when the plant has no such task. */
export function nextLine(entry: PlantEntry, plant: CarePlant, kind: TaskKind, events: CareEvent[], now: Ms, zone: Zone): string {
  const due = nextDue(entry, plant, events, now, zone).find((d) => d.kind === kind);
  if (!due) return '';
  const noun = CARE_WORDS[kind].noun;
  const n = dayDiff(due.at, now);
  if (n <= 0) return `Next ${noun} is due today.`;
  if (n === 1) return `Next ${noun} tomorrow.`;
  if (n <= 60) return `Next ${noun} in ${n} days.`;
  return `Next ${noun} around ${formatDay(due.at)}.`;
}

function LogCareSheet({ kind, entry, events, onClose }: { kind: TaskKind; entry: PlantEntry; events: CareEvent[]; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const now = services.clock.now();
  const today = dayString(now);
  const zone = services.profile?.city?.zone ?? DEFAULT_ZONE;
  const [when, setWhen] = useState<When>('today');
  const [day, setDay] = useState(() => addDays(today, -2));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = CARE_WORDS[kind];
  const whenId = useId();

  const save = async () => {
    if (busy) return;
    const t = services.clock.now();
    const pick = when === 'today' ? dayString(t) : when === 'yesterday' ? addDays(dayString(t), -1) : day;
    const at = logTimeFor(pick, t);
    const fault = logWhenFault(at, t);
    if (fault) {
      setError(new LogWhenRefused(fault).message);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const plant = carePlantFor(entry);
      const e = await logCare(services, entry, kind, at, { note, zone, plant, events });
      const after = services.clock.now();
      // An overdue watering took a day off this season's gap: the next line counts with the new gap.
      const adj = (e as CareEventAdj).adj;
      let fresh = entry;
      if (typeof adj === 'number' && adj !== 0) {
        const a = readAdj(entry.waterAdjDays);
        const season = seasonFor(zone, e.at);
        a[season] += adj;
        fresh = { ...entry, waterAdjDays: writeAdj(a) };
      }
      const next = nextLine(fresh, plant, kind, [...events, e], after, zone);
      toast.show(savedText(services.store, [loggedText(kind, e.at, after), next].filter(Boolean).join(' ')));
      onClose();
    } catch (err) {
      if (err instanceof LogWhenRefused) setError(err.message);
      else toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const pill = (value: When, label: string, testId: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={when === value}
      className={`care-when__pill${when === value ? ' care-when__pill--on' : ''}`}
      onClick={() => {
        setWhen(value);
        setError(null);
      }}
      data-testid={testId}
    >
      {label}
    </button>
  );

  return (
    <Sheet open onClose={onClose} title={words.title} testId="sheet-log-care">
      <Form onSubmit={() => void save()} className="care-logsheet">
        <div className="care-when">
          <span className="care-when__label" id={whenId}>
            When
          </span>
          <div className="care-when__pills" role="radiogroup" aria-labelledby={whenId}>
            {pill('today', 'Today', 'log-when-today')}
            {pill('yesterday', 'Yesterday', 'log-when-yesterday')}
            {pill('other', 'Another day', 'log-when-other')}
          </div>
        </div>
        {when === 'other' ? (
          <Field label="Which day" hint={`Today or up to ${LOG_BACK_DAYS} days back.`} error={error ?? undefined}>
            <TextInput
              type="date"
              value={day}
              min={addDays(today, -LOG_BACK_DAYS)}
              max={today}
              onChange={(e) => {
                setDay(e.currentTarget.value);
                setError(null);
              }}
              enterKeyHint="next"
              data-testid="input-log-date"
            />
          </Field>
        ) : error ? (
          <p className="ui-field__error" role="alert">
            {error}
          </p>
        ) : null}
        <Field label="Note (optional)">
          <TextInput value={note} onChange={(e) => setNote(e.currentTarget.value)} maxLength={NOTE_MAX} enterKeyHint="done" data-testid="input-log-note" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-save-log">
          Save
        </Button>
      </Form>
    </Sheet>
  );
}

/** The four care buttons above the log, for a plant at home. */
function LogCareRow({ onPick }: { onPick: (k: TaskKind) => void }) {
  return (
    <div className="care-logcare" data-testid="log-care">
      <h3 className="care-logcare__title">Log care</h3>
      <div className="care-logcare__btns">
        {CARE_KINDS.map((k) => (
          <Button key={k} className="care-logcare__btn" onClick={() => onPick(k)} data-testid={`act-log-${k}`}>
            {CARE_WORDS[k].button}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function PlantLog({ entryId }: { entryId: string }) {
  const services = useServices();
  const toast = useToast();
  const { uid, profile } = services;
  const q: Query = { where: [['plantId', '==', entryId]], orderBy: ['at', 'desc'], limit: 60 };
  const { rows, loading } = useCol<CareEvent>(uid ? paths.events(uid) : null, q);
  const { doc: entry } = useDoc<PlantEntry>(uid ? `${paths.plants(uid)}/${entryId}` : null);
  const [logKind, setLogKind] = useState<TaskKind | null>(null);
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
      {/* Only a plant at home gets care: a planned one has not come home yet. The row waits for the log,
          because a log for today checks whether the task is due from these events. */}
      {!loading && entry?.status === 'have' ? <LogCareRow onPick={setLogKind} /> : null}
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
        <p className="care-why">{entry?.status === 'have' ? 'Nothing logged yet. Tap Watered or Fed above when you do it, even on a day it was not due.' : 'Nothing logged yet. Watering, feeding and notes show up here.'}</p>
      )}
      <Form onSubmit={() => void save()}>
        <Field label="Add a note">
          <TextInput value={text} onChange={(e) => setText(e.currentTarget.value)} maxLength={NOTE_MAX} enterKeyHint="done" data-testid="input-note" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} disabled={!text.trim()} data-testid="act-add-note">
          Save note
        </Button>
      </Form>
      {logKind && entry ? <LogCareSheet kind={logKind} entry={entry} events={rows} onClose={() => setLogKind(null)} /> : null}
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
