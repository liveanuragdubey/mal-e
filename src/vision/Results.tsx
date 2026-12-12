// The two answer views. "This is it" opens the plant page. A plant outside the catalogue that came with a
// care guide (12 Dec 2026: the same answer carries one, written by the AI) gets "Add to my garden", which
// asks the space and adds it with that guide. Without a guide, "Request this plant" opens the Plants
// tab's request sheet with the name filled in.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { track } from '../analytics/core';
import { cleanCare, getPlant } from '../catalog/core';
import { SpaceChoice, useSpaceChoice } from '../catalog/ui/PlantPage';
import { RequestSheet } from '../catalog/ui/RequestSheet';
import { LIGHT_LABELS, msSincePlants } from '../catalog/ui/shared';
import { useServices } from '../data/core/services';
import { rememberSpace } from '../domain/spaces';
import { addEntry } from '../garden/actions';
import { SAFETY_LINE } from '../care/safety';
import type { CareGuide, DiagnoseResult, IdentifyResult } from '../domain/types';
import { Button, Card, Chip, Sheet, useToast } from '../ui';
import type { VisionMode } from './client';
import { SAMPLE_LABEL } from './samples';
import { CONFIDENCE_WORDS, NO_PLANT, NURSERY_LINE } from './text';

export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}

export function SampleNote({ mode }: { mode: VisionMode }) {
  if (mode !== 'sample') return null;
  return (
    <p className="vis-sample" data-testid="vision-sample-label">
      {SAMPLE_LABEL}
    </p>
  );
}

export function NoPlant() {
  return (
    <Card data-testid="vision-no-plant">
      <p className="vis-lead">{NO_PLANT}</p>
    </Card>
  );
}

/** A plant outside the catalogue with the care guide its answer carried. */
type PhotoPlant = { common: string; botanical: string; care: CareGuide };

const days = (n: number) => (n === 1 ? 'every day' : `every ${n} days`);

/** Three lines of the guide, so the person sees what they are adding before they add it. */
function CareGlance({ care }: { care: CareGuide }) {
  const { summer, winter } = care.water.everyDays;
  return (
    <ul className="vis-glance" data-testid="vision-care-glance">
      <li>
        <b>Light:</b> {LIGHT_LABELS[care.light.need]}
      </li>
      <li>
        <b>Water:</b> about {days(summer)} in summer{winter !== summer ? `, ${days(winter)} in winter` : ''}
      </li>
      <li>
        <b>Feed:</b> {care.fertiliser.everyWeeks ? `every ${care.fertiliser.everyWeeks} weeks while it grows` : 'no feeding needed'}
      </li>
    </ul>
  );
}

/** "Where does it live?", then the plant goes into the garden with its guide and its page opens. */
function AddPhotoPlant({ plant, demo, onClose }: { plant: PhotoPlant; demo: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const choice = useSpaceChoice();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const now = services.clock.now();
      const entry = await addEntry(services, {
        catalogId: null,
        customName: plant.common,
        customGroup: plant.care.group,
        status: 'have',
        spaceId: choice.value,
        guide: { from: 'photo-ai', at: now, botanical: plant.botanical, care: plant.care },
      });
      rememberSpace(choice.value);
      track('plant_added', { source: 'photo', status: 'have', ms_since_plants: msSincePlants(now) });
      toast.show('Added with its care guide.');
      navigate(demoPath(`/garden/plant/${entry.id}`, demo));
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not add it. Try again.', { tone: 'error' });
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Where does it live?" testId="sheet-add-photo">
      <SpaceChoice value={choice.value} onChange={choice.set} spaces={choice.spaces} />
      <Button variant="main" block busy={busy} onClick={() => void save()} data-testid="act-save-photo-plant">
        Add to my garden
      </Button>
    </Sheet>
  );
}

export function IdentifyView({ result, demo }: { result: IdentifyResult; demo: boolean }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [adding, setAdding] = useState<PhotoPlant | null>(null);
  if (!result.isPlant) return <NoPlant />;
  const list = result.candidates.slice(0, 3);
  let mainUsed = false;
  return (
    <>
      <h2 className="vis-h2">{list.length > 1 ? 'It could be one of these' : 'It looks like this'}</h2>
      {list.length === 0 ? (
        <Card>
          <p className="vis-lead">Not sure what this one is. Try a closer photo of one leaf in daylight.</p>
        </Card>
      ) : null}
      {list.map((c, i) => {
        const inCatalogue = c.catalogId && getPlant(c.catalogId) ? c.catalogId : null;
        // The guide the answer carried for a plant outside the catalogue, checked again before it is shown.
        const care = !inCatalogue && c.care ? cleanCare(c.care) : null;
        const main = !mainUsed && (inCatalogue !== null || care !== null);
        if (main) mainUsed = true;
        // A plant we know carries the catalogue's own names, whatever the answer wrote (and so do
        // answers saved before the server began tidying names, 12 Dec 2026).
        const known = inCatalogue ? getPlant(inCatalogue) : null;
        const common = known?.english ?? c.common;
        const botanical = known?.botanical ?? c.botanical;
        return (
          <Card key={`${c.botanical}-${i}`} className="vis-cand" data-testid="vision-candidate">
            <div className="vis-cand__head">
              <h3 className="vis-cand__name">{common}</h3>
              <Chip tone={c.confidence === 'high' ? 'sun' : 'leaf'} data-testid="vision-confidence">
                {CONFIDENCE_WORDS[c.confidence]}
              </Chip>
            </div>
            <p className="vis-cand__bot">{botanical}</p>
            <p className="vis-cand__why">{c.why}</p>
            {inCatalogue ? (
              <Link
                className={`ui-btn ${main ? 'ui-btn--main' : 'ui-btn--outline'} ui-btn--block`}
                to={demoPath(`/plants/${inCatalogue}?from=photo`, demo)}
                data-testid={`act-pick-${inCatalogue}`}
              >
                This is it
              </Link>
            ) : care ? (
              <>
                <p className="vis-cand__missing" data-testid="vision-ai-care">
                  Not in our catalogue yet, so AI wrote its care guide with this answer. Nobody has checked it.
                </p>
                <CareGlance care={care} />
                <Button variant={main ? 'main' : undefined} block onClick={() => setAdding({ common, botanical, care })} data-testid={`act-add-candidate-${i}`}>
                  Add to my garden
                </Button>
              </>
            ) : (
              <>
                <p className="vis-cand__missing">This one is not in the catalogue yet.</p>
                <Button block onClick={() => setAsking(common)} data-testid={`act-request-candidate-${i}`}>
                  Request this plant
                </Button>
              </>
            )}
          </Card>
        );
      })}
      {result.note ? <p className="vis-note">{result.note}</p> : null}
      <RequestSheet open={asking !== null} onClose={() => setAsking(null)} initialName={asking ?? ''} />
      {adding ? <AddPhotoPlant plant={adding} demo={demo} onClose={() => setAdding(null)} /> : null}
    </>
  );
}

function List({ title, items, testId }: { title: string; items: string[]; testId: string }) {
  if (!items.length) return null;
  return (
    <section className="vis-sec" data-testid={testId}>
      <h3 className="vis-sec__title">{title}</h3>
      <ul className="vis-list">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </section>
  );
}

export function DiagnoseView({ result, plantName }: { result: DiagnoseResult; plantName?: string | null }) {
  if (!result.isPlant) return <NoPlant />;
  return (
    <Card className="vis-diag" data-testid="vision-diagnosis">
      <div className="vis-cand__head">
        <h2 className="vis-issue" data-testid="vision-issue">
          {result.issue}
        </h2>
        <Chip tone={result.confidence === 'high' ? 'sun' : 'leaf'} data-testid="vision-confidence">
          {CONFIDENCE_WORDS[result.confidence]}
        </Chip>
      </div>
      {plantName ? <p className="vis-cand__bot">On your {plantName}</p> : null}
      {result.summary ? <p className="vis-lead">{result.summary}</p> : null}
      <List title="Likely causes" items={result.causes} testId="vision-causes" />
      <List title="Do this now" items={result.doNow} testId="vision-donow" />
      <List title="Avoid" items={result.avoid} testId="vision-avoid" />
      {result.worryIf ? (
        <section className="vis-sec" data-testid="vision-worry">
          <h3 className="vis-sec__title">When to worry</h3>
          <p>{result.worryIf}</p>
        </section>
      ) : null}
      <div className="vis-safety" data-testid="vision-safety">
        {result.safety ? <p>{result.safety}</p> : null}
        <p>{SAFETY_LINE}</p>
        <p>{NURSERY_LINE}</p>
      </div>
    </Card>
  );
}
