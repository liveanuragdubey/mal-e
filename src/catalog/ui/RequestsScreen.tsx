// My plant requests at `/requests` (R-10): each request with its status and the admin's note, and Withdraw,
// which deletes the request and its photo (the photo frees one of the person's 60 slots).
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { PlantRequest } from '../../domain/types';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Screen, Spinner, TopBar, formatDay, useToast } from '../../ui';
import { demoPath, plantsListPath } from './shared';
import './catalog.css';

const STATUS: Record<PlantRequest['status'], { label: string; tone: 'sun' | 'pink' | 'leaf' }> = {
  new: { label: 'Sent', tone: 'sun' },
  accepted: { label: 'Accepted', tone: 'leaf' },
  declined: { label: 'Declined', tone: 'pink' },
  added: { label: 'Added', tone: 'leaf' },
};

/** Deletes the request, then its photo. A photo that will not delete is reported and leaves the request gone. */
export async function withdrawRequest(
  services: { store: { remove(path: string): Promise<void> }; photos: { remove(photoId: string): Promise<void> } },
  req: PlantRequest,
): Promise<{ photoLeft: boolean }> {
  await services.store.remove(`${paths.plantRequests}/${req.id}`);
  if (!req.photoId) return { photoLeft: false };
  try {
    await services.photos.remove(req.photoId);
    return { photoLeft: false };
  } catch {
    return { photoLeft: true };
  }
}

export function RequestsScreen() {
  const services = useServices();
  const { uid, demo } = services;
  const toast = useToast();
  const navigate = useNavigate();
  const q = useMemo(() => (uid ? { where: [['by', '==', uid] as [string, '==', unknown]] } : undefined), [uid]);
  const { rows, loading } = useCol<PlantRequest>(uid ? paths.plantRequests : null, q);
  const sorted = useMemo(() => [...rows].sort((a, b) => b.createdAt - a.createdAt), [rows]);
  const [asking, setAsking] = useState<PlantRequest | null>(null);
  const [busy, setBusy] = useState(false);

  const withdraw = async () => {
    const req = asking;
    if (!req || busy) return;
    setBusy(true);
    try {
      const { photoLeft } = await withdrawRequest(services, req);
      setAsking(null);
      toast.show(photoLeft ? 'Withdrawn. Its photo did not delete, so it still uses one of your photo slots.' : 'Withdrawn.');
    } catch {
      toast.show('That did not go through. Check the connection and try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen name="requests">
      <TopBar title="My requests" back={() => navigate(plantsListPath(demo))} />
      <div className="ui-body">
        {loading && uid ? (
          <Spinner />
        ) : sorted.length === 0 ? (
          <EmptyState
            testId="requests-empty"
            title="No requests yet"
            body="Search for a plant on the Plants tab. If it is not there, ask for it and it shows here."
            action={
              <Link className="ui-btn ui-btn--main" to={plantsListPath(demo)}>
                Search plants
              </Link>
            }
          />
        ) : (
          <ul className="cat-list" data-testid="requests-list">
            {sorted.map((r) => (
              <li key={r.id}>
                <Card className="cat-req" data-testid="request-row" data-request={r.id}>
                  <div className="cat-req__head">
                    <span className="cat-req__name">{r.name}</span>
                    <Badge tone={STATUS[r.status].tone}>
                      <span data-testid="request-status">{STATUS[r.status].label}</span>
                    </Badge>
                  </div>
                  <p className="cat-req__when">
                    Asked {formatDay(r.createdAt)}
                    {r.photoId ? ', with a photo' : ''}
                  </p>
                  {r.adminNote ? (
                    <p className="cat-req__note" data-testid="request-note">
                      From the admin: {r.adminNote}
                    </p>
                  ) : null}
                  <div className="cat-req__foot">
                    {r.catalogId && (r.status === 'added' || r.status === 'accepted') ? (
                      <Link to={demoPath(`/plants/${r.catalogId}?from=browse`, demo)} data-testid="request-open-plant">
                        Open its guide
                      </Link>
                    ) : (
                      <span />
                    )}
                    <Button variant="plain" onClick={() => setAsking(r)} data-testid="act-withdraw-request">
                      {r.status === 'new' ? 'Withdraw' : 'Remove'}
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={asking !== null}
        title={asking?.status === 'new' ? 'Withdraw this request?' : 'Remove this request?'}
        body={asking?.photoId ? 'It leaves your list and the admin’s, and its photo is deleted.' : 'It leaves your list and the admin’s.'}
        confirmLabel={asking?.status === 'new' ? 'Withdraw' : 'Remove'}
        danger
        onConfirm={() => void withdraw()}
        onCancel={() => (busy ? undefined : setAsking(null))}
      />
    </Screen>
  );
}
