// Reports tab: open reports grouped by what they point at. Posts, comments and listings can be hidden
// and restored; guide reports show the plant and the topic ("General" for one from Settings > About).
// Closed reports wait below the queue until the admin clears them (s39).
import { useMemo, useState } from 'react';
import { getPlant, isStub } from '../catalog/core';
import { paths } from '../data/core/paths';
import { useCol, useDoc, useServices } from '../data/core/services';
import type { Report } from '../domain/types';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Spinner, formatDay, useToast } from '../ui';
import { clearReport, closeReport, guideTopic, setHidden, targetPath } from './actions';

const OPEN = { where: [['status', '==', 'open'] as [string, '==', unknown]] };
const CLOSED = { where: [['status', '==', 'closed'] as [string, '==', unknown]] };

const GROUPS: { type: Report['targetType']; title: string }[] = [
  { type: 'post', title: 'Posts' },
  { type: 'comment', title: 'Comments' },
  { type: 'listing', title: 'Listings' },
  { type: 'guide', title: 'Guides' },
];

export function ReportsPanel() {
  const { rows, loading } = useCol<Report>(paths.reports, OPEN);
  const sorted = useMemo(() => [...rows].sort((a, b) => b.createdAt - a.createdAt), [rows]);

  if (loading) return <Spinner />;
  if (sorted.length === 0) {
    return (
      <section className="adm-panel" data-testid="admin-reports">
        <EmptyState title="No open reports" body="Reports on posts, comments, listings and guides land here. Nothing to look at for now." />
        <ClosedReports />
      </section>
    );
  }
  return (
    <section className="adm-panel" data-testid="admin-reports">
      {GROUPS.map((g) => {
        const list = sorted.filter((r) => r.targetType === g.type);
        if (list.length === 0) return null;
        return (
          <div key={g.type} className="adm-group" data-testid={`reports-${g.type}`}>
            <h2 className="adm-h2">
              {g.title} <span className="adm-meta">({list.length})</span>
            </h2>
            {list.map((r) => (r.targetType === 'guide' ? <GuideReport key={r.id} r={r} /> : <ContentReport key={r.id} r={r} />))}
          </div>
        );
      })}
      <ClosedReports />
    </section>
  );
}

/** Closed reports, newest first, each with Clear. The reason can hold up to 1,500 characters of text. */
function ClosedReports() {
  const { rows } = useCol<Report>(paths.reports, CLOSED);
  const sorted = useMemo(() => [...rows].sort((a, b) => b.createdAt - a.createdAt), [rows]);
  if (sorted.length === 0) return null;
  return (
    <div className="adm-group" data-testid="reports-closed">
      <h2 className="adm-h2">
        Closed <span className="adm-meta">({sorted.length})</span>
      </h2>
      <p className="adm-text">Clear a closed report once you are done with it. The app keeps it until you do.</p>
      {sorted.map((r) => (
        <ClosedReport key={r.id} r={r} />
      ))}
    </div>
  );
}

function ClosedReport({ r }: { r: Report }) {
  const services = useServices();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const what = r.targetType === 'guide' ? (r.targetId === 'about' ? 'General' : (getPlant(r.targetId)?.english ?? r.targetId)) : r.targetType;

  async function clear() {
    setConfirm(false);
    setBusy(true);
    try {
      await clearReport(services, r);
      toast.show('Report cleared');
    } catch {
      toast.show('That did not clear. Try again.', { tone: 'error' });
      setBusy(false);
    }
  }

  return (
    <Card className="adm-card" data-testid={`closed-${r.id}`}>
      <div className="adm-row">
        <h3 className="adm-h3">{what}</h3>
        <Badge tone="leaf">Closed</Badge>
      </div>
      <p className="adm-text">{r.reason}</p>
      <Reporter r={r} />
      <div className="adm-actions">
        <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)} data-testid="act-clear-report">
          Clear
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        title="Clear this report?"
        body="The report and its text are deleted for good."
        confirmLabel="Clear"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => void clear()}
      />
    </Card>
  );
}

function useClose(r: Report) {
  const services = useServices();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const close = async () => {
    setBusy(true);
    try {
      await closeReport(services, r.id);
      toast.show('Report closed');
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
      setBusy(false);
    }
  };
  return { busy, close };
}

function Reporter({ r }: { r: Report }) {
  return (
    <p className="adm-meta">
      Reported {formatDay(r.createdAt)} by member {r.by.slice(0, 6)}
    </p>
  );
}

type Target = { hidden?: boolean; text?: string; title?: string; byName?: string; sellerName?: string };

function ContentReport({ r }: { r: Report }) {
  const services = useServices();
  const toast = useToast();
  const path = targetPath(r);
  const { doc, loading } = useDoc<Target>(path);
  const { busy, close } = useClose(r);
  const [saving, setSaving] = useState(false);

  async function hide(h: boolean) {
    setSaving(true);
    try {
      await setHidden(services, r, h);
      toast.show(h ? 'Hidden from everyone but you' : 'Restored');
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const author = doc?.byName ?? doc?.sellerName;
  const content = doc?.text ?? doc?.title;
  return (
    <Card className="adm-card" data-testid={`report-${r.id}`}>
      {loading ? (
        <Spinner />
      ) : doc ? (
        <>
          <div className="adm-row">
            <p className="adm-quote" data-testid="report-target">
              {content}
            </p>
            {doc.hidden ? <Badge tone="pink">Hidden</Badge> : null}
          </div>
          {author ? <p className="adm-meta">By {author}</p> : null}
        </>
      ) : (
        <p className="adm-meta" data-testid="report-target">
          This {r.targetType} is gone; it was deleted.
        </p>
      )}
      <p className="adm-text">
        <strong>Reason:</strong> {r.reason}
      </p>
      <Reporter r={r} />
      <div className="adm-actions">
        {doc ? (
          doc.hidden ? (
            <Button variant="outline" disabled={saving} onClick={() => void hide(false)} data-testid="act-restore-content">
              Restore
            </Button>
          ) : (
            <Button variant="main" disabled={saving} onClick={() => void hide(true)} data-testid="act-hide-content">
              Hide
            </Button>
          )
        ) : null}
        <Button variant="outline" disabled={busy} onClick={() => void close()} data-testid="act-close-report">
          Close
        </Button>
      </div>
    </Card>
  );
}

function GuideReport({ r }: { r: Report }) {
  const { busy, close } = useClose(r);
  const general = r.targetId === 'about';
  const plant = general ? null : getPlant(r.targetId);
  const { topic, detail } = guideTopic(r.reason);
  const checked = plant && !isStub(plant) ? plant.toxicity.checked : null;

  return (
    <Card className="adm-card" data-testid={`report-${r.id}`}>
      <div className="adm-row">
        <h3 className="adm-h3" data-testid="report-target">
          {general ? 'General' : plant ? `${plant.english} (${plant.botanical})` : r.targetId}
        </h3>
        {checked === false ? <Badge tone="sun">toxicity.checked: false</Badge> : null}
      </div>
      {general ? (
        <p className="adm-text">{r.reason}</p>
      ) : (
        <>
          <p className="adm-text" data-testid="report-topic">
            <strong>Topic:</strong> {topic}
          </p>
          {detail ? <p className="adm-text">{detail}</p> : null}
        </>
      )}
      <Reporter r={r} />
      <div className="adm-actions">
        <Button variant="main" disabled={busy} onClick={() => void close()} data-testid="act-close-report">
          Close
        </Button>
      </div>
    </Card>
  );
}
