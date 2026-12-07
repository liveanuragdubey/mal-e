// Invites tab: make a code with a note ("Balcony group"), copy it, switch it off or on again.
import { useMemo, useState } from 'react';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import { Badge, Button, Card, EmptyState, Field, Form, Spinner, TextInput, formatDay, useToast } from '../ui';
import { createInvite, setInviteActive, type Invite } from './actions';

export function InvitesPanel() {
  const services = useServices();
  const toast = useToast();
  const { rows, loading } = useCol<Invite>(paths.invites);
  // A code made by hand in the Firebase console has no `code` field: it cannot be shown here.
  const sorted = useMemo(() => rows.filter((r) => typeof r.code === 'string').sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)), [rows]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    try {
      const inv = await createInvite(services, note);
      setNote('');
      toast.show(`New code ${inv.code}`);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-panel" data-testid="admin-invites">
      <Card className="adm-card">
        <Form onSubmit={() => void make()}>
          <Field label="Who is this code for?" hint="A note only you see, for example Balcony group.">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} enterKeyHint="go" data-testid="invite-note" />
          </Field>
          <Button variant="main" type="submit" busy={busy} disabled={busy} data-testid="act-new-invite">
            New invite code
          </Button>
        </Form>
      </Card>
      {loading ? (
        <Spinner />
      ) : sorted.length === 0 ? (
        <EmptyState title="No invite codes yet" body="Make one above and send it with the install link. Anyone with an active code can join." />
      ) : (
        sorted.map((inv) => <InviteRow key={inv.code} inv={inv} />)
      )}
    </section>
  );
}

function InviteRow({ inv }: { inv: Invite }) {
  const services = useServices();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(inv.code);
      toast.show('Code copied');
    } catch {
      toast.show(`Copy did not work. The code is ${inv.code}`, { tone: 'error' });
    }
  }

  async function toggle() {
    setBusy(true);
    try {
      await setInviteActive(services, inv.code, !inv.active);
      toast.show(inv.active ? 'Code switched off' : 'Code switched on');
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="adm-card" data-testid={`invite-${inv.code}`}>
      <div className="adm-row">
        <p className="adm-code" data-testid="invite-code">
          {inv.code}
        </p>
        <Badge tone={inv.active ? 'leaf' : 'pink'}>{inv.active ? 'Active' : 'Off'}</Badge>
      </div>
      {inv.note ? <p className="adm-text">{inv.note}</p> : null}
      {inv.createdAt ? <p className="adm-meta">Made on {formatDay(inv.createdAt)}</p> : null}
      <div className="adm-actions">
        <Button variant="outline" onClick={() => void copy()} data-testid="act-copy-invite">
          Copy
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void toggle()} data-testid={inv.active ? 'act-switch-off-invite' : 'act-switch-on-invite'}>
          {inv.active ? 'Switch off' : 'Switch on'}
        </Button>
      </div>
    </Card>
  );
}
