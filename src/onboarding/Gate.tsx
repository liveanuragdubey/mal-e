// The `gate` slot: wraps the app and shows the first-run steps in order, each skipped when done:
// signed in, a member (or an admin), consent given, city set. The demo goes straight in.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AUTH_EMAIL } from '../config/app';
import { paths } from '../data/core/paths';
import { useDoc, useServices } from '../data/core/services';
import { Screen, Spinner } from '../ui';
import { reportSignInIfPending } from './actions';
import { CityStep, ConsentStep, InviteStep } from './Steps';
import { Welcome } from './Welcome';
import { readWhere } from './where';
import './onboarding.css';

function Steps({ children }: { children?: ReactNode }) {
  const services = useServices();
  const { uid, isAdmin, profile, auth } = services;
  const member = useDoc<{ code: string; joinedAt: number }>(uid && !isAdmin ? paths.member(uid) : null);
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
    if (!member.doc) return <InviteStep services={services} onDone={() => setJoined(true)} />;
  }
  if (!profile?.consentAt && !consented) return <ConsentStep services={services} onDone={() => setConsented(true)} />;
  if (!profile?.city && !citySet) return <CityStep services={services} onDone={() => setCitySet(true)} />;
  return <>{children}</>;
}

export function Gate({ children }: { children?: ReactNode }) {
  const { demo, uid } = useServices();
  if (demo) return <>{children}</>;
  // Keyed by the person, so the step flags start fresh after a sign-out and a new sign-in.
  return <Steps key={uid ?? ''}>{children}</Steps>;
}
