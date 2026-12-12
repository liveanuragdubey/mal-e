// Settings at /settings (R-11, R-17, R-18, R-32, R-33, R-54): profile, city, usage counts, privacy,
// export, delete (Reset demo in the demo), Feedback (and the admin's Feedback inbox), credits and
// licences, About, sign out and the version.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { searchCities, type CatalogCity } from '../catalog/core';
import { APP_NAME } from '../config/app';
import { resetDemo } from '../data/core/demo';
import { useServices } from '../data/core/services';
import type { Store } from '../data/core/store';
import { signOut } from '../onboarding';
import { Avatar, Button, Card, Field, Form, Screen, Sheet, TextArea, TextInput, TopBar, useToast } from '../ui';
import { changeCity, cityChangedText, reportAbout, setUsageCounts } from './actions';
import { CreditsList } from './Credits';
import { clearPendingDelete, CONNECTION_TEXT, DELETE_STEPS, deleteEverything, FINISH_TITLE, pendingDeleteFor, shouldFinishNow, type DeleteOutcome } from './deleteAll';
import { buildExport, downloadExport, ExportNeedsConnection } from './export';
import { APP_VERSION } from './version';
import './settings.css';

export const GUIDANCE_LINE = 'The care guides are general guidance for a typical home. If something looks wrong for your plant, tell us.';

function withDemo(path: string, demo: boolean): string {
  return demo ? `${path}?demo=1` : path;
}

function canClear(store: Store): store is Store & { clear: () => Promise<void> } {
  return typeof (store as { clear?: unknown }).clear === 'function';
}

export function SettingsScreen() {
  const services = useServices();
  const { profile, auth, demo } = services;
  const user = auth.user();
  const toast = useToast();
  const name = profile?.displayName || user?.displayName || 'You';
  // Back from signing in again to delete: the delete sheet opens in its finish mode.
  const [finishing, setFinishing] = useState(() => !demo && pendingDeleteFor(services.uid ?? user?.uid) !== null);

  const [sheet, setSheet] = useState<null | 'city' | 'delete' | 'credits' | 'report' | 'reset'>(finishing ? 'delete' : null);
  const [cityMsg, setCityMsg] = useState<string | null>(null);
  const [usage, setUsage] = useState<boolean | null>(null);
  const [usageBusy, setUsageBusy] = useState(false);
  const [usageErr, setUsageErr] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const usageOn = usage ?? profile?.analyticsOn === true;

  async function toggleUsage(on: boolean) {
    setUsageBusy(true);
    setUsageErr(null);
    try {
      await setUsageCounts(services, on);
      setUsage(on);
    } catch {
      setUsageErr('Could not save that. Check the connection and try again.');
    } finally {
      setUsageBusy(false);
    }
  }

  async function doExport() {
    setExporting(true);
    setExportMsg(null);
    try {
      const now = services.clock.now();
      const data = await buildExport(services);
      downloadExport(data, now);
      setExportMsg(
        data.skipped.length
          ? `Saved a partial file. These parts could not be read: ${data.skipped.join(', ')}. Try again later for a full file.`
          : 'Downloaded. The file holds everything that is yours, photos included.',
      );
    } catch (e) {
      setExportMsg(
        e instanceof ExportNeedsConnection ? e.message : 'Could not build the file. Check the connection and try again.',
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <Screen name="settings">
      <TopBar title="Settings" />
      <div className="ui-body st-list">
        <Card className="st-row" data-testid="settings-profile">
          <Avatar name={name} url={profile?.photoUrl ?? user?.photoUrl} />
          <div className="st-row__main">
            <span className="st-row__label" data-testid="settings-name">
              {name}
            </span>
            <span className="st-row__hint">{demo ? 'Demo garden' : 'Name and picture from your Google account'}</span>
          </div>
        </Card>

        <Card className="st-section" data-testid="settings-city">
          <div className="st-row">
            <div className="st-row__main">
              <span className="st-row__label">City</span>
              <span className="st-row__hint" data-testid="settings-city-name">
                {profile?.city ? `${profile.city.name}, ${profile.city.state}` : 'Not set yet'}
              </span>
            </div>
            <Button onClick={() => setSheet('city')} data-testid="act-change-city">
              Change
            </Button>
          </div>
          {cityMsg ? (
            <p className="st-ok" role="status" data-testid="city-saved">
              {cityMsg}
            </p>
          ) : null}
        </Card>

        <Card className="st-section" data-testid="settings-usage">
          <div className="st-row">
            <div className="st-row__main">
              <label className="st-row__label" htmlFor="st-usage">
                Share usage counts
              </label>
              <span className="st-row__hint">
                {demo
                  ? 'The demo never sends usage counts.'
                  : 'Which screens get used and what gets added, with no name, e-mail or photo. Helps decide what to fix next.'}
              </span>
            </div>
            <span className="st-switch">
              <input
                id="st-usage"
                type="checkbox"
                role="switch"
                checked={usageOn}
                aria-checked={usageOn}
                disabled={demo || usageBusy || !profile}
                onChange={(e) => void toggleUsage(e.target.checked)}
                data-testid="act-toggle-usage"
              />
              <span className="st-switch__track" aria-hidden="true" />
              <span className="st-switch__knob" aria-hidden="true" />
            </span>
          </div>
          {usageErr ? <p className="st-error">{usageErr}</p> : null}
        </Card>

        <Card className="st-section" data-testid="settings-data">
          <h2 className="st-section__title">Your data</h2>
          <p className="st-note">
            What is collected, where it lives and who sees it.{' '}
            <Link className="st-link" to={withDemo('/privacy', demo)} data-testid="act-open-privacy">
              Privacy
            </Link>
          </p>
          <div className="st-actions">
            <Button variant="outline" block busy={exporting} disabled={exporting} onClick={() => void doExport()} data-testid="act-export-data">
              Export my data
            </Button>
            {exportMsg ? (
              <p className="st-fine" role="status" data-testid="export-msg">
                {exportMsg}
              </p>
            ) : null}
            {demo ? (
              <Button variant="danger" block onClick={() => setSheet('reset')} data-testid="act-reset-demo">
                Reset demo
              </Button>
            ) : (
              <Button variant="danger" block onClick={() => setSheet('delete')} data-testid="act-delete-account">
                Delete my account
              </Button>
            )}
          </div>
        </Card>

        <Card className="st-section" data-testid="settings-feedback">
          <div className="st-row">
            <div className="st-row__main">
              <span className="st-row__label">Feedback</span>
              <span className="st-row__hint">Ideas, problems, anything.</span>
            </div>
            <Link className="ui-btn ui-btn--outline" to={withDemo('/feedback', demo)} data-testid="act-open-feedback">
              Write
            </Link>
          </div>
          {services.isAdmin ? (
            <div className="st-row" data-testid="settings-inbox">
              <div className="st-row__main">
                <span className="st-row__label">Feedback inbox</span>
                <span className="st-row__hint">Every message people have sent.</span>
              </div>
              <Link className="ui-btn ui-btn--outline" to={withDemo('/feedback/inbox', demo)} data-testid="act-open-inbox">
                Open
              </Link>
            </div>
          ) : null}
        </Card>

        <Card className="st-section" data-testid="settings-about">
          <h2 className="st-section__title">About</h2>
          <div className="st-about" data-testid="about-guidance">
            <p className="st-note">{GUIDANCE_LINE}</p>
            <button type="button" className="st-link" onClick={() => setSheet('report')} data-testid="act-report-mistake">
              Report a mistake
            </button>
          </div>
          <button type="button" className="st-link" onClick={() => setSheet('credits')} data-testid="act-open-credits">
            Credits and licences
          </button>
        </Card>

        {demo ? null : (
          <Button variant="outline" block onClick={() => void signOut(auth)} data-testid="act-sign-out">
            Sign out
          </Button>
        )}

        <p className="st-version" data-testid="settings-version">
          {APP_NAME} version {APP_VERSION}
        </p>
      </div>

      <CitySheet
        open={sheet === 'city'}
        onClose={() => setSheet(null)}
        onSaved={(text) => {
          setSheet(null);
          setCityMsg(text);
          toast.show(text);
        }}
      />
      <ReportSheet
        open={sheet === 'report'}
        onClose={() => setSheet(null)}
        onSent={() => {
          setSheet(null);
          toast.show('Thanks. The admin will take a look.');
        }}
      />
      <Sheet open={sheet === 'credits'} onClose={() => setSheet(null)} title="Credits and licences" testId="credits-sheet">
        <CreditsList />
      </Sheet>
      {demo ? (
        <ResetDemoSheet open={sheet === 'reset'} onClose={() => setSheet(null)} onDone={() => toast.show('Demo reset. Fresh soil, same plants.')} />
      ) : (
        <DeleteSheet
          open={sheet === 'delete'}
          finish={finishing}
          onClose={() => setSheet(null)}
          onKeep={() => {
            clearPendingDelete();
            setFinishing(false);
            setSheet(null);
          }}
        />
      )}
    </Screen>
  );
}

function CitySheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (text: string) => void }) {
  const services = useServices();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<CatalogCity | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const results = useMemo(() => searchCities(q, 6), [q]);

  async function submit() {
    const c = picked ?? results[0];
    if (!c) {
      setMsg(q.trim() ? 'No city by that name yet. Try a nearby big city.' : 'Type your city, then pick it from the list.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const city = await changeCity(services, c);
      setQ('');
      setPicked(null);
      onSaved(cityChangedText(city));
    } catch {
      setMsg('Could not save the city. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Change city" testId="city-sheet">
      <Form onSubmit={() => void submit()} role="search" data-testid="city-form">
        <Field label="Search for your city" error={msg}>
          <TextInput
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPicked(null);
            }}
            autoComplete="off"
            enterKeyHint="search"
            data-testid="city-search"
          />
        </Field>
        {results.length ? (
          <ul className="st-cities" data-testid="city-results">
            {results.map((c) => (
              <li key={c.id}>
                <button type="button" className="st-city" aria-pressed={picked?.id === c.id} onClick={() => setPicked(c)} data-testid={`city-${c.id}`}>
                  <span className="st-city__name">{c.name}</span>
                  <span className="st-city__state">{c.state}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <Button type="submit" variant="main" block busy={busy} disabled={busy || (!picked && !results.length)} data-testid="act-save-city">
          {picked ? `Use ${picked.name}` : 'Save city'}
        </Button>
      </Form>
    </Sheet>
  );
}

function ReportSheet({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent: () => void }) {
  const services = useServices();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function send() {
    if (!text.trim()) {
      setMsg('Say what looks wrong, in a line or two.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await reportAbout(services, text);
      setText('');
      onSent();
    } catch {
      setMsg('Could not send it. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Report a mistake" testId="report-sheet">
      <Form onSubmit={() => void send()} data-testid="report-form">
        <Field label="What looks wrong?" hint="Name the plant and the advice, if you can." error={msg}>
          <TextArea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} data-testid="report-text" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} disabled={busy} data-testid="act-send-report">
          Send
        </Button>
      </Form>
    </Sheet>
  );
}

function ResetDemoSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { store, clock } = useServices();
  const [busy, setBusy] = useState(false);
  async function reset() {
    if (!canClear(store)) return;
    setBusy(true);
    try {
      await resetDemo(store, clock.now());
      onClose();
      onDone();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Reset demo" testId="reset-sheet">
      <p className="st-note">This puts the demo garden back as it started. Anything you added in the demo goes.</p>
      <Button variant="main" block busy={busy} disabled={busy} onClick={() => void reset()} data-testid="act-confirm-reset">
        Reset demo
      </Button>
    </Sheet>
  );
}

function DeleteSheet({ open, finish, onClose, onKeep }: { open: boolean; finish: boolean; onClose: () => void; onKeep: () => void }) {
  const services = useServices();
  const [word, setWord] = useState('');
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [reauth, setReauth] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<DeleteOutcome | null>(null);
  const started = useRef(false);
  const ready = finish || word.trim() === 'DELETE';

  async function run() {
    if (!ready || running) return;
    started.current = true;
    setRunning(true);
    setOutcome(null);
    setReauth(null);
    const result = await deleteEverything(services, (p) => {
      if (p.kind === 'step') {
        setStep(p.label);
        setReauth(null);
      } else setReauth(p.text);
    });
    setOutcome(result);
    setRunning(false);
  }

  // Back from signing in again: finish at once while the sign-in is fresh.
  useEffect(() => {
    if (!finish) return;
    let live = true;
    void shouldFinishNow(services, services.uid ?? services.auth.user()?.uid ?? null).then((now) => {
      if (live && now && !started.current) void run();
    });
    return () => {
      live = false;
    };
  }, [finish]); // once per finish mode

  const failed = outcome && !outcome.ok ? outcome : null;
  const nothingDeleted = failed?.reason === 'sign-in' && failed.left.length === DELETE_STEPS.length;

  return (
    <Sheet open={open} onClose={running ? () => undefined : onClose} title={finish ? FINISH_TITLE : 'Delete my account'} testId="delete-sheet">
      {outcome?.ok ? (
        <p className="st-ok" role="status" data-testid="delete-done">
          Everything is deleted and you are signed out. Thanks for looking after your plants with us.
        </p>
      ) : (
        <Form onSubmit={() => void run()} data-testid="delete-form">
          {finish ? (
            <p className="st-note" data-testid="delete-finish-note">
              You asked to delete your account and signed in again. Finish now to delete your garden, photos, requests, reports and
              counts, then your sign-in record. It cannot be undone.
            </p>
          ) : (
            <>
              <p className="st-note">
                This deletes your garden, photos, posts with their comments and likes, comments, likes, listings, seller profile,
                enquiries, requests, reports and counts, then your sign-in record. It cannot be undone. Export your data first if you
                want a copy. You will be asked to sign in once more first.
              </p>
              <Field label="Type DELETE to confirm">
                <TextInput
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  enterKeyHint="go"
                  disabled={running}
                  data-testid="delete-word"
                />
              </Field>
            </>
          )}
          {running && step && !reauth ? (
            <p className="st-fine" role="status" data-testid="delete-step">
              Deleting: {step}
            </p>
          ) : null}
          {running && reauth ? (
            <p className="st-note" role="status" data-testid="delete-reauth">
              {reauth}
            </p>
          ) : null}
          {failed && failed.reason === 'other-account' ? (
            <p className="st-error" role="alert" data-testid="delete-failed">
              That was a different account. Sign in with the account you are deleting.
            </p>
          ) : failed && nothingDeleted ? (
            <p className="st-error" role="alert" data-testid="delete-failed">
              The sign-in did not finish, so nothing was deleted. Try again when you are ready.
            </p>
          ) : failed && failed.reason === 'connection' ? (
            <div className="st-section" role="alert" data-testid="delete-failed">
              <p className="st-error" data-testid="delete-offline">
                {CONNECTION_TEXT}
              </p>
              <p className="st-fine">Still left:</p>
              <ul className="st-steps" data-testid="delete-left">
                {failed.left.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ) : failed ? (
            <div className="st-section" role="alert" data-testid="delete-failed">
              <p className="st-error">It stopped part-way. Nothing is lost by trying again; it picks up where it stopped. Still left:</p>
              <ul className="st-steps" data-testid="delete-left">
                {failed.left.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <Button type="submit" variant="danger" block busy={running} disabled={!ready || running} data-testid={finish ? 'act-finish-delete' : 'act-confirm-delete'}>
            {failed ? 'Try again' : finish ? FINISH_TITLE : 'Delete everything'}
          </Button>
          {finish && !running ? (
            <Button variant="outline" block onClick={onKeep} data-testid="act-keep-account">
              Keep my account
            </Button>
          ) : null}
        </Form>
      )}
    </Sheet>
  );
}
