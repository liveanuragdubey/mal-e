// Counts tab: the few numbers that say whether the pilot works, the photo help state with Clear, the
// 60-day cleanup of daily photo counts for every member, the cleanup of answered requests and closed
// reports (s39), and the 12-month cleanup of enquiries and referral taps (s53). Counts only: never a
// person's plants, photos or location.
import { useEffect, useState } from 'react';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import { epochDay } from '../domain/dates';
import type { Stats, VisionState } from '../domain/types';
import { Button, Card, ConfirmDialog, Spinner, formatDay, useToast } from '../ui';
import {
  ANSWERED_KEEP_DAYS,
  clearLeftDays,
  clearOldAnswered,
  clearOldMeters,
  clearOldReferrals,
  clearVisionPause,
  METER_KEEP_DAYS,
  referralsToast,
  meterOwners,
  sumStats,
} from './actions';

const REASON: Record<'credits' | 'key', { what: string; todo: string }> = {
  credits: {
    what: 'credits used up',
    todo: 'Check the AI service’s plan or credits (Gemini in Google AI Studio), or wait for them to renew. Then press Clear.',
  },
  key: {
    what: 'the key was refused',
    todo: 'Check GEMINI_API_KEY in the project’s settings on Vercel, then press Clear.',
  },
};

function Figure({ label, value, testId }: { label: string; value: number | null; testId: string }) {
  return (
    <div className="adm-fig" data-testid={testId}>
      <span className="adm-fig__n">{value === null ? '–' : value}</span>
      <span className="adm-fig__l">{label}</span>
    </div>
  );
}

export function CountsPanel() {
  const services = useServices();
  const { store, clock } = services;
  const toast = useToast();
  const now = clock.now();
  const { rows: stats, loading } = useCol<Stats>(paths.stats);
  const { doc: meter } = useDoc<{ count: number }>(paths.meterAllDay(epochDay(now)));
  const { doc: vision } = useDoc<VisionState>(paths.appStateVision);
  const [members, setMembers] = useState<number | null>(null);
  const [busy, setBusy] = useState<'vision' | 'meters' | 'answered' | 'referrals' | null>(null);
  const [askAnswered, setAskAnswered] = useState(false);
  const [askReferrals, setAskReferrals] = useState(false);

  useEffect(() => {
    let live = true;
    store.count(paths.members).then(
      (n) => live && setMembers(n),
      () => live && setMembers(null),
    );
    return () => {
      live = false;
    };
  }, [store]);

  const t = sumStats(stats, now);

  async function clearVision() {
    setBusy('vision');
    try {
      await clearVisionPause(services);
      toast.show('Photo help is on again');
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function clearMeters() {
    setBusy('meters');
    try {
      const owners = await meterOwners(services);
      const n = await clearOldMeters(services, owners.uids);
      const gone = await clearLeftDays(services);
      const what = n === 1 ? '1 old day' : `${n} old days`;
      const people = owners.uids.length === 1 ? '1 person' : `${owners.uids.length} people`;
      const gap =
        owners.missing === 0
          ? ''
          : `. ${owners.missing === 1 ? '1 member' : `${owners.missing} members`} joined before the app kept their id, so their counts were not checked`;
      const left = gone === 0 ? '' : `. Cleared the counts of ${gone === 1 ? '1 deleted account' : `${gone} deleted accounts`}`;
      toast.show(`${n === 0 ? `Nothing older than ${METER_KEEP_DAYS} days` : `Cleared ${what}`} for the group total and ${people}${gap}${left}`);
    } catch {
      toast.show('The cleanup stopped part way. Try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function clearAnswered() {
    setAskAnswered(false);
    setBusy('answered');
    try {
      const { requests, reports } = await clearOldAnswered(services);
      const parts = [requests === 1 ? '1 request' : `${requests} requests`, reports === 1 ? '1 report' : `${reports} reports`];
      toast.show(requests + reports === 0 ? `Nothing answered more than ${ANSWERED_KEEP_DAYS} days ago` : `Cleared ${parts.join(' and ')}`);
    } catch {
      toast.show('The cleanup stopped part way. Try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function clearReferrals() {
    setAskReferrals(false);
    setBusy('referrals');
    try {
      const { enquiries, taps } = await clearOldReferrals(services);
      toast.show(referralsToast(enquiries, taps));
    } catch {
      toast.show('The cleanup stopped part way. Try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  const paused = vision?.paused ?? null;
  return (
    <section className="adm-panel" data-testid="admin-counts">
      <Card className="adm-card">
        <h2 className="adm-h2">People</h2>
        <div className="adm-figs">
          <Figure label="members" value={members} testId="count-members" />
          <Figure label="active in the last 7 days" value={loading ? null : t.active7} testId="count-active" />
        </div>
      </Card>
      <Card className="adm-card">
        <h2 className="adm-h2">Plants</h2>
        <div className="adm-figs">
          <Figure label="have" value={loading ? null : t.have} testId="count-have" />
          <Figure label="planned" value={loading ? null : t.planned} testId="count-planned" />
          <Figure label="gone" value={loading ? null : t.gone} testId="count-gone" />
        </div>
      </Card>
      <Card className="adm-card" data-testid="vision-state">
        <h2 className="adm-h2">Photo help</h2>
        <div className="adm-figs">
          <Figure label="photo checks today" value={meter?.count ?? 0} testId="count-photos" />
        </div>
        {paused ? (
          <>
            <p className="adm-lead" data-testid="vision-paused-line">
              Photo help paused since {formatDay(vision!.at)}: {REASON[paused].what}
            </p>
            <p className="adm-text">{REASON[paused].todo}</p>
            <Button variant="main" disabled={busy !== null} busy={busy === 'vision'} onClick={() => void clearVision()} data-testid="act-clear-vision">
              Clear
            </Button>
          </>
        ) : (
          <p className="adm-text" data-testid="vision-ok">
            Photo help is working.
          </p>
        )}
      </Card>
      <Card className="adm-card">
        <h2 className="adm-h2">Daily photo counts</h2>
        <p className="adm-text">
          The app promises to keep daily photo counts for 60 days. Clear the older ones once a month. This checks every member, and clears the
          counts of anyone who deleted their account.
        </p>
        {busy === 'meters' ? <Spinner /> : null}
        <Button variant="outline" disabled={busy !== null} onClick={() => void clearMeters()} data-testid="act-clear-counts">
          Clear counts older than 60 days
        </Button>
      </Card>
      <Card className="adm-card">
        <h2 className="adm-h2">Answered requests and reports</h2>
        <p className="adm-text">
          The app keeps a plant request, with its photo, and a mistake report until you clear it. Clear them one by one on the Requests and Reports tabs, or all the old ones here.
        </p>
        {busy === 'answered' ? <Spinner /> : null}
        <Button variant="outline" disabled={busy !== null} onClick={() => setAskAnswered(true)} data-testid="act-clear-answered">
          Clear answered items older than 60 days
        </Button>
        <ConfirmDialog
          open={askAnswered}
          title="Clear old answered items?"
          body="Requests you answered more than 60 days ago are deleted with their photos. Closed reports made more than 60 days ago are deleted too. This cannot be undone."
          confirmLabel="Clear"
          danger
          onCancel={() => setAskAnswered(false)}
          onConfirm={() => void clearAnswered()}
        />
      </Card>
      <Card className="adm-card">
        <h2 className="adm-h2">Enquiries and referral taps</h2>
        <p className="adm-text">
          Every member agreed that enquiries and referral taps are kept 12 months. Clear the older ones once a month. This clears them for every member,
          taps on the posts of deleted accounts included.
        </p>
        {busy === 'referrals' ? <Spinner /> : null}
        <Button variant="outline" disabled={busy !== null} onClick={() => setAskReferrals(true)} data-testid="act-clear-referrals">
          Clear enquiries and taps older than 12 months
        </Button>
        <ConfirmDialog
          open={askReferrals}
          title="Clear old enquiries and taps?"
          body="Enquiries and referral taps made more than 12 months ago are deleted for every member. Sellers and referrers stop seeing them. This cannot be undone."
          confirmLabel="Clear"
          danger
          onCancel={() => setAskReferrals(false)}
          onConfirm={() => void clearReferrals()}
        />
      </Card>
    </section>
  );
}
