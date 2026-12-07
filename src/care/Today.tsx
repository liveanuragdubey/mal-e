// Today at `/`: what to do now so nothing dies (R-13, R-14). Watering starts with a soil check.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPlant, isStub, seasonFor } from '../catalog/core';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import type { CareEvent, LightClass, LightObs, PlantEntry, Space, Task, TaskKind, Zone } from '../domain/types';
import { fit, spaceLight } from '../light/engine';
import { Button, Card, Chip, EmptyState, HeaderBand, PlantThumb, Screen, formatDay, relDay, useToast } from '../ui';
import { isPutOff, laterMap, logTask, putOffTask, skipWet } from './actions';
import { carePlantFor, dueTasks, isGeneral, isTopUp, nextUpcoming, waterGapDays, type CarePlant } from './engine';
import './care.css';

const DEFAULT_ZONE: Zone = 'north-plains';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SEASON_TITLE = { summer: 'Summer', monsoon: 'Monsoon', autumn: 'Autumn', winter: 'Winter' } as const;

const CHIP: Record<TaskKind, { label: string; tone: 'sun' | 'pink' | 'leaf' }> = {
  water: { label: 'Water check', tone: 'sun' },
  fertilise: { label: 'Feed', tone: 'pink' },
  prune: { label: 'Prune', tone: 'leaf' },
  repot: { label: 'Repot', tone: 'leaf' },
};

const VERB: Record<TaskKind, string> = { water: 'water check', fertilise: 'feed', prune: 'prune', repot: 'repot' };

/** Classes ranked by how much sun they mean, to word a poor fit as too little or too much. */
const SUN_RANK: Record<LightClass, number> = { low: 0, 'bright-indirect': 1, 'part-sun': 2, 'full-sun': 3 };

const firstSentence = (t: string) => (t.split(/(?<=[.!?])\s+/)[0] ?? t).trim();

/** The name a person sees: nickname, catalogue name, or the custom name. */
export function entryName(entry: PlantEntry): { name: string; hindi?: string } {
  const p = entry.catalogId ? getPlant(entry.catalogId) : null;
  const english = p ? p.english : undefined;
  const name = entry.nickname || english || entry.customName || 'Your plant';
  return { name, hindi: p ? p.hindi : undefined };
}

function stepText(kind: TaskKind, plant: CarePlant): string {
  if (kind === 'water') return isTopUp(plant) ? 'Top up the tub to its usual level, with water that has stood for a day.' : 'Push a finger 2 cm into the soil. Water only if it feels dry.';
  if (isGeneral(plant)) {
    if (kind === 'fertilise') return 'A spoon of vermicompost on the top soil, then water it in.';
    if (kind === 'prune') return 'Snip dry and leggy stems just above a leaf.';
    return 'Move it to a pot 5 cm wider if roots come out of the hole.';
  }
  if (kind === 'fertilise') return firstSentence(plant.fertiliser.text);
  if (kind === 'prune') return firstSentence(plant.pruning.text);
  return firstSentence(plant.repotting.text);
}

function lastWaterLine(entry: PlantEntry, plant: CarePlant, events: CareEvent[], now: number, zone: Zone): string {
  let last: CareEvent | null = null;
  for (const e of events) if (e.plantId === entry.id && e.kind === 'water' && (!last || e.at > last.at)) last = e;
  const gap = waterGapDays(entry, plant, zone, now);
  const every = gap === 1 ? 'every day' : `every ${gap} days`;
  const verb = isTopUp(plant) ? 'Last topped up' : 'Last watered';
  return last ? `${verb} ${relDay(last.at, now)}. About ${every} this season.` : `No watering logged yet. About ${every} this season.`;
}

function TaskCard({ task, entry, plant, events, spaceName, now, zone, onLater }: { task: Task; entry: PlantEntry; plant: CarePlant; events: CareEvent[]; spaceName: string; now: number; zone: Zone; onLater: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [busy, setBusy] = useState<'done' | 'skip' | null>(null);
  const { name, hindi } = entryName(entry);
  const chip = CHIP[task.kind];
  const topUp = task.kind === 'water' && isTopUp(plant);

  const run = async (which: 'done' | 'skip') => {
    if (busy) return;
    setBusy(which);
    try {
      if (which === 'skip') {
        await skipWet(services, entry);
        toast.show('Skipped. Check again in 2 days; the gap is now a day longer.');
      } else {
        await logTask(services, entry.id, task.kind);
        toast.show(task.kind === 'water' ? (topUp ? 'Topped up.' : 'Watered. Nice.') : 'Done. Logged on the plant.');
      }
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const due = task.overdueDays > 0 ? `Due ${relDay(task.at, now)}.` : 'Due today.';
  const when = task.kind === 'water' ? `${lastWaterLine(entry, plant, events, now, zone)}${task.overdueDays > 0 ? ` ${due}` : ''}` : due;

  return (
    <Card className="care-task" data-testid={`task-${task.kind}`}>
      <div className="care-task__row">
        <PlantThumb thumb={entry.thumb} seed={entry.id} />
        <div className="care-task__who">
          <div className="care-task__name">
            {name}{' '}
            {hindi ? (
              <span className="care-task__hi" lang="hi">
                {hindi}
              </span>
            ) : null}
          </div>
          <div className="care-task__sub">{spaceName}</div>
        </div>
        <Chip tone={chip.tone}>{topUp ? 'Top up' : chip.label}</Chip>
      </div>
      {task.kind === 'water' && !topUp ? <p className="care-task__label">Soil check first</p> : null}
      <p className="care-task__step">{stepText(task.kind, plant)}</p>
      <p className="care-task__when">{when}</p>
      <div className="care-task__btns">
        {task.kind === 'water' ? (
          <>
            <Button variant="main" busy={busy === 'done'} onClick={() => void run('done')} data-testid="act-log-water">
              {topUp ? 'Topped up' : 'Dry, watered'}
            </Button>
            {topUp ? (
              <Button onClick={onLater} data-testid="act-later-water">
                Later
              </Button>
            ) : (
              <Button busy={busy === 'skip'} onClick={() => void run('skip')} data-testid="act-skip-wet">
                Still wet, skip
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="main" busy={busy === 'done'} onClick={() => void run('done')} data-testid={`act-log-${task.kind}`}>
              Done
            </Button>
            <Button onClick={onLater} data-testid={`act-later-${task.kind}`} aria-label="Later, in 3 days">
              Later
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

export function TodayScreen() {
  const services = useServices();
  const { uid, profile, clock, demo } = services;
  const { rows: entries, loading: loadingPlants } = useCol<PlantEntry>(uid ? paths.plants(uid) : null);
  const { rows: events, loading: loadingEvents } = useCol<CareEvent>(uid ? paths.events(uid) : null);
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const { rows: observations } = useCol<LightObs>(uid ? paths.observations(uid) : null);
  const [, bump] = useState(0);

  const now = clock.now();
  const zone = profile?.city?.zone ?? DEFAULT_ZONE;
  const later = laterMap();
  const have = entries.filter((e) => e.status === 'have');

  const plantOf = useMemo(() => {
    const cache = new Map<string, CarePlant>();
    return (e: PlantEntry) => {
      const key = `${e.catalogId ?? ''}|${e.customGroup ?? ''}`;
      let p = cache.get(key);
      if (!p) cache.set(key, (p = carePlantFor(e)));
      return p;
    };
  }, []);

  const tasks = dueTasks(entries, events, now, zone).filter((t) => !isPutOff(t.entryId, t.kind, now, later));
  const byId = new Map(entries.map((e) => [e.id, e]));
  const spaceName = new Map(spaces.map((s) => [s.id, s.name]));

  // Group by space, most urgent group first (tasks arrive most overdue first).
  const groups: { key: string; name: string; tasks: Task[] }[] = [];
  for (const t of tasks) {
    const e = byId.get(t.entryId);
    if (!e) continue;
    const key = e.spaceId && spaceName.has(e.spaceId) ? e.spaceId : '';
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, name: key ? spaceName.get(key)! : 'Not in a space yet', tasks: [] }));
    g.tasks.push(t);
  }

  // Fit warnings (PRD section 6): a plant at home whose space's light fits poorly, as light/ui's FitBadge judges it.
  const fitWarnings: { entryId: string; text: string }[] = [];
  const homeCity = profile?.city ?? null;
  if (homeCity) {
    const season = seasonFor(homeCity.zone, now);
    const spaceById = new Map(spaces.map((s) => [s.id, s]));
    for (const e of have) {
      const space = e.catalogId && e.spaceId ? spaceById.get(e.spaceId) : undefined;
      const plant = space && e.catalogId ? getPlant(e.catalogId) : null;
      if (!space || !plant || isStub(plant)) continue;
      const light = spaceLight(space, observations, homeCity, season, now);
      if (!light) continue;
      const f = fit(plant, light);
      if (f.level !== 'poor') continue;
      const short = SUN_RANK[light.cls] < SUN_RANK[plant.light.need];
      fitWarnings.push({ entryId: e.id, text: `${entryName(e).name} ${short ? 'is short of sun' : 'gets more sun than it likes'}: ${f.text}.` });
    }
  }

  const upcoming = nextUpcoming(have, events, now, zone, plantOf);
  const busyPlants = new Set(tasks.map((t) => t.entryId)).size;
  const happy = have.length - busyPlants;
  const loading = loadingPlants || loadingEvents;

  const d = new Date(now);
  const city = profile?.city?.name;
  const pill = `${city ? `${city} · ` : ''}${SEASON_TITLE[seasonFor(zone, now)]} · ${WEEKDAYS[d.getDay()]} ${formatDay(now)}`;
  const title = loading ? 'Today' : tasks.length ? `${tasks.length} to do` : 'All calm';
  const line = loading
    ? 'Checking on your plants.'
    : !have.length
      ? 'Add a plant and its care shows up here, one step at a time.'
      : !tasks.length
        ? 'Every plant is fine for today.'
        : happy > 0
          ? `${happy} ${happy === 1 ? 'plant is' : 'plants are'} happy. ${busyPlants} ${busyPlants === 1 ? 'wants' : 'want'} a minute of you.`
          : `${busyPlants === 1 ? 'Your plant wants' : 'Every plant wants'} a minute of you.`;

  const nextName = upcoming ? byId.get(upcoming.entryId) : undefined;

  return (
    <Screen name="today">
      <HeaderBand title={title} line={line} pill={pill} />
      <div className="ui-body">
        {loading ? null : !have.length ? (
          <Card>
            <EmptyState
              title="No plants yet"
              body="Add the plants you have. Today then tells you what each one needs, and when."
              action={
                <Link className="ui-btn ui-btn--main" to={demo ? '/garden?demo=1' : '/garden'} data-testid="act-open-garden">
                  Add your plants
                </Link>
              }
            />
          </Card>
        ) : !tasks.length ? (
          <Card className="care-empty" data-testid="today-empty">
            <p className="care-h">Nothing to do today. Leaving them alone is care too.</p>
          </Card>
        ) : (
          groups.map((g, i) => (
            <section key={g.key || 'none'} className="care-group-wrap" aria-label={g.name}>
              {/* the first list sits over the header band, so its space name shows on each card only */}
              <h2 className={i === 0 ? 'ui-visually-hidden' : 'care-group'}>{g.name}</h2>
              {g.tasks.map((t) => {
                const e = byId.get(t.entryId)!;
                return (
                  <TaskCard
                    key={`${t.entryId}-${t.kind}`}
                    task={t}
                    entry={e}
                    plant={plantOf(e)}
                    events={events}
                    spaceName={g.name}
                    now={now}
                    zone={zone}
                    onLater={() => {
                      putOffTask(t.entryId, t.kind, clock.now());
                      bump((n) => n + 1);
                    }}
                  />
                );
              })}
            </section>
          ))
        )}
        {!loading && fitWarnings.length ? (
          <Card className="care-fit" data-testid="today-fit">
            <div className="care-fit__head">
              <p className="care-h">Light check</p>
              <Chip tone="pink">Wrong light</Chip>
            </div>
            {fitWarnings.map((w) => (
              <p key={w.entryId} className="care-fit__line" data-testid="today-fit-warning">
                {w.text}
              </p>
            ))}
            <p className="care-fit__hint">Its plant page says what light it likes. A move often helps more than extra care.</p>
          </Card>
        ) : null}
        {!loading && upcoming && nextName ? (
          <p className="care-next" data-testid="today-next">
            Next: {VERB[upcoming.kind]} for {entryName(nextName).name}, {WEEKDAYS[new Date(upcoming.at).getDay()]} {formatDay(upcoming.at)}.
          </p>
        ) : null}
      </div>
    </Screen>
  );
}

