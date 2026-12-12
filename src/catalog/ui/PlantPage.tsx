// One plant at `/plants/:catalogId` (R-1, R-4, R-9, R-11): picture, the four names, quick facts and the guide
// slot, with Add to my garden and Plan to buy in a bar fixed above the tab bar, so they are in reach while the
// guide scrolls. Both ask which space the plant lives in (s58: Add to my garden opens `sheet-add`, the space
// picker can make a new space on the spot, and the add starts on the space last chosen). Once the plant is in the garden or
// planned, the bar says so and offers Open it where the add button was, so a double tap cannot add a
// duplicate; above it sit Add another and Plan another (s46), for a second pot or a second spot, each asking
// the space and resting for a second after an add. A custom plant of the same name is offered this guide first.
// A stub (names only) says its guide is coming and still adds.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { track } from '../../analytics/core';
import { hasSlot, Slot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import { rememberedSpace, rememberSpace } from '../../domain/spaces';
import type { PlantEntry, PlantRequest, Space, Zone } from '../../domain/types';
import { addEntry, adoptCatalogPlant, customEntriesFor } from '../../garden/actions';
import { Button, Card, EmptyState, Field, Screen, Select, Sheet, TopBar, useToast } from '../../ui';
import { getPlant, isStub, seasonFor } from '../core';
import { PlantPicture } from './PlantPicture';
import {
  cameFromList, demoPath, EASE_LABELS, fromParam, LIGHT_LABELS, markIfUnmarked, markPlantsOpened, msSincePlants,
  plantsListPath, TOX_LABELS, WHERE_LABELS,
} from './shared';
import './catalog.css';

const DEFAULT_ZONE: Zone = 'north-plains';
const SEASON_LABELS = { summer: 'summer', monsoon: 'the monsoon', autumn: 'autumn', winter: 'winter' } as const;
const NOT_SURE = '';

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="cat-fact">
      <dt className="cat-fact__label">{label}</dt>
      <dd className="cat-fact__value">{value}</dd>
    </div>
  );
}

/** The person's spaces, oldest first (the picker's order). */
function useSpaces() {
  const { uid } = useServices();
  const { rows, loading } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const spaces = useMemo(() => [...rows].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name)), [rows]);
  return { spaces, loading };
}

/** Where an add starts: the space last chosen, if it still exists; else the only space; else Not sure yet. */
export function startSpace(spaces: Space[]): string | null {
  const last = rememberedSpace();
  if (last && spaces.some((s) => s.id === last)) return last;
  return spaces.length === 1 ? spaces[0]!.id : null;
}

/**
 * The space chosen in an add's form. Until the person taps a pill it follows `startSpace` as the spaces
 * load; once they choose, their choice holds (a space made in the picker included).
 */
export function useSpaceChoice() {
  const { spaces, loading } = useSpaces();
  const [picked, setPicked] = useState<{ id: string | null } | null>(null);
  const value = picked ? picked.id : loading ? null : startSpace(spaces);
  const nameOf = (id: string | null) => (id ? spaces.find((s) => s.id === id)?.name : undefined);
  return { spaces, value, set: (id: string | null) => setPicked({ id }), nameOf };
}

/**
 * The space.picker slot (pills, with New space inline) with "Not sure yet" for no space; a plain select of
 * the spaces while the slot is empty. `label` is shown above the picker when the sheet's title does not ask.
 */
export function SpaceChoice({ value, onChange, spaces, label }: { value: string | null; onChange: (id: string | null) => void; spaces: Space[]; label?: string }) {
  if (hasSlot('space.picker')) {
    return (
      <div className="cat-space__pick">
        {label ? <p className="cat-space__label">{label}</p> : null}
        <Slot name="space.picker" value={value} onChange={onChange} noneLabel="Not sure yet" />
      </div>
    );
  }
  return (
    <Field label={label ?? 'Space'} hint={spaces.length ? undefined : 'No spaces yet. Add one in My garden with New space, or save it as Not sure yet for now.'}>
      <Select
        value={value ?? NOT_SURE}
        onChange={(e) => onChange(e.currentTarget.value || null)}
        options={[{ value: NOT_SURE, label: 'Not sure yet' }, ...spaces.map((s) => ({ value: s.id, label: s.name }))]}
        data-testid="input-space"
      />
    </Field>
  );
}

/**
 * The space choice inside both sheets, a hint, then the save. A plain group, not a form: the picker's New
 * space form sits inside it, and a form may not hold another.
 */
function SpaceForm({ have, busy, onSave }: { have: boolean; busy: boolean; onSave: (spaceId: string | null, spaceName?: string) => void }) {
  // A fresh choice each time a sheet opens (the sheet renders nothing while closed).
  const choice = useSpaceChoice();
  return (
    <div className="cat-space" role="group" aria-label={have ? 'Add to my garden' : 'Plan to buy'}>
      <SpaceChoice value={choice.value} onChange={choice.set} spaces={choice.spaces} />
      <p className="cat-space__hint">{have ? 'Each pot keeps its own space, light check and tasks.' : "My garden then shows if that space's light suits this plant."}</p>
      {have ? (
        <Button variant="main" block busy={busy} onClick={() => onSave(choice.value, choice.nameOf(choice.value))} data-testid="act-save-add">
          Add to my garden
        </Button>
      ) : (
        <Button variant="main" block busy={busy} onClick={() => onSave(choice.value, choice.nameOf(choice.value))} data-testid="act-save-plan">
          Add to my plan
        </Button>
      )}
    </div>
  );
}

/**
 * "Where would it go?" for Plan to buy and Plan another; "Where does it live?" for Add to my garden and
 * "Where does the new one live?" for Add another.
 */
function SpaceSheet({ status, another, busy, onClose, onSave }: { status: 'have' | 'planned' | null; another: boolean; busy: boolean; onClose: () => void; onSave: (spaceId: string | null, spaceName?: string) => void }) {
  return (
    <>
      <Sheet open={status === 'have'} onClose={onClose} title={another ? 'Where does the new one live?' : 'Where does it live?'} testId="sheet-add">
        <SpaceForm have busy={busy} onSave={onSave} />
      </Sheet>
      <Sheet open={status === 'planned'} onClose={onClose} title="Where would it go?" testId="sheet-plan">
        <SpaceForm have={false} busy={busy} onSave={onSave} />
      </Sheet>
    </>
  );
}

/** After an add or a switch, Add another and Plan another ignore taps this long, so a double tap adds one. */
const REST_MS = 1000;
/**
 * A sheet that just opened ignores a close this long (s58): the second tap of a double tap on Add to my
 * garden lands on the scrim, which would shut the sheet the first tap opened.
 */
const SETTLE_MS = 400;

export function PlantPage() {
  const { catalogId = '' } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const services = useServices();
  const toast = useToast();
  const { clock, demo, profile, uid } = services;
  const from = fromParam(params.get('from'));
  const plant = getPlant(catalogId);
  const [busy, setBusy] = useState<'have' | 'planned' | null>(null);
  const [added, setAdded] = useState<PlantEntry | null>(null);
  // The space sheet: Plan to buy and Plan another ('planned'), Add to my garden and Add another ('have').
  const [sheet, setSheet] = useState<'have' | 'planned' | null>(null);
  const [switching, setSwitching] = useState(false);
  const [resting, setResting] = useState(false);
  const openedFired = useRef(false);
  const adding = useRef(false);
  const restTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settling = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (restTimer.current) clearTimeout(restTimer.current);
    if (settleTimer.current) clearTimeout(settleTimer.current);
  }, []);

  const openSheet = (kind: 'have' | 'planned') => {
    setSheet(kind);
    settling.current = true;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      settling.current = false;
    }, SETTLE_MS);
  };
  const closeSheet = () => {
    if (!settling.current) setSheet(null);
  };

  // This plant already in the garden or planned (from this page, an earlier visit or another phone).
  const q = useMemo(() => ({ where: [['catalogId', '==', catalogId] as [string, '==', unknown]] }), [catalogId]);
  const { rows: mine } = useCol<PlantEntry>(uid && plant ? paths.plants(uid) : null, q);
  // Open it goes to the oldest pot; with more than one the state line counts them.
  const live = useMemo(() => mine.filter((e) => e.status === 'have' || e.status === 'planned').sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)), [mine]);
  const current = live.find((e) => e.status === 'have') ?? live[0] ?? added;
  const count = current ? Math.max(1, live.filter((e) => e.status === current.status).length) : 0;

  // The person's own custom plants with this plant's name: offered this guide before Add another.
  const customQ = useMemo(() => ({ where: [['catalogId', '==', null] as [string, '==', unknown]] }), []);
  const { rows: customs } = useCol<PlantEntry>(uid && plant && !isStub(plant) ? paths.plants(uid) : null, customQ);
  // The person's own requests count too ("Aunt Lila's cutting" shipped as this plant); read only while a custom plant exists.
  const reqQ = useMemo(() => (uid ? { where: [['by', '==', uid] as [string, '==', unknown]] } : undefined), [uid]);
  const { rows: requests } = useCol<PlantRequest>(uid && customs.length ? paths.plantRequests : null, reqQ);
  const switchable = useMemo(
    () => (plant && !isStub(plant) ? customEntriesFor(plant.id, customs, requests).sort((a, b) => a.createdAt - b.createdAt)[0] ?? null : null),
    [customs, requests, plant],
  );

  useEffect(() => {
    if (from === 'photo') {
      // Photo help's "This is it" starts the add timer here, and counts as an open from photo.
      markPlantsOpened(clock.now());
      if (!openedFired.current) {
        openedFired.current = true;
        track('plant_opened', { from: 'photo' });
      }
    } else {
      markIfUnmarked(clock.now());
    }
  }, [from, clock]);

  // Opened from the Plants list: step back to it, the search and filters as they were. Otherwise go to the
  // remembered list address.
  const back = () => {
    if (cameFromList(location.state) && location.key !== 'default') navigate(-1);
    else navigate(plantsListPath(demo));
  };

  if (!plant) {
    return (
      <Screen name="plant">
        <TopBar title="Plant guide" back={back} />
        <div className="ui-body">
          <EmptyState
            testId="plant-missing"
            title="No plant by that name here"
            body="The link may be old. Search the list instead."
            action={
              <Link className="ui-btn ui-btn--main" to={plantsListPath(demo)}>
                Search plants
              </Link>
            }
          />
        </div>
      </Screen>
    );
  }

  const stub = isStub(plant);
  const zone = profile?.city?.zone ?? DEFAULT_ZONE;
  const season = seasonFor(zone, clock.now());

  const rest = () => {
    setResting(true);
    if (restTimer.current) clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => setResting(false), REST_MS);
  };

  /** One add. `another` is Add another or Plan another: the person already has this plant and wants a second. */
  const add = async (status: 'have' | 'planned', spaceId: string | null, another = false, spaceName?: string) => {
    // A ref as well as state: two taps in one frame both see busy as null. The first add stops once the
    // plant is here; a second pot goes through Add another or Plan another.
    if (adding.current || (!another && current)) return;
    adding.current = true;
    setBusy(status);
    try {
      const entry = await addEntry(services, { catalogId: plant.id, status, spaceId });
      rememberSpace(spaceId);
      track('plant_added', { source: from ?? 'browse', status, ms_since_plants: msSincePlants(clock.now()) });
      setAdded((prev) => (prev?.status === 'have' ? prev : entry));
      setSheet(null);
      rest();
      if (another) toast.show(status === 'have' ? 'Another one added. Its care shows on Today too.' : 'Another one on your list to buy.');
      else if (status === 'planned') toast.show('On your list to buy.');
      else {
        // A space made in the sheet a moment ago may not be in the live list yet: read its name.
        const name = spaceId ? spaceName ?? (await spaceNameOf(spaceId)) : undefined;
        toast.show(name ? `Added to ${name}. Its care shows on Today.` : 'Added to your garden. Its care shows on Today.');
      }
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not add it. Try again.', { tone: 'error' });
    } finally {
      adding.current = false;
      setBusy(null);
    }
  };

  const spaceNameOf = async (id: string) => {
    if (!uid) return undefined;
    const s = await services.store.get<Space>(`${paths.spaces(uid)}/${id}`).catch(() => null);
    return s?.name;
  };

  /** The custom plant of the same name takes this guide. Its name, space, photo and log stay. */
  const switchToGuide = async (entry: PlantEntry) => {
    if (adding.current) return;
    adding.current = true;
    setSwitching(true);
    try {
      await adoptCatalogPlant(services, entry.id, plant.id);
      rest();
      toast.show(`Done. ${entry.nickname || entry.customName} now follows this guide.`);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      adding.current = false;
      setSwitching(false);
    }
  };

  const has = !!current || !!switchable;
  const moreOff = busy !== null || switching || resting;

  return (
    <Screen name="plant">
      <TopBar title={plant.english} back={back} />
      <div className={`ui-body cat-page cat-page--bar${has ? ' cat-page--bar2' : ''}`}>
        <PlantPicture id={plant.id} alt={plant.english} />
        <Card className="cat-names" data-testid="plant-names">
          <h2 className="cat-names__en">{plant.english}</h2>
          <p className="cat-names__hi" lang="hi">
            {plant.hindi}
          </p>
          <p className="cat-names__bot">
            <i>{plant.botanical}</i>
          </p>
          {plant.hinglish.length ? <p className="cat-names__also">Also typed as {plant.hinglish.slice(0, 3).join(', ')}</p> : null}
        </Card>

        {stub ? (
          <Card data-testid="plant-stub">
            <p className="cat-stub">Care guide coming soon. You can still add it; general care applies until the guide is here.</p>
          </Card>
        ) : (
          <>
            <Card>
              <dl className="cat-facts" data-testid="plant-facts">
                <Fact label="Light" value={LIGHT_LABELS[plant.light.need]} />
                <Fact label={`Water in ${SEASON_LABELS[season]}`} value={`About every ${plant.water.everyDays[season]} ${plant.water.everyDays[season] === 1 ? 'day' : 'days'}`} />
                <Fact label="Ease" value={EASE_LABELS[plant.easy]} />
                <Fact label="Grows" value={plant.where.map((w) => WHERE_LABELS[w]).join(', ')} />
                <Fact label="Pets" value={TOX_LABELS[plant.toxicity.pets]} />
              </dl>
            </Card>
            <Slot name="guide" catalogId={plant.id} />
          </>
        )}
      </div>

      {/* Fixed above the tab bar (and the home indicator), so the main action never sits two screens down.
          With the plant already here the bar has two rows: Add another and Plan another on top, and below,
          where Add to my garden was, the state with Open it (or the custom plant's switch to this guide). */}
      <div className={`cat-bar ui-col-fixed${has ? ' cat-bar--two' : ''}`} data-testid="plant-actions">
        {has ? (
          <>
            <div className="cat-bar__row">
              <Button className="cat-bar__more" busy={busy === 'have'} disabled={moreOff} onClick={() => openSheet('have')} data-testid="act-add-another">
                Add another
              </Button>
              <Button className="cat-bar__more" busy={busy === 'planned'} disabled={moreOff} onClick={() => openSheet('planned')} data-testid="act-plan-another">
                Plan another
              </Button>
            </div>
            <div className="cat-bar__row">
              {switchable ? (
                <>
                  <p className="cat-bar__state cat-bar__state--small" data-testid="plant-custom-match" data-entry={switchable.id}>
                    Your {switchable.nickname || switchable.customName} is on general care.
                  </p>
                  <Button variant="main" className="cat-bar__open" busy={switching} disabled={busy !== null} onClick={() => void switchToGuide(switchable)} data-testid="act-switch-custom">
                    Use this guide
                  </Button>
                </>
              ) : current ? (
                <>
                  <p className="cat-bar__state" data-testid="plant-added" data-status={current.status}>
                    {current.status === 'have' ? (count > 1 ? `${count} in your garden.` : 'In your garden.') : count > 1 ? `${count} planned.` : 'Planned.'}
                  </p>
                  <Link className="ui-btn ui-btn--main cat-bar__open" to={demoPath(`/garden/plant/${current.id}`, demo)} data-testid="act-open-entry">
                    Open it
                  </Link>
                </>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <Button variant="main" className="cat-bar__main" busy={busy === 'have'} disabled={busy !== null} onClick={() => openSheet('have')} data-testid="act-add-garden">
              Add to my garden
            </Button>
            <Button className="cat-bar__plan" busy={busy === 'planned'} disabled={busy !== null} onClick={() => openSheet('planned')} data-testid="act-plan-plant">
              Plan to buy
            </Button>
          </>
        )}
      </div>

      <SpaceSheet status={sheet} another={has} busy={busy !== null} onClose={closeSheet} onSave={(spaceId, spaceName) => void add(sheet ?? 'planned', spaceId, has, spaceName)} />
    </Screen>
  );
}
