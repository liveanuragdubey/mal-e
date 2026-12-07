// Photo help at /photo: "What plant is this?" and "What is wrong with my plant?". The address keeps the
// task, the chosen plant and the open result (`?view=result` or `?record=<id>`), so a reload keeps the screen.
import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getPlant, seasonFor } from '../catalog/core';
import { LIMITS } from '../config/app';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import { epochDay } from '../domain/dates';
import type { HealthRecord, PlantEntry, VisionState } from '../domain/types';
import { namesOf } from '../garden/shared';
import { Button, Card, ConfirmDialog, Field, Form, HeaderBand, PhotoPicker, PlantThumb, Screen, Select, Spinner, TextArea, formatDay, photoErrorText, useToast } from '../ui';
import { askVision, isLive, VisionError, type VisionContext, type VisionDeps, type VisionTask } from './client';
import { isIdentify, loadCurrent, recordTitle, removeHealth, saveHealth, storeCurrent, type Current } from './records';
import { DiagnoseView, IdentifyView, SampleNote, demoPath } from './Results';
import {
  DIAGNOSE_TIP,
  IDENTIFY_TIP,
  LIMIT_ALL_TEXT,
  NOTE_HINT,
  PAUSED_REASON,
  PAUSED_TEXT,
  REMOVE_BODY,
  REMOVE_BODY_NO_PHOTO,
  REMOVE_FAILED_TEXT,
  REMOVE_TITLE,
  REMOVED_TEXT,
  errorText,
} from './text';
import './vision.css';

export type PhotoHelpOptions = Omit<VisionDeps, 'services'>;

const NOT_IN_GARDEN = '';

function PausedCard({ reason, guideId, demo }: { reason: NonNullable<VisionState['paused']>; guideId: string | null; demo: boolean }) {
  return (
    <Card className="vis-paused" data-testid="vision-paused">
      <h2 className="vis-h2">Photo help is paused</h2>
      <p className="vis-lead">{PAUSED_REASON[reason]}</p>
      <p>{PAUSED_TEXT}</p>
      <div className="vis-links">
        <Link className="ui-btn ui-btn--main ui-btn--block" to={demoPath('/plants', demo)} data-testid="act-search-plants">
          Search in Plants
        </Link>
        {guideId ? (
          <Link className="ui-btn ui-btn--outline ui-btn--block" to={demoPath(`/plants/${guideId}`, demo)} data-testid="act-open-guide">
            Common problems in its guide
          </Link>
        ) : null}
      </div>
    </Card>
  );
}

/**
 * The last five results. A section of its own after the photo bar, so where the bar sits in the flow
 * (short, landscape screens) Take a photo comes straight after the task choice and the tip.
 */
function LastResults({ rows, demo, foot, style }: { rows: HealthRecord[]; demo: boolean; foot: boolean; style?: CSSProperties }) {
  if (!rows.length) return null;
  return (
    <section className={`ui-body vis-body vis-past${foot ? ' vis-foot' : ''}`} style={style} aria-label="Last results" data-testid="vision-last">
      <h2 className="vis-h2">Last results</h2>
      <ul className="vis-records">
        {rows.map((r) => (
          <li key={r.id}>
            <Link className="vis-record" to={demoPath(`/photo?record=${r.id}`, demo)} data-testid="vision-record">
              <PlantThumb thumb={r.thumb} size={44} seed={r.id} />
              <span className="vis-record__text">
                <span className="vis-record__title">{recordTitle(r)}</span>
                <span className="vis-record__meta">
                  {r.kind === 'identify' ? 'What plant' : 'Plant check'} · {formatDay(r.at)}
                  {r.mode === 'sample' ? ' · sample' : ''}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PhotoHelpScreen({ options }: { options?: PhotoHelpOptions } = {}) {
  const services = useServices();
  const { uid, demo, clock, profile } = services;
  const [params, setParams] = useSearchParams();
  const task: VisionTask = params.get('task') === 'diagnose' ? 'diagnose' : 'identify';
  const plantParam = params.get('plant') ?? NOT_IN_GARDEN;
  const recordId = params.get('record');
  const viewResult = params.get('view') === 'result';

  const deps: VisionDeps = useMemo(() => ({ services, ...options }), [services, options]);
  const live = isLive(deps);

  const [current, setCurrent] = useState<Current | null>(() => (viewResult ? loadCurrent() : null));
  const [blob, setBlob] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VisionError | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const toast = useToast();
  const runId = useRef(0);

  // The fixed photo bar's height, so the start screen pads its foot by exactly that much.
  const [barH, setBarH] = useState(0);
  const barObserver = useRef<ResizeObserver | null>(null);
  const barRef = useCallback((el: HTMLDivElement | null) => {
    barObserver.current?.disconnect();
    barObserver.current = null;
    if (!el) return;
    const measure = () => setBarH(Math.ceil(el.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      barObserver.current = ro;
    }
  }, []);

  const { rows: entries } = useCol<PlantEntry>(uid ? paths.plants(uid) : null);
  const garden = entries.filter((e) => e.status !== 'gone');
  const chosen = garden.find((e) => e.id === plantParam) ?? null;

  const { doc: visionState } = useDoc<VisionState>(live ? paths.appStateVision : null);
  const now = clock.now();
  const { doc: meter } = useDoc<{ count?: number }>(live && uid ? paths.meterDay(uid, epochDay(now)) : null);
  const { doc: record, loading: recordLoading } = useDoc<HealthRecord>(uid && recordId ? `${paths.health(uid)}/${recordId}` : null);
  const { rows: lastRows } = useCol<HealthRecord>(uid && !recordId && !viewResult ? paths.health(uid) : null, { orderBy: ['at', 'desc'], limit: 5 });

  const paused: NonNullable<VisionState['paused']> | null = error?.kind === 'paused' ? (error.reason ?? 'credits') : (visionState?.paused ?? null);

  const setQuery = (next: Record<string, string | null>, replace = false) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace });
  };

  const chooseTask = (t: VisionTask) => {
    setError(null);
    setQuery({ task: t === 'identify' ? null : t, view: null, record: null }, true);
  };

  const contextFor = (): VisionContext | undefined => {
    const city = profile?.city ?? null;
    const season = city ? seasonFor(city.zone, now) : undefined;
    if (task === 'identify') return city ? { city: city.name, season } : undefined;
    const ctx: VisionContext = { note };
    if (city) {
      ctx.city = city.name;
      ctx.season = season;
    }
    if (chosen) {
      const names = namesOf(chosen);
      ctx.plantName = names.english ?? names.name;
      if (names.botanical) ctx.botanical = names.botanical;
    }
    return ctx;
  };

  const run = async (file: Blob) => {
    const id = ++runId.current;
    setBlob(file);
    setBusy(true);
    setError(null);
    setSaveError(null);
    try {
      const answer = await askVision(task, file, contextFor(), deps);
      if (id !== runId.current) return;
      if (typeof answer.remaining === 'number') setRemaining(answer.remaining);
      const c: Current = { task, mode: answer.mode, result: answer.result, plantId: task === 'diagnose' ? (chosen?.id ?? null) : null, at: clock.now() };
      if (task === 'identify' && uid) {
        // The identify answer goes into Last results at once; its photo is not kept.
        try {
          const rec = await saveHealth(services, { plantId: null, kind: 'identify', mode: c.mode, result: c.result, at: c.at });
          c.recordId = rec.id;
        } catch {
          // The answer still shows; it just is not listed.
        }
      }
      storeCurrent(c);
      setCurrent(c);
      setQuery({ view: 'result', record: null });
    } catch (e) {
      if (id !== runId.current) return;
      setError(e instanceof VisionError ? e : new VisionError('no-answer', { cause: e }));
    } finally {
      if (id === runId.current) setBusy(false);
    }
  };

  const again = () => {
    storeCurrent(null);
    setCurrent(null);
    setError(null);
    setSaveError(null);
    setRemoveError(null);
    setQuery({ view: null, record: null });
  };

  // Removes the saved check on screen with its photo (s42), then goes back to the start screen.
  const removeCheck = async () => {
    if (!record || removeBusy) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await removeHealth(services, record);
      setConfirmRemove(false);
      toast.show(REMOVED_TEXT);
      again();
    } catch {
      setConfirmRemove(false);
      setRemoveError(REMOVE_FAILED_TEXT);
    } finally {
      setRemoveBusy(false);
    }
  };

  const save = async () => {
    if (!current || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const rec = await saveHealth(services, { plantId: current.plantId, kind: current.task, mode: current.mode, result: current.result, at: current.at, blob });
      const c = { ...current, recordId: rec.id };
      storeCurrent(c);
      setCurrent(c);
    } catch (e) {
      setSaveError(photoErrorText(e));
    } finally {
      setSaving(false);
    }
  };

  const band = <HeaderBand title="Photo help" line="One photo, one clear next step." />;

  // A saved result, opened from Last results or a plant's health list.
  if (recordId) {
    const plantEntry = record?.plantId ? (entries.find((e) => e.id === record.plantId) ?? null) : null;
    return (
      <Screen name="photo">
        {band}
        <div className="ui-body vis-body" data-testid="vision-result">
          {recordLoading ? (
            <Spinner />
          ) : !record ? (
            <Card>
              <p className="vis-lead">This result is no longer here.</p>
            </Card>
          ) : (
            <>
              <SampleNote mode={record.mode} />
              <p className="vis-meta">
                {record.kind === 'identify' ? 'What plant is this?' : 'What is wrong with my plant?'} · {formatDay(record.at)}
              </p>
              {record.thumb ? <img className="vis-photo" src={record.thumb} alt="The photo that was checked" width={120} height={120} /> : null}
              {isIdentify(record.result) ? (
                <IdentifyView result={record.result} demo={demo} />
              ) : (
                <DiagnoseView result={record.result} plantName={plantEntry ? namesOf(plantEntry).name : null} />
              )}
            </>
          )}
          {removeError ? (
            <p className="vis-error" role="alert" data-testid="vision-remove-error">
              {removeError}
            </p>
          ) : null}
          <Button block onClick={again} data-testid="act-check-another">
            Check another photo
          </Button>
          {record ? (
            <Button variant="danger" block busy={removeBusy} onClick={() => setConfirmRemove(true)} data-testid="act-remove-check">
              Remove this check
            </Button>
          ) : null}
        </div>
        <ConfirmDialog
          open={confirmRemove && record !== null}
          title={REMOVE_TITLE}
          body={record?.photoId ? REMOVE_BODY : REMOVE_BODY_NO_PHOTO}
          confirmLabel="Remove"
          danger
          onConfirm={() => void removeCheck()}
          onCancel={() => setConfirmRemove(false)}
        />
      </Screen>
    );
  }

  // The answer just given.
  if (viewResult && current) {
    const plantEntry = current.plantId ? (entries.find((e) => e.id === current.plantId) ?? null) : null;
    const plantName = plantEntry ? namesOf(plantEntry).name : null;
    const canSave = current.task === 'diagnose' && current.result.isPlant && uid !== null;
    return (
      <Screen name="photo">
        {band}
        <div className="ui-body vis-body" data-testid="vision-result">
          <SampleNote mode={current.mode} />
          {isIdentify(current.result) ? (
            <IdentifyView result={current.result} demo={demo} />
          ) : (
            <DiagnoseView result={current.result} plantName={plantName} />
          )}
          {canSave ? (
            current.recordId ? (
              <p className="vis-saved" role="status" data-testid="vision-saved">
                Saved{plantName ? ` to ${plantName}'s health log` : ' to your results'}.{' '}
                {plantEntry ? <Link to={demoPath(`/garden/plant/${plantEntry.id}`, demo)}>Open the plant</Link> : null}
              </p>
            ) : (
              <Button variant="main" block busy={saving} onClick={() => void save()} data-testid={plantEntry ? 'act-save-health' : 'act-save-result'}>
                {plantEntry ? 'Save to this plant' : 'Save to my results'}
              </Button>
            )
          ) : null}
          {saveError ? (
            <p className="vis-error" role="alert">
              {saveError}
            </p>
          ) : null}
          <Button block onClick={again} data-testid="act-check-another">
            Check another photo
          </Button>
        </div>
      </Screen>
    );
  }

  const shown = error && error.kind !== 'paused' ? errorText(error) : null;
  const left = remaining ?? Math.max(0, LIMITS.photoPerUserDay - (meter?.count ?? 0));
  const guideId = chosen?.catalogId && getPlant(chosen.catalogId) ? chosen.catalogId : null;

  const barStyle = barH > 0 ? ({ '--vis-bar-h': `${barH}px` } as CSSProperties) : undefined;
  // The section that ends the page pads its foot by the fixed bar's height (tall screens only).
  const hasPast = uid !== null && lastRows.length > 0;
  const bodyFoot = !paused && !hasPast;

  return (
    <Screen name="photo">
      {band}
      <div className={`ui-body vis-body vis-start${paused ? '' : ' vis-body--bar'}${bodyFoot ? ' vis-foot' : ''}`} style={barStyle}>
        <div className="vis-choices" role="group" aria-label="What do you need?">
          <button type="button" className={`vis-choice${task === 'identify' ? ' vis-choice--on' : ''}`} aria-pressed={task === 'identify'} onClick={() => chooseTask('identify')} data-testid="act-identify-plant">
            What plant is this?
          </button>
          <button type="button" className={`vis-choice${task === 'diagnose' ? ' vis-choice--on' : ''}`} aria-pressed={task === 'diagnose'} onClick={() => chooseTask('diagnose')} data-testid="act-diagnose-plant">
            What is wrong with my plant?
          </button>
        </div>
        {live && uid ? (
          <p className="vis-left" data-testid="vision-left">
            {left} of {LIMITS.photoPerUserDay} photo checks left today
          </p>
        ) : null}

        {paused ? (
          <PausedCard reason={paused} guideId={task === 'diagnose' ? guideId : null} demo={demo} />
        ) : (
          <Card className="vis-ask">
            {task === 'diagnose' ? (
              <Form onSubmit={() => undefined}>
                <Field label="Which plant?">
                  <Select
                    value={chosen ? chosen.id : NOT_IN_GARDEN}
                    onChange={(e) => setQuery({ plant: e.currentTarget.value || null }, true)}
                    options={[...garden.map((e) => ({ value: e.id, label: namesOf(e).name })), { value: NOT_IN_GARDEN, label: 'Not in my garden' }]}
                    data-testid="input-vision-plant"
                  />
                </Field>
                <Field label="Anything to add? (optional)" hint={NOTE_HINT}>
                  <TextArea value={note} onChange={(e) => setNote(e.currentTarget.value)} rows={2} maxLength={500} enterKeyHint="done" data-testid="input-vision-note" />
                </Field>
              </Form>
            ) : null}
            <p className="vis-tip">{task === 'identify' ? IDENTIFY_TIP : DIAGNOSE_TIP}</p>
          </Card>
        )}
      </div>
      {paused ? null : (
        // On a tall screen the photo actions sit in a bar fixed above the tab bar, so Take a photo is always
        // in the lower half and never under the tab bar, whichever task is chosen; the last section pads its
        // foot by the bar's height. On a short screen (a phone turned sideways) a fixed bar and the tab bar
        // would leave too little room, so vision.css puts the bar in the flow here, between the tip and
        // the last results, where it covers nothing.
        <div ref={barRef} className="vis-bar ui-col-fixed" data-testid="vision-bar">
          {shown ? (
            <div className="vis-error" role="alert" data-testid="vision-error">
              <p>{shown.text}</p>
              {error?.kind === 'limit' && error.scope === 'all' ? <p>{LIMIT_ALL_TEXT}</p> : null}
              {shown.retry && blob ? (
                <Button onClick={() => void run(blob)} disabled={busy} data-testid="act-try-again">
                  Try again
                </Button>
              ) : null}
            </div>
          ) : null}
          {busy ? (
            <p className="vis-busy" role="status">
              <Spinner small label="Looking at your photo" /> Looking at your photo…
            </p>
          ) : null}
          <PhotoPicker onPick={(f) => void run(f)} disabled={busy} testId="plant-photo" />
        </div>
      )}
      {hasPast ? <LastResults rows={lastRows} demo={demo} foot={!paused} style={barStyle} /> : null}
    </Screen>
  );
}
