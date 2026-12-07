// Counts tab: the few numbers that say whether the pilot works, the photo help state with Clear, and
// the 60-day cleanup of daily photo counts. Counts only: never a person's plants, photos or location.
import { useEffect, useState } from 'react';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import { epochDay } from '../domain/dates';
import type { Stats, VisionState } from '../domain/types';
import { Button, Card, Spinner, formatDay, useToast } from '../ui';
import { clearOldMeters, clearVisionPause, meterOwners, sumStats } from './actions';

const REASON: Record<'credits' | 'key', { what: string; todo: string }> = {
  credits: {
    what: 'credits used up',
    todo: 'Top up the Claude API credits, or wait for next month’s credits. Then press Clear.',
  },
  key: {
    what: 'the key was refused',
    todo: 'Check ANTHROPIC_API_KEY in the project’s settings on Vercel, then press Clear.',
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
  const [busy, setBusy] = useState<'vision' | 'meters' | null>(null);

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
      const what = n === 1 ? '1 old day' : `${n} old days`;
      const scope = owners.complete ? '' : ' (checked the group total and people seen in requests and reports)';
      toast.show((n === 0 ? 'Nothing older than 60 days' : `Cleared ${what}`) + scope);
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
        <p className="adm-text">The app promises to keep daily photo counts for 60 days. Clear the older ones once a month.</p>
        {busy === 'meters' ? <Spinner /> : null}
        <Button variant="outline" disabled={busy !== null} onClick={() => void clearMeters()} data-testid="act-clear-counts">
          Clear counts older than 60 days
        </Button>
      </Card>
    </section>
  );
}
