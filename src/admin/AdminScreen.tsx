// The owner's desk at /admin (s20): Requests, Reports, Invites and Counts. A non-admin sees one line and
// the screen makes no query at all; the rules are what really protect the data.
import { useSearchParams } from 'react-router-dom';
import { useServices } from '../data/core/services';
import { EmptyState, Screen, Segmented, TopBar } from '../ui';
import { CountsPanel } from './Counts';
import { InvitesPanel } from './Invites';
import { ReportsPanel } from './Reports';
import { RequestsPanel } from './Requests';
import './admin.css';

export type AdminTab = 'requests' | 'reports' | 'invites' | 'counts';

const TABS: { value: AdminTab; label: string }[] = [
  { value: 'requests', label: 'Requests' },
  { value: 'reports', label: 'Reports' },
  { value: 'invites', label: 'Invites' },
  { value: 'counts', label: 'Counts' },
];

const isTab = (v: string | null): v is AdminTab => TABS.some((t) => t.value === v);

export function AdminScreen() {
  const { isAdmin } = useServices();
  if (!isAdmin) {
    return (
      <Screen name="admin">
        <TopBar title="Admin" />
        <div className="ui-body">
          <EmptyState testId="admin-refused" title="This page is for the admin" body="Your plants and guides are on the other tabs." />
        </div>
      </Screen>
    );
  }
  return <AdminDesk />;
}

function AdminDesk() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: AdminTab = isTab(raw) ? raw : 'requests';

  function choose(t: AdminTab) {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  }

  return (
    <Screen name="admin">
      <TopBar title="Admin" />
      <div className="ui-body adm-body">
        <Segmented label="Admin sections" options={TABS} value={tab} onChange={choose} />
        {tab === 'requests' ? <RequestsPanel /> : tab === 'reports' ? <ReportsPanel /> : tab === 'invites' ? <InvitesPanel /> : <CountsPanel />}
      </div>
    </Screen>
  );
}
