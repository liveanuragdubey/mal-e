// The floor plan's read-only preview at the top of My garden (s56, slot `plan.preview`, no props): the
// same drawing as the plan screen, the whole picture one link to it, and an Arrange link under it.
// Nothing shows when the person has no plan picture and is not in the demo.
import { useRef, useState, type SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import type { PlantEntry, Space } from '../domain/types';
import { demoPath } from '../garden/shared';
import { Card } from '../ui';
import { DEMO_PLAN_SIZE } from './demoPlan';
import { demoAreasFor, layoutPlan, PlanDrawing, useBoxSize, usePlanUrl } from './drawing';
import './plan.css';

/** The tallest the preview's picture may be, in px. */
export const PREVIEW_MAX_PX = 280;
const ASPECT_KEY = 'mal-e:plan-aspect:';
const DEMO_ASPECT = DEMO_PLAN_SIZE.width / DEMO_PLAN_SIZE.height;

/** The picture's width over height, remembered per picture so the next visit draws the frame at once. */
function rememberedAspect(id: string | null): number | null {
  if (!id) return null;
  try {
    const v = Number(localStorage.getItem(ASPECT_KEY + id));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function rememberAspect(id: string, aspect: number) {
  try {
    localStorage.setItem(ASPECT_KEY + id, String(Math.round(aspect * 10_000) / 10_000));
  } catch {
    // Private mode: the frame is measured again next time.
  }
}

/** "1 space is not on the plan yet." or "2 spaces are ...". */
export function missingText(n: number): string {
  return n === 1 ? '1 space is not on the plan yet.' : `${n} spaces are not on the plan yet.`;
}

export function PlanPreview() {
  const { uid, demo } = useServices();
  const { id, url, sample, failed } = usePlanUrl();
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const { rows: plants } = useCol<PlantEntry>(uid ? paths.plants(uid) : null, { where: [['status', '==', 'have']] });
  const frame = useRef<HTMLDivElement>(null);
  const size = useBoxSize(frame);
  const [measured, setMeasured] = useState<{ id: string; aspect: number } | null>(null);
  const [shown, setShown] = useState<string | null>(null);

  if (!uid || failed || (!id && !sample)) return null;

  const aspect = sample ? DEMO_ASPECT : (measured?.id === id ? measured.aspect : null) ?? rememberedAspect(id) ?? 4 / 3;
  const layout = layoutPlan(spaces, plants, demoAreasFor(sample));
  const missing = layout.traySpaces.length;
  const ready = !!url && shown === url;

  const onLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (url) setShown(url);
    if (!sample && id && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const a = img.naturalWidth / img.naturalHeight;
      rememberAspect(id, a);
      setMeasured({ id, aspect: a });
    }
  };

  return (
    <Card className="plan-preview" data-testid="plan-preview">
      <Link className="plan-preview__link" to={demoPath('/garden/plan', demo)} aria-label="Open the floor plan" draggable={false} data-testid="act-open-plan">
        <div
          ref={frame}
          className={ready ? 'plan-preview__frame' : 'plan-preview__frame plan-preview__frame--loading'}
          style={{ aspectRatio: String(aspect), width: `min(100%, ${Math.round(PREVIEW_MAX_PX * aspect)}px)` }}
          data-testid="plan-preview-frame"
        >
          {url ? <img className="plan-preview__img" src={url} alt="" draggable={false} onLoad={onLoad} data-testid="plan-preview-image" /> : null}
          <div className="plan-preview__drawing" aria-hidden="true">
            <PlanDrawing layout={layout} size={size} mode="preview" />
          </div>
        </div>
      </Link>
      <div className="plan-preview__row">
        <span className="plan-preview__title">Floor plan</span>
        <Link className="plan-preview__arrange" to={demoPath('/garden/plan?arrange=1', demo)} data-testid="act-arrange-from-garden">
          Arrange
        </Link>
      </div>
      {missing > 0 ? (
        <p className="plan-preview__missing" data-testid="plan-preview-missing">
          {missingText(missing)}
        </p>
      ) : null}
    </Card>
  );
}
