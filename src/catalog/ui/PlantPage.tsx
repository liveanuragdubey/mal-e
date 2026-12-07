// One plant at `/plants/:catalogId` (R-1, R-9, R-11): picture, the four names, quick facts, the guide slot,
// then Add to my garden and Plan to buy. A stub (names only) says its guide is coming and still adds.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { track } from '../../analytics/core';
import { Slot } from '../../app/slots';
import { useServices } from '../../data/core/services';
import type { PlantEntry, Zone } from '../../domain/types';
import { addEntry } from '../../garden/actions';
import { Button, Card, EmptyState, Screen, TopBar, useToast } from '../../ui';
import { getPlant, isStub, seasonFor } from '../core';
import { PlantPicture } from './PlantPicture';
import { demoPath, EASE_LABELS, fromParam, LIGHT_LABELS, markIfUnmarked, markPlantsOpened, msSincePlants, TOX_LABELS, WHERE_LABELS } from './shared';
import './catalog.css';

const DEFAULT_ZONE: Zone = 'north-plains';
const SEASON_LABELS = { summer: 'summer', monsoon: 'the monsoon', autumn: 'autumn', winter: 'winter' } as const;

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="cat-fact">
      <dt className="cat-fact__label">{label}</dt>
      <dd className="cat-fact__value">{value}</dd>
    </div>
  );
}

export function PlantPage() {
  const { catalogId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const services = useServices();
  const toast = useToast();
  const { clock, demo, profile } = services;
  const from = fromParam(params.get('from'));
  const plant = getPlant(catalogId);
  const [busy, setBusy] = useState<'have' | 'planned' | null>(null);
  const [added, setAdded] = useState<PlantEntry | null>(null);
  const openedFired = useRef(false);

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

  const back = () => navigate(demoPath('/plants', demo));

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
              <Link className="ui-btn ui-btn--main" to={demoPath('/plants', demo)}>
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

  const add = async (status: 'have' | 'planned') => {
    if (busy) return;
    setBusy(status);
    try {
      const entry = await addEntry(services, { catalogId: plant.id, status, spaceId: null });
      track('plant_added', { source: from ?? 'browse', status, ms_since_plants: msSincePlants(clock.now()) });
      setAdded(entry);
      toast.show(status === 'have' ? 'Added to your garden. Its care shows on Today.' : 'On your list to buy.');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not add it. Try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen name="plant">
      <TopBar title={plant.english} back={back} />
      <div className="ui-body cat-page">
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

        <div className="cat-actions" data-testid="plant-actions">
          {added ? (
            <p className="cat-added" data-testid="plant-added">
              {added.status === 'have' ? 'In your garden.' : 'On your plan to buy.'}{' '}
              <Link to={demoPath(`/garden/plant/${added.id}`, demo)} data-testid="act-open-entry">
                Open it
              </Link>
            </p>
          ) : null}
          <Button variant="main" block busy={busy === 'have'} disabled={busy !== null} onClick={() => add('have')} data-testid="act-add-garden">
            Add to my garden
          </Button>
          <Button block busy={busy === 'planned'} disabled={busy !== null} onClick={() => add('planned')} data-testid="act-plan-plant">
            Plan to buy
          </Button>
        </div>
      </div>
    </Screen>
  );
}
