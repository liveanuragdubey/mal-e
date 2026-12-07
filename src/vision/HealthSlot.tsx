// The `plant.health` slot on a garden plant's page: its saved photo checks, newest first, each opening
// the saved result in Photo help, and a way to check this plant now.
import { Link } from 'react-router-dom';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import type { HealthRecord } from '../domain/types';
import { Card, PlantThumb, formatDay } from '../ui';
import { recordTitle } from './records';
import { demoPath } from './Results';
import './vision.css';

/** Records for one plant, newest first. Sorted here so Firestore needs no composite index. */
export function sortNewestFirst(rows: HealthRecord[]): HealthRecord[] {
  return [...rows].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
}

export function PlantHealth({ entryId }: { entryId: string }) {
  const { uid, demo } = useServices();
  const { rows, loading } = useCol<HealthRecord>(uid ? paths.health(uid) : null, { where: [['plantId', '==', entryId]] });
  if (!uid) return null;
  const list = sortNewestFirst(rows);
  return (
    <Card className="vis-health" data-testid="plant-health">
      <h2 className="vis-h2">Health</h2>
      {loading ? null : list.length ? (
        <ul className="vis-records">
          {list.map((r) => (
            <li key={r.id}>
              <Link className="vis-record" to={demoPath(`/photo?record=${r.id}`, demo)} data-testid="health-record">
                <PlantThumb thumb={r.thumb} size={44} seed={r.id} />
                <span className="vis-record__text">
                  <span className="vis-record__title">{recordTitle(r)}</span>
                  <span className="vis-record__meta">
                    {formatDay(r.at)}
                    {r.mode === 'sample' ? ' · sample' : ''}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="vis-tip">No health checks yet. Spotted a yellow leaf or a bug? A photo tells you what to do.</p>
      )}
      <Link className="ui-btn ui-btn--outline ui-btn--block" to={demoPath(`/photo?task=diagnose&plant=${entryId}`, demo)} data-testid="act-check-plant">
        Check this plant with a photo
      </Link>
    </Card>
  );
}
