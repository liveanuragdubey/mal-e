// The two answer views. Nothing here writes to the garden: "This is it" opens the plant page, and
// "Request this plant" opens the Plants tab's request sheet with the name filled in.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getPlant } from '../catalog/core';
import { RequestSheet } from '../catalog/ui/RequestSheet';
import { SAFETY_LINE } from '../care/safety';
import type { DiagnoseResult, IdentifyResult } from '../domain/types';
import { Button, Card, Chip } from '../ui';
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

export function IdentifyView({ result, demo }: { result: IdentifyResult; demo: boolean }) {
  const [asking, setAsking] = useState<string | null>(null);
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
        const main = !mainUsed && inCatalogue !== null;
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
