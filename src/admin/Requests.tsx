// Requests tab: plant requests, newest first, with the photo; Accept or Decline with a note; Mark as
// added once the plant is in the catalogue; Clear on an answered request removes it and its photo (s39);
// and the paste route for a plant record drafted elsewhere.
import { useEffect, useMemo, useState } from 'react';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import type { PlantRequest } from '../domain/types';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Form, Select, Sheet, Spinner, TextArea, TextInput, formatDay, useToast } from '../ui';
import { checkDraft, clearRequest, decideRequest, isDecided, markAdded, matchingPlants, saveExtra, type DraftCheck } from './actions';

const STATUS: Record<PlantRequest['status'], { label: string; tone: 'sun' | 'pink' | 'leaf' }> = {
  new: { label: 'New', tone: 'sun' },
  accepted: { label: 'Accepted', tone: 'leaf' },
  declined: { label: 'Declined', tone: 'pink' },
  added: { label: 'Added', tone: 'leaf' },
};

const NEWEST = { orderBy: ['createdAt', 'desc'] as [string, 'desc'] };

export function RequestsPanel() {
  const { rows, loading } = useCol<PlantRequest>(paths.plantRequests, NEWEST);
  const [paste, setPaste] = useState(false);

  return (
    <section className="adm-panel" data-testid="admin-requests">
      <Button variant="outline" onClick={() => setPaste(true)} data-testid="act-paste-plant">
        Paste a drafted plant
      </Button>
      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No plant requests" body="When someone asks for a plant that is missing, it lands here with their photo." />
      ) : (
        rows.map((r) => <RequestCard key={r.id} req={r} />)
      )}
      <PasteSheet open={paste} onClose={() => setPaste(false)} />
    </section>
  );
}

function RequestPhoto({ photoId, name }: { photoId: string; name: string }) {
  const { photos } = useServices();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    photos.url(photoId).then(
      (u) => live && setUrl(u),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [photos, photoId]);
  if (failed) return <p className="adm-meta">The photo could not be loaded.</p>;
  if (!url) return <Spinner />;
  return <img className="adm-photo" src={url} alt={`Photo sent with the request for ${name}`} data-testid="request-photo" />;
}

function RequestCard({ req }: { req: PlantRequest }) {
  const services = useServices();
  const toast = useToast();
  const [note, setNote] = useState(req.adminNote ?? '');
  const [busy, setBusy] = useState(false);
  const matches = useMemo(() => (req.status === 'accepted' ? matchingPlants(req) : []), [req]);
  const [pick, setPick] = useState('');
  const [confirm, setConfirm] = useState(false);
  const chosen = pick || matches[0]?.id || '';
  const st = STATUS[req.status];

  async function run(fn: () => Promise<void>, done: string) {
    setBusy(true);
    try {
      await fn();
      toast.show(done);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="adm-card" data-testid={`request-${req.id}`}>
      <div className="adm-row">
        <h3 className="adm-h3">{req.name}</h3>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <p className="adm-meta">Asked on {formatDay(req.createdAt)}</p>
      {req.note ? <p className="adm-text">{req.note}</p> : null}
      {req.photoId ? <RequestPhoto photoId={req.photoId} name={req.name} /> : <p className="adm-meta">No photo sent.</p>}

      {req.status === 'new' ? (
        <Form onSubmit={() => void run(() => decideRequest(services, req.id, 'accepted', note), 'Accepted')}>
          <Field label="Note for them" hint="They see this on their requests page.">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} enterKeyHint="done" data-testid="request-note" />
          </Field>
          <div className="adm-actions">
            <Button variant="main" type="submit" busy={busy} disabled={busy} data-testid="act-accept-request">
              Accept
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void run(() => decideRequest(services, req.id, 'declined', note), 'Declined')} data-testid="act-decline-request">
              Decline
            </Button>
          </div>
        </Form>
      ) : req.adminNote ? (
        <p className="adm-meta">Your note: {req.adminNote}</p>
      ) : null}

      {req.status === 'accepted' ? (
        <div className="adm-added">
          {matches.length > 0 ? (
            <Field label="The plant in the catalogue">
              <Select value={chosen} onChange={(e) => setPick(e.target.value)} options={matches.map((p) => ({ value: p.id, label: `${p.english} (${p.botanical})` }))} data-testid="request-match" />
            </Field>
          ) : (
            <p className="adm-meta">Not in the catalogue yet. Once the next update ships it, Mark as added links their plant to it.</p>
          )}
          <Button variant="main" disabled={busy || !chosen} onClick={() => void run(() => markAdded(services, req.id, chosen), 'Marked as added')} data-testid="act-mark-added">
            Mark as added
          </Button>
        </div>
      ) : null}
      {req.status === 'added' && req.catalogId ? <p className="adm-meta">Linked to {req.catalogId}</p> : null}

      {isDecided(req) ? (
        <div className="adm-actions">
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)} data-testid="act-clear-request">
            Clear
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirm}
        title="Clear this request?"
        body={req.photoId ? 'The request and the photo sent with it are deleted for good.' : 'The request is deleted for good.'}
        confirmLabel="Clear"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          void run(() => clearRequest(services, req), 'Request cleared');
        }}
      />
    </Card>
  );
}

function PasteSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [text, setText] = useState('');
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!check?.plant) return;
    setBusy(true);
    try {
      await saveExtra(services, check.plant);
      toast.show(`${check.plant.english} is in the catalogue`);
      setText('');
      setCheck(null);
      onClose();
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Paste a drafted plant" testId="paste-sheet">
      <Form onSubmit={() => setCheck(checkDraft(text))}>
        <Field label="Plant record (JSON)" hint="One plant object in the catalogue's shape.">
          <TextArea
            value={text}
            rows={8}
            onChange={(e) => {
              setText(e.target.value);
              setCheck(null);
            }}
            data-testid="paste-json"
          />
        </Field>
        <Button variant={check?.plant ? 'outline' : 'main'} type="submit" data-testid="act-validate-plant">
          Validate
        </Button>
      </Form>
      {check && check.faults.length > 0 ? (
        <div className="adm-faults" data-testid="paste-faults" role="alert">
          <p className="adm-lead">Fix these first:</p>
          {check.faults.map((f) => (
            <div key={f.field} data-testid={`fault-${f.field}`}>
              <p className="adm-h3">{f.field}</p>
              <ul>
                {f.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
      {check?.plant ? (
        <>
          <p className="adm-lead" data-testid="paste-ok">
            {check.plant.english} passes the checks.
          </p>
          <Button variant="main" busy={busy} disabled={busy} onClick={() => void save()} data-testid="act-save-plant">
            Save to the catalogue
          </Button>
        </>
      ) : null}
    </Sheet>
  );
}
