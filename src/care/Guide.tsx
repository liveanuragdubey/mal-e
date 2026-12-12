// The `guide` slot: nine topics with their why, pests, toxicity and Report a mistake (R-12, R-13, R-16, R-17).
import { useState, type ReactNode } from 'react';
import { track } from '../analytics/core';
import { AI_GUIDE_NOTE, getPlant, guidePlant, isStub, seasonFor, type CatalogPlant, type ToxicLevel } from '../catalog/core';
import { paths } from '../data/core/paths';
import { useDoc, useServices } from '../data/core/services';
import type { PlantEntry, Zone } from '../domain/types';
import { Badge, Button, Card, Field, Form, Select, Sheet, TextArea, useToast } from '../ui';
import { reportGuide } from './actions';
import { waterGapDays } from './engine';
import { SAFETY_LINE } from './safety';
import './care.css';

export type TopicKey = 'light' | 'soil' | 'aeration' | 'water' | 'fertiliser' | 'pruning' | 'repotting' | 'propagation' | 'support';

/** The nine topics in the schema's order, with plain titles. */
export const GUIDE_TOPICS: { key: TopicKey; title: string }[] = [
  { key: 'light', title: 'Sunlight' },
  { key: 'soil', title: 'Soil mix' },
  { key: 'aeration', title: 'Air and drainage' },
  { key: 'water', title: 'Watering' },
  { key: 'fertiliser', title: 'Feeding' },
  { key: 'pruning', title: 'Pruning' },
  { key: 'repotting', title: 'Repotting' },
  { key: 'propagation', title: 'New plants and grafting' },
  { key: 'support', title: 'Support and tying' },
];

const REPORT_TOPICS = [
  ...GUIDE_TOPICS.map((t) => ({ value: t.key as string, label: t.title })),
  { value: 'pests', label: 'Pests' },
  { value: 'toxicity', label: 'Toxicity' },
  { value: 'other', label: 'Something else' },
];

const TOX_RANK: Record<ToxicLevel, number> = { 'no-known': 0, caution: 1, toxic: 2 };
export const TOX_LABEL: Record<ToxicLevel, string> = { toxic: 'Toxic', caution: 'Keep out of reach', 'no-known': 'No known toxicity' };

/** The stricter of the two levels: one badge for the plant. */
export function toxicLevel(t: CatalogPlant['toxicity']): ToxicLevel {
  return TOX_RANK[t.pets] >= TOX_RANK[t.children] ? t.pets : t.children;
}

const SEASON_WORD = { summer: 'summer', monsoon: 'the monsoon', autumn: 'autumn', winter: 'winter' } as const;
const DEFAULT_ZONE: Zone = 'north-plains';

function WaterExtra({ plant, entry, zone, cityName, now }: { plant: CatalogPlant; entry: PlantEntry | null; zone: Zone; cityName: string | null; now: number }) {
  const gap = waterGapDays(entry, plant, zone, now);
  const season = SEASON_WORD[seasonFor(zone, now)];
  const where = cityName ? ` in ${cityName}` : '';
  return (
    <>
      <p className="care-fact" data-testid="guide-water-gap">
        This is {season}{where}: about every {gap === 1 ? 'day' : `${gap} days`}
        {entry ? ' for this plant' : ''}. Check the soil before each one.
      </p>
      <p>
        <b>Too much:</b> {plant.water.overSigns}
      </p>
      <p>
        <b>Too little:</b> {plant.water.underSigns}
      </p>
    </>
  );
}

function TopicCard({ title, open, onToggle, children, testId }: { title: string; open: boolean; onToggle: () => void; children: ReactNode; testId: string }) {
  return (
    <Card className="care-topic" data-testid={testId}>
      <button type="button" className="care-topic__head" aria-expanded={open} onClick={onToggle} data-testid={`${testId}-open`}>
        <span>{title}</span>
        <span className="care-topic__chev" aria-hidden="true">
          ›
        </span>
      </button>
      <div className="care-topic__body" hidden={!open}>
        {children}
      </div>
    </Card>
  );
}

function ReportSheet({ open, onClose, plant, start }: { open: boolean; onClose: () => void; plant: CatalogPlant; start: string }) {
  const services = useServices();
  const toast = useToast();
  const [topic, setTopic] = useState(start);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = REPORT_TOPICS.find((t) => t.value === topic)?.label ?? topic;

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // the event carries the topic key; the report's reason carries its title
      await reportGuide(services, plant.id, topic, text, label);
      setText('');
      onClose();
      toast.show('Thanks. The report is in, and someone will look at it.');
    } catch {
      setError('The report did not go through. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Report a mistake" testId="sheet-report-guide">
      <Form onSubmit={() => void send()}>
        <Field label="Which part">
          <Select options={REPORT_TOPICS} value={topic} onChange={(e) => setTopic(e.currentTarget.value)} data-testid="input-report-topic" />
        </Field>
        <Field label="What looks wrong" hint="A line or two is enough." error={error}>
          <TextArea value={text} onChange={(e) => setText(e.currentTarget.value)} rows={3} maxLength={1000} data-testid="input-report-text" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-send-report">
          Send report
        </Button>
      </Form>
    </Sheet>
  );
}

/**
 * The care guide for a catalogue plant; with an entry, the watering gap includes that plant's own
 * adjustment. With no catalogId it shows the entry's own AI-written guide (a plant Photo help named
 * that the catalogue does not hold), under a note that nobody has checked it.
 */
export function Guide({ catalogId, entryId }: { catalogId: string | null; entryId?: string }) {
  const services = useServices();
  const { uid, profile, clock } = services;
  const { doc: entry } = useDoc<PlantEntry>(uid && entryId ? `${paths.plants(uid)}/${entryId}` : null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [report, setReport] = useState<string | null>(null);

  const own = catalogId ? null : guidePlant(entry);
  // No catalogue plant and no guide of its own (or the entry is still loading): nothing to show.
  if (!catalogId && !own) return null;
  const found = catalogId ? getPlant(catalogId) : own;
  if (!found || isStub(found)) {
    return (
      <Card data-testid="guide-missing">
        <p className="care-h">The guide is still growing</p>
        <p className="care-why">This plant's care guide is not written yet. Water when the top 2 cm of soil is dry and keep it in the light it came from.</p>
      </Card>
    );
  }
  const plant = found;
  const zone = profile?.city?.zone ?? DEFAULT_ZONE;
  const now = clock.now();
  const tox = toxicLevel(plant.toxicity);
  const zoneNote = plant.zoneNotes?.[zone];

  const toggle = (key: string) => {
    const next = !open[key];
    setOpen((o) => ({ ...o, [key]: next }));
    if (next) track('guide_opened', { topic: key });
  };

  const startReport = (key: string) => setReport(key);

  return (
    <section className="care-guide" data-testid="guide" aria-label="Care guide">
      {own ? (
        <Card className="care-ai" data-testid="guide-ai-note">
          <p className="care-h">Care guide by AI</p>
          <p className="care-why">{AI_GUIDE_NOTE}</p>
        </Card>
      ) : null}
      {GUIDE_TOPICS.map(({ key, title }) => {
        const t = plant[key];
        return (
          <TopicCard key={key} title={title} open={!!open[key]} onToggle={() => toggle(key)} testId={`guide-topic-${key}`}>
            <p>{t.text}</p>
            {key === 'water' ? <WaterExtra plant={plant} entry={entry} zone={zone} cityName={profile?.city?.name ?? null} now={now} /> : null}
            {key === 'soil' ? <p className="care-fact">Mix: {plant.soil.mix}</p> : null}
            <p className="care-why" data-testid="guide-why">
              <b>Why:</b> {t.why}
            </p>
          </TopicCard>
        );
      })}

      <TopicCard title="Pests" open={!!open.pests} onToggle={() => toggle('pests')} testId="guide-topic-pests">
        <p>{plant.pests.text}</p>
        {plant.pests.chemical ? (
          <p className="care-safety" data-testid="guide-safety">
            {SAFETY_LINE}
          </p>
        ) : null}
      </TopicCard>

      {zoneNote ? (
        <Card data-testid="guide-zone-note">
          <p className="care-h">Where you live</p>
          <p className="care-why">{zoneNote}</p>
        </Card>
      ) : null}

      <Card className="care-tox" data-testid="guide-toxicity">
        <div className="care-tox__head">
          <span className="care-tox__title">Pets and children</span>
          <span data-testid="guide-tox-badge">
            <Badge tone={tox === 'toxic' ? 'pink' : tox === 'caution' ? 'sun' : 'leaf'}>{TOX_LABEL[tox]}</Badge>
          </span>
        </div>
        <p>
          Pets: {TOX_LABEL[plant.toxicity.pets]}. Children: {TOX_LABEL[plant.toxicity.children]}.
        </p>
        <p className="care-why">{plant.toxicity.text}</p>
      </Card>

      {/* Reports go to the admin about a catalogue guide; an AI-written one belongs to this plant alone. */}
      {own ? null : (
        <Button onClick={() => startReport('other')} data-testid="act-report-guide">
          Report a mistake
        </Button>
      )}
      {report !== null && !own ? <ReportSheet open onClose={() => setReport(null)} plant={plant} start={report} /> : null}
    </section>
  );
}
