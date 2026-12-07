// My plant requests at `/requests` (R-10): each request with its status and the admin's note.
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { PlantRequest } from '../../domain/types';
import { Badge, Card, EmptyState, Screen, Spinner, TopBar, formatDay } from '../../ui';
import { demoPath } from './shared';
import './catalog.css';

const STATUS: Record<PlantRequest['status'], { label: string; tone: 'sun' | 'pink' | 'leaf' }> = {
  new: { label: 'Waiting', tone: 'sun' },
  accepted: { label: 'Accepted', tone: 'leaf' },
  declined: { label: 'Declined', tone: 'pink' },
  added: { label: 'Added', tone: 'leaf' },
};

export function RequestsScreen() {
  const { uid, demo } = useServices();
  const navigate = useNavigate();
  const q = useMemo(() => (uid ? { where: [['by', '==', uid] as [string, '==', unknown]] } : undefined), [uid]);
  const { rows, loading } = useCol<PlantRequest>(uid ? paths.plantRequests : null, q);
  const sorted = useMemo(() => [...rows].sort((a, b) => b.createdAt - a.createdAt), [rows]);

  return (
    <Screen name="requests">
      <TopBar title="My requests" back={() => navigate(demoPath('/plants', demo))} />
      <div className="ui-body">
        {loading && uid ? (
          <Spinner />
        ) : sorted.length === 0 ? (
          <EmptyState
            testId="requests-empty"
            title="No requests yet"
            body="Search for a plant on the Plants tab. If it is not there, ask for it and it shows here."
            action={
              <Link className="ui-btn ui-btn--main" to={demoPath('/plants', demo)}>
                Search plants
              </Link>
            }
          />
        ) : (
          <ul className="cat-list" data-testid="requests-list">
            {sorted.map((r) => (
              <li key={r.id}>
                <Card className="cat-req" data-testid="request-row">
                  <div className="cat-req__head">
                    <span className="cat-req__name">{r.name}</span>
                    <Badge tone={STATUS[r.status].tone}>
                      <span data-testid="request-status">{STATUS[r.status].label}</span>
                    </Badge>
                  </div>
                  <p className="cat-req__when">Asked {formatDay(r.createdAt)}</p>
                  {r.adminNote ? (
                    <p className="cat-req__note" data-testid="request-note">
                      From the admin: {r.adminNote}
                    </p>
                  ) : null}
                  {r.catalogId && (r.status === 'added' || r.status === 'accepted') ? (
                    <Link to={demoPath(`/plants/${r.catalogId}?from=browse`, demo)} data-testid="request-open-plant">
                      Open its guide
                    </Link>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Screen>
  );
}
