// The `gate` slot: wraps the app and shows the first-run steps in order, each skipped when done:
// signed in, a member (or an admin), consent given, city set. The demo goes straight in.
//
// Delete my account: once the membership is gone the invite step would follow, so while a delete runs,
// or while this phone holds a pending-delete marker for the person, the gate shows "Finish deleting
// your account" in its place. After a delete it says the account is gone before the Welcome step.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AUTH_EMAIL } from '../config/app';
import { paths } from '../data/core/paths';
import { useDoc, useServices, type Services } from '../data/core/services';
import {
  CONNECTION_TEXT,
  deleteEverything,
  deleteRunState,
  FINISH_TITLE,
  forgetDeleteOutcome,
  pendingDeleteFor,
  shouldFinishNow,
  subscribeDeleteRun,
} from '../settings/deleteAll';
import { Button, HeaderBand, Screen, Spinner } from '../ui';
import { reportSignInIfPending, signOut } from './actions';
import { CityStep, ConsentStep, InviteStep } from './Steps';
import { Welcome } from './Welcome';
import { readWhere } from './where';
import './onboarding.css';

export const FINISH_LINE =
  'Your garden and records are deleted. One thing is left: your sign-in record, with your Google name, email and picture. Sign in once more to remove it.';
export const DELETED_LINE = 'Your account and everything in it are deleted. Thanks for looking after your plants with us.';

function useDeleteRun() {
  return useSyncExternalStore(subscribeDeleteRun, deleteRunState, deleteRunState);
}

/** In place of the invite step when the membership went with a delete that has not finished. */
export function FinishDeleteStep({ services }: { services: Services }) {
  const run = useDeleteRun();
  const started = useRef(false);
  const failed = !run.running && run.outcome && !run.outcome.ok ? run.outcome : null;

  function finish() {
    started.current = true;
    void deleteEverything(services);
  }

  // Back from signing in again: finish at once while the sign-in is fresh.
  useEffect(() => {
    let live = true;
    void shouldFinishNow(services, services.uid).then((now) => {
      if (live && now && !started.current && !deleteRunState().running) finish();
    });
    return () => {
      live = false;
    };
  }, []); // once per showing of the step

  const status = run.running
    ? run.progress?.kind === 'reauth'
      ? run.progress.text
      : `Deleting: ${run.progress?.label ?? 'starting'}`
    : null;

  return (
    <Screen name="finish-delete" className="onb">
      <HeaderBand title={FINISH_TITLE} line="One step left." menu={false} />
      <div className="onb-card">
        <p className="onb-p">{FINISH_LINE}</p>
        {status ? (
          <p className="onb-note" role="status" data-testid="finish-status">
            {status}
          </p>
        ) : null}
        {failed ? (
          <p className="onb-error" role="alert" data-testid="finish-failed">
            {failed.reason === 'other-account'
              ? 'That was a different account. Sign in with the account you are deleting.'
              : failed.reason === 'connection'
                ? CONNECTION_TEXT
                : 'That did not finish. Check the connection and try again.'}
          </p>
        ) : null}
        <Button variant="main" block busy={run.running} disabled={run.running} onClick={finish} data-testid="act-finish-delete">
          {failed ? 'Try again' : FINISH_TITLE}
        </Button>
        {run.running ? null : (
          <Button variant="plain" className="onb-small" onClick={() => void signOut(services.auth)} data-testid="act-sign-out">
            Sign out
          </Button>
        )}
      </div>
    </Screen>
  );
}

function DeletedScreen() {
  return (
    <Screen name="deleted" className="onb">
      <HeaderBand title="Account deleted" line="All gone, as promised." menu={false} />
      <div className="onb-card">
        <p className="onb-p" role="status" data-testid="deleted-done">
          {DELETED_LINE}
        </p>
        <Button variant="outline" block onClick={forgetDeleteOutcome} data-testid="act-open-welcome">
          Back to the start
        </Button>
      </div>
    </Screen>
  );
}

function Steps({ children }: { children?: ReactNode }) {
  const services = useServices();
  const { uid, isAdmin, profile, auth } = services;
  const member = useDoc<{ code: string; joinedAt: number }>(uid && !isAdmin ? paths.member(uid) : null);
  const run = useDeleteRun();
  const [joined, setJoined] = useState(false);
  const [consented, setConsented] = useState(false);
  const [citySet, setCitySet] = useState(false);
  const where = useMemo(readWhere, []);

  useEffect(() => {
    if (uid) reportSignInIfPending();
  }, [uid]);

  if (!uid) return <Welcome auth={auth} where={where} authEmail={AUTH_EMAIL} />;
  if (!isAdmin && !joined) {
    if (member.loading) {
      return (
        <Screen name="gate-loading" className="onb">
          <Spinner label="Opening" />
        </Screen>
      );
    }
    if (!member.doc) {
      if (run.running || pendingDeleteFor(uid)) return <FinishDeleteStep services={services} />;
      return <InviteStep services={services} onDone={() => setJoined(true)} />;
    }
  }
  // A delete removes the profile a moment before the membership: keep the app (and its progress) in view.
  if (run.running) return <>{children}</>;
  if (!profile?.consentAt && !consented) return <ConsentStep services={services} onDone={() => setConsented(true)} />;
  if (!profile?.city && !citySet) return <CityStep services={services} onDone={() => setCitySet(true)} />;
  return <>{children}</>;
}

export function Gate({ children }: { children?: ReactNode }) {
  const { demo, uid } = useServices();
  const run = useDeleteRun();
  if (demo) return <>{children}</>;
  if (!uid && run.outcome?.ok) return <DeletedScreen />;
  // Keyed by the person, so the step flags start fresh after a sign-out and a new sign-in.
  return <Steps key={uid ?? ''}>{children}</Steps>;
}
