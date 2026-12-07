// My garden at `/garden` (R-1 to R-4): the plants at home, all or by space, the planned list, and Add a plant.
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { track } from '../analytics/core';
import { Slot } from '../app/slots';
import { carePlantFor, nextDue, type CarePlant } from '../care/engine';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import type { CareEvent, PlantEntry, Space } from '../domain/types';
import { Button, Card, EmptyState, Field, Form, HeaderBand, PlantThumb, Screen, Segmented, Select, Sheet, TextInput, useToast } from '../ui';
import { createSpace, moveToHave, SPACE_KINDS } from './actions';
import { BOUGHT_TOAST, DEFAULT_ZONE, demoPath, namesOf } from './shared';
import { nextTaskText } from './text';
import './garden.css';

type View = 'plants' | 'planned' | 'plan';
type Group = 'all' | 'space';

const NO_SPACE = 'No space yet';

function PlantRow({ entry, spaceName, next, demo, onBought }: { entry: PlantEntry; spaceName?: string; next?: string; demo: boolean; onBought?: () => void }) {
  const { name, hindi } = namesOf(entry);
  const [busy, setBusy] = useState(false);
  return (
    <Card className={`garden-row${entry.status === 'gone' ? ' garden-row--gone' : ''}`} data-testid="garden-row" data-entry={entry.id}>
      <div className="garden-row__main">
        <Link className="garden-row__link" to={demoPath(`/garden/plant/${entry.id}`, demo)} data-testid={`open-plant-${entry.id}`}>
          <PlantThumb thumb={entry.thumb} seed={entry.id} alt="" />
          <div className="garden-row__who">
            <div className="garden-row__name">
              {name}{' '}
              {hindi ? (
                <span className="garden-row__hi" lang="hi">
                  {hindi}
                </span>
              ) : null}
            </div>
            {spaceName ? <div className="garden-row__sub">{spaceName}</div> : null}
            {next ? (
              <div className="garden-row__next" data-testid="garden-next">
                {next}
              </div>
            ) : null}
            {entry.status === 'gone' ? <div className="garden-row__sub">Didn't make it{entry.goneReason ? `: ${entry.goneReason}` : ''}</div> : null}
          </div>
        </Link>
        {entry.status !== 'gone' ? <Slot name="fit.badge" entryId={entry.id} /> : null}
      </div>
      {onBought ? (
        <div className="garden-row__btns">
          <Button
            variant="main"
            busy={busy}
            data-testid="act-bought-plant"
            onClick={async () => {
              if (busy) return;
              setBusy(true);
              try {
                await onBought();
              } finally {
                setBusy(false);
              }
            }}
          >
            I bought it
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function NewSpaceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Space['kind']>('balcony');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    if (!name.trim()) {
      setError('Give it a name, like "Living balcony".');
      return;
    }
    setBusy(true);
    try {
      await createSpace(services, { name, kind });
      track('space_created', { kind, facing: 'unknown' });
      toast.show('Space added. Move plants into it from their page.');
      setName('');
      setError(undefined);
      onClose();
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="New space" testId="sheet-new-space">
      <Form onSubmit={() => void save()}>
        <Field label="Name" error={error}>
          <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} enterKeyHint="done" autoComplete="off" data-testid="input-space-name" />
        </Field>
        <Field label="Kind">
          <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as Space['kind'])} options={SPACE_KINDS} data-testid="input-space-kind" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-save-space">
          Add space
        </Button>
      </Form>
    </Sheet>
  );
}

export function GardenScreen() {
  const services = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const { uid, profile, clock, demo } = services;
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'planned' ? 'planned' : 'plants';
  const group: Group = params.get('group') === 'space' ? 'space' : 'all';
  const showGone = params.get('gone') === '1';
  const [newSpace, setNewSpace] = useState(false);

  const { rows: entries, loading } = useCol<PlantEntry>(uid ? paths.plants(uid) : null);
  const { rows: events } = useCol<CareEvent>(uid ? paths.events(uid) : null);
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);

  const now = clock.now();
  const zone = profile?.city?.zone ?? DEFAULT_ZONE;

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  const plantOf = useMemo(() => {
    const cache = new Map<string, CarePlant>();
    return (e: PlantEntry) => {
      const key = `${e.catalogId ?? ''}|${e.customGroup ?? ''}`;
      let p = cache.get(key);
      if (!p) cache.set(key, (p = carePlantFor(e)));
      return p;
    };
  }, []);

  const byOld = (a: PlantEntry, b: PlantEntry) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const have = entries.filter((e) => e.status === 'have').sort(byOld);
  const planned = entries.filter((e) => e.status === 'planned').sort(byOld);
  const gone = entries.filter((e) => e.status === 'gone').sort(byOld);
  const sortedSpaces = [...spaces].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
  const spaceName = new Map(spaces.map((s) => [s.id, s.name]));
  const spaceOf = (e: PlantEntry) => (e.spaceId && spaceName.has(e.spaceId) ? spaceName.get(e.spaceId)! : NO_SPACE);

  const nextOf = (e: PlantEntry) => {
    const plant = plantOf(e);
    return nextTaskText(nextDue(e, plant, events, now, zone)[0], plant, now);
  };

  const bought = async (e: PlantEntry) => {
    try {
      await moveToHave(services, e.id);
      toast.show(BOUGHT_TOAST);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    }
  };

  const onSeg = (v: View) => {
    if (v === 'plan') {
      navigate(demoPath('/garden/plan', demo));
      return;
    }
    setParam('view', v === 'planned' ? 'planned' : null);
  };

  const line = loading
    ? 'Looking for your plants.'
    : have.length
      ? `${have.length} ${have.length === 1 ? 'plant' : 'plants'} at home${planned.length ? `, ${planned.length} planned` : ''}.`
      : planned.length
        ? `${planned.length} planned. None at home yet.`
        : 'Your plants, where they live, and what each needs next.';

  const row = (e: PlantEntry, withSpace: boolean) => <PlantRow key={e.id} entry={e} demo={demo} spaceName={withSpace ? spaceOf(e) : undefined} next={nextOf(e)} />;

  let body;
  if (loading) body = null;
  else if (view === 'planned') {
    body = planned.length ? (
      planned.map((e) => <PlantRow key={e.id} entry={e} demo={demo} spaceName={spaceOf(e)} onBought={() => bought(e)} />)
    ) : (
      <Card>
        <EmptyState title="Nothing planned yet" body="Find a plant in Plants and add it to your plan. Bring it home when you are ready, and tap I bought it." testId="garden-planned-empty" />
      </Card>
    );
  } else if (!have.length) {
    body = (
      <Card>
        <EmptyState title="No plants yet" body="Add the ones you have at home, even the one that is not looking great." testId="garden-empty" />
      </Card>
    );
  } else if (group === 'space') {
    const groups = sortedSpaces.map((s) => ({ key: s.id, name: s.name, rows: have.filter((e) => e.spaceId === s.id) }));
    const loose = have.filter((e) => !e.spaceId || !spaceName.has(e.spaceId));
    body = (
      <>
        {groups.map((g) => (
          <section key={g.key} className="garden-group" aria-label={g.name} data-testid="garden-group">
            <div className="garden-group__head">
              <h2 className="garden-group__title">{g.name}</h2>
              <Link className="garden-group__link" to={demoPath(`/space/${g.key}`, demo)} data-testid={`open-space-${g.key}`}>
                Light and space
              </Link>
            </div>
            {g.rows.length ? g.rows.map((e) => row(e, false)) : <p className="garden-group__empty">No plants here yet. Move one in from its page.</p>}
          </section>
        ))}
        {loose.length ? (
          <section className="garden-group" aria-label={NO_SPACE} data-testid="garden-group">
            <div className="garden-group__head">
              <h2 className="garden-group__title">{NO_SPACE}</h2>
            </div>
            {loose.map((e) => row(e, false))}
          </section>
        ) : null}
      </>
    );
  } else {
    body = have.map((e) => row(e, spaces.length > 0));
  }

  return (
    <Screen name="garden">
      <HeaderBand title="My garden" line={line} />
      <div className="ui-body garden-body">
        <Card>
          <Segmented<View>
            label="Show"
            value={view}
            onChange={onSeg}
            options={[
              { value: 'plants', label: 'Plants' },
              { value: 'planned', label: 'Planned' },
              { value: 'plan', label: 'Plan' },
            ]}
          />
        </Card>
        {view === 'plants' && !loading ? (
          <div className="garden-sub">
            {have.length ? (
              <Segmented<Group>
                label="Group"
                value={group}
                onChange={(g) => setParam('group', g === 'space' ? 'space' : null)}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'space', label: 'By space' },
                ]}
              />
            ) : null}
            <span className="garden-sub__grow" />
            <Button onClick={() => setNewSpace(true)} data-testid="act-new-space">
              New space
            </Button>
          </div>
        ) : null}
        {body}
        {view === 'plants' && !loading && gone.length ? (
          <section className="garden-group" aria-label="Didn't make it">
            <Button onClick={() => setParam('gone', showGone ? null : '1')} aria-expanded={showGone} data-testid="act-show-gone">
              {showGone ? 'Hide' : 'Show'} the ones that didn't make it ({gone.length})
            </Button>
            {showGone ? gone.map((e) => <PlantRow key={e.id} entry={e} demo={demo} />) : null}
          </section>
        ) : null}
        <div className="garden-fab-room" aria-hidden="true" data-testid="garden-fab-room" />
      </div>
      <Link className="ui-btn ui-btn--main garden-fab" to={demoPath('/plants', demo)} data-testid="act-add-plant">
        + Add a plant
      </Link>
      <NewSpaceSheet open={newSpace} onClose={() => setNewSpace(false)} />
    </Screen>
  );
}
