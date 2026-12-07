// One plant at `/plants/:catalogId` (R-1, R-4, R-9, R-11): picture, the four names, quick facts and the guide
// slot, with Add to my garden and Plan to buy in a bar fixed above the tab bar, so they are in reach while the
// guide scrolls. Plan to buy asks which space the plant would go to. Once the plant is in the garden or
// planned, the bar says so and offers Open it, so a second tap cannot add a duplicate.
// A stub (names only) says its guide is coming and still adds.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { track } from '../../analytics/core';
import { Slot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { PlantEntry, Space, Zone } from '../../domain/types';
import { addEntry } from '../../garden/actions';
import { Button, Card, EmptyState, Field, Form, Screen, Select, Sheet, TopBar, useToast } from '../../ui';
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

/** "Where would it go?": the person's spaces and Not sure yet, then the save. */
function PlanSheet({ open, busy, onClose, onSave }: { open: boolean; busy: boolean; onClose: () => void; onSave: (spaceId: string | null) => void }) {
  const { uid } = useServices();
  const { rows } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const spaces = useMemo(() => [...rows].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name)), [rows]);
  const [choice, setChoice] = useState(NOT_SURE);

  useEffect(() => {
    if (open) setChoice(NOT_SURE);
  }, [open]);

  return (
    <Sheet open={open} onClose={onClose} title="Where would it go?" testId="sheet-plan">
      <Form onSubmit={() => onSave(choice === NOT_SURE ? null : choice)} aria-label="Plan to buy">
        <Field
          label="Space"
          hint={
            spaces.length
              ? 'Pick the spot you have in mind. My garden then shows if its light suits this plant.'
              : 'No spaces yet. Add one in My garden with New space, or save it as Not sure yet for now.'
          }
        >
          <Select
            value={choice}
            onChange={(e) => setChoice(e.currentTarget.value)}
            options={[{ value: NOT_SURE, label: 'Not sure yet' }, ...spaces.map((s) => ({ value: s.id, label: s.name }))]}
            data-testid="input-space"
          />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-save-plan">
          Add to my plan
        </Button>
      </Form>
    </Sheet>
  );
}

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
  const [planning, setPlanning] = useState(false);
  const openedFired = useRef(false);
  const adding = useRef(false);

  // This plant already in the garden or planned (from this page, an earlier visit or another phone).
  const q = useMemo(() => ({ where: [['catalogId', '==', catalogId] as [string, '==', unknown]] }), [catalogId]);
  const { rows: mine } = useCol<PlantEntry>(uid && plant ? paths.plants(uid) : null, q);
  const current = useMemo(() => {
    const live = mine.filter((e) => e.status === 'have' || e.status === 'planned');
    return live.find((e) => e.status === 'have') ?? live[0] ?? added;
  }, [mine, added]);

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

  const add = async (status: 'have' | 'planned', spaceId: string | null) => {
    // A ref as well as state: two taps in one frame both see busy as null.
    if (adding.current || current) return;
    adding.current = true;
    setBusy(status);
    try {
      const entry = await addEntry(services, { catalogId: plant.id, status, spaceId });
      track('plant_added', { source: from ?? 'browse', status, ms_since_plants: msSincePlants(clock.now()) });
      setAdded(entry);
      setPlanning(false);
      toast.show(status === 'have' ? 'Added to your garden. Its care shows on Today.' : 'On your list to buy.');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not add it. Try again.', { tone: 'error' });
    } finally {
      adding.current = false;
      setBusy(null);
    }
  };

  return (
    <Screen name="plant">
      <TopBar title={plant.english} back={back} />
      <div className="ui-body cat-page cat-page--bar">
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

      {/* Fixed above the tab bar (and the home indicator), so the main action never sits two screens down. */}
      <div className="cat-bar ui-col-fixed" data-testid="plant-actions">
        {current ? (
          <>
            <p className="cat-bar__state" data-testid="plant-added" data-status={current.status}>
              {current.status === 'have' ? 'In your garden.' : 'Planned.'}
            </p>
            <Link className="ui-btn ui-btn--main cat-bar__open" to={demoPath(`/garden/plant/${current.id}`, demo)} data-testid="act-open-entry">
              Open it
            </Link>
          </>
        ) : (
          <>
            <Button variant="main" className="cat-bar__main" busy={busy === 'have'} disabled={busy !== null} onClick={() => void add('have', null)} data-testid="act-add-garden">
              Add to my garden
            </Button>
            <Button className="cat-bar__plan" busy={busy === 'planned'} disabled={busy !== null} onClick={() => setPlanning(true)} data-testid="act-plan-plant">
              Plan to buy
            </Button>
          </>
        )}
      </div>

      <PlanSheet open={planning && !current} busy={busy === 'planned'} onClose={() => setPlanning(false)} onSave={(spaceId) => void add('planned', spaceId)} />
    </Screen>
  );
}
