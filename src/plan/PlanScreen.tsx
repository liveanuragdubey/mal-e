// The floor plan at `/garden/plan` (R-23, s56): a picture of the flat's layout on which each space is
// a marked area, and its plants are drawn inside that area. Arrange turns moving and resizing on; off,
// a tap on an area opens the space. What is not on the plan waits in a tray under it: tap it and then
// tap the plan (or, while arranging, drag it on).
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import { defaultOpenness } from '../domain/spaces';
import type { PlanArea, PlantEntry, Space } from '../domain/types';
import { demoPath, namesOf } from '../garden/shared';
import { saveNewSpace } from '../light/ui/actions';
import { KINDS } from '../light/ui/text';
import { Button, Card, EmptyState, Field, Form, PhotoPicker, PlantThumb, Screen, Select, Sheet, Spinner, TextInput, TopBar, photoErrorText, useToast } from '../ui';
import { adoptLoose, placeArea, putInSpace, setPlanPhoto } from './actions';
import { areaAround, areaAt, moveArea, resizeArea } from './areas';
import { DEMO_NAME_BOXES } from './demoPlan';
import { demoAreasFor, layoutPlan, MIN_AREA_PX, PlanDrawing, pinLetters, plantCount, useBack, useBoxSize, usePlanUrl, type PlacedSpace } from './drawing';
import { inside, toFraction } from './geometry';
import './plan.css';

export { layoutPlan, pinLetters } from './drawing';

export const PLAN_EMPTY_TEXT = "Add a picture of your flat's layout: the builder's floor plan, or a sketch on paper.";
export const DROP_MISS_TEXT = 'Drop it inside a space.';

export const HINTS = {
  view: 'Tap a space to open it and see its plants.',
  arrange: 'Drag a space to move it. Drag its corner to resize it.',
  space: 'Now tap the plan where it is.',
  plant: 'Now tap the space it lives in.',
} as const;

export type PlanItem = { type: 'space' | 'plant'; id: string };
type Drag = { item: PlanItem; x: number; y: number; moved: boolean };
const sameItem = (a: PlanItem | null, b: PlanItem) => !!a && a.type === b.type && a.id === b.id;
const MOVE_PX = 6;
const SAVE_FAILED = 'That did not save. Try again.';

/** "1 plant sits ..." or "3 plants sit ...". */
export function adoptText(n: number): string {
  return n === 1 ? '1 plant sits on the plan outside a space. Put it into the space nearest to it?' : `${n} plants sit on the plan outside a space. Put each into the space nearest to it?`;
}

export function adoptedText(n: number): string {
  return n === 1 ? '1 plant is in its space now. Change it from its page.' : `${n} plants are in their spaces now. Change any of them from its page.`;
}

/**
 * Follows one pointer from a press: `move` gets the distance in px from the press once it passed a
 * few px, `end` gets whether it moved, whether it was cancelled, and where it let go.
 */
function follow(
  e: ReactPointerEvent,
  detach: { current: (() => void) | null },
  move: (dx: number, dy: number, at: { x: number; y: number }) => void,
  end: (moved: boolean, cancelled: boolean, at: { x: number; y: number }) => void,
) {
  detach.current?.();
  const x0 = e.clientX;
  const y0 = e.clientY;
  let moved = false;
  const onMove = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) <= MOVE_PX) return;
    moved = true;
    move(ev.clientX - x0, ev.clientY - y0, { x: ev.clientX, y: ev.clientY });
  };
  const finish = (ev: PointerEvent, cancelled: boolean) => {
    stop();
    end(moved, cancelled, { x: ev.clientX, y: ev.clientY });
  };
  const onUp = (ev: PointerEvent) => finish(ev, false);
  const onCancel = (ev: PointerEvent) => finish(ev, true);
  const stop = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    detach.current = null;
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  detach.current = stop;
}

function NoPlan() {
  const services = useServices();
  const toast = useToast();
  const back = useBack();
  const [busy, setBusy] = useState(false);
  const pick = async (file: Blob) => {
    setBusy(true);
    try {
      await setPlanPhoto(services, file);
    } catch (e) {
      toast.show(photoErrorText(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen name="garden-plan">
      <TopBar title="Floor plan" back={back} />
      <div className="ui-body plan-body">
        <EmptyState
          testId="plan-empty"
          title="No floor plan yet"
          body={PLAN_EMPTY_TEXT}
          action={busy ? <Spinner label="Saving the picture" /> : <PhotoPicker onPick={(f) => void pick(f)} testId="plan" cameraLabel="Take a photo of it" libraryLabel="Choose a picture" />}
        />
        <p className="plan-note">The picture stays private to you. Then mark where each of your spaces is on it.</p>
      </div>
    </Screen>
  );
}

function ReplaceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pick = async (file: Blob) => {
    setBusy(true);
    try {
      await setPlanPhoto(services, file);
      toast.show('New plan saved. Your spaces stay where they were.');
      onClose();
    } catch (e) {
      toast.show(photoErrorText(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Change the plan picture" testId="sheet-change-plan">
      <p className="plan-note">The old picture is deleted. Spaces keep their places, so a picture of the same layout lines up best.</p>
      {busy ? <Spinner label="Saving the picture" /> : <PhotoPicker onPick={(f) => void pick(f)} testId="plan" cameraLabel="Take a photo of it" libraryLabel="Choose a picture" />}
    </Sheet>
  );
}

function NewSpaceSheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (space: Space) => void }) {
  const services = useServices();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Space['kind']>('balcony');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    if (!name.trim()) {
      setError('Give it a name, like "Living balcony".');
      return;
    }
    setBusy(true);
    try {
      const space = await saveNewSpace(services, { name, kind, facing: null, openness: defaultOpenness(kind) });
      setName('');
      setKind('balcony');
      setError(undefined);
      onSaved(space);
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="New space" testId="sheet-new-space">
      <Form onSubmit={() => void save()}>
        <Field label="Name" error={error}>
          <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} enterKeyHint="next" autoComplete="off" data-testid="input-space-name" />
        </Field>
        <Field label="Kind">
          <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as Space['kind'])} options={KINDS} data-testid="input-space-kind" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-save-space">
          Add space
        </Button>
      </Form>
    </Sheet>
  );
}

function PlanView({ planUrl, sample }: { planUrl: string; sample: boolean }) {
  const services = useServices();
  const { uid, demo } = services;
  const toast = useToast();
  const back = useBack();
  const [params, setParams] = useSearchParams();
  const arranging = params.get('arrange') === '1';
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const { rows: plants } = useCol<PlantEntry>(uid ? paths.plants(uid) : null, { where: [['status', '==', 'have']] });
  const [selected, setSelected] = useState<PlanItem | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [live, setLive] = useState<{ id: string; area: PlanArea } | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const swallowClick = useRef(false);
  const detach = useRef<(() => void) | null>(null);

  useEffect(() => () => detach.current?.(), []);

  const layout = layoutPlan(spaces, plants, demoAreasFor(sample));
  const size = useBoxSize(board);
  const areas = layout.placed.map((p) => ({ id: p.space.id, area: p.area }));

  const setArranging = (on: boolean) => {
    setSelected(null);
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (on) next.set('arrange', '1');
        else next.delete('arrange');
        return next;
      },
      { replace: true },
    );
  };

  const boardRect = () => board.current?.getBoundingClientRect() ?? null;

  const saveArea = async (id: string, area: PlanArea) => {
    try {
      await placeArea(services, id, area);
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    }
  };

  /** Puts a tray item where the pointer is: a space's area centred there, a plant into the area under it. */
  const putAt = async (item: PlanItem, pointer: { x: number; y: number }): Promise<boolean> => {
    const rect = boardRect();
    if (!rect) return false;
    const pos = toFraction(pointer, rect);
    if (item.type === 'space') {
      await saveArea(item.id, areaAround(pos));
      return true;
    }
    const spaceId = areaAt(pos, areas);
    if (!spaceId) {
      toast.show(DROP_MISS_TEXT);
      return false;
    }
    try {
      await putInSpace(services, item.id, spaceId);
      return true;
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
      return false;
    }
  };

  const afterDrag = () => {
    // A drag ends with a click on whatever is under the finger; let that one pass unanswered.
    swallowClick.current = true;
    window.setTimeout(() => (swallowClick.current = false), 0);
  };

  /** Moving (whole area) or resizing (its corner) a placed space while arranging. */
  const gesture = (kind: 'move' | 'resize') => (p: PlacedSpace) => (e: ReactPointerEvent) => {
    if (!arranging || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = boardRect();
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
    const start = p.area;
    let latest: PlanArea = start;
    follow(
      e,
      detach,
      (dx, dy) => {
        latest =
          kind === 'move'
            ? moveArea(start, dx / rect.width, dy / rect.height)
            : resizeArea(start, start.w + dx / rect.width, start.h + dy / rect.height, { w: MIN_AREA_PX / rect.width, h: MIN_AREA_PX / rect.height });
        setLive({ id: p.space.id, area: latest });
      },
      (moved, cancelled) => {
        if (!moved) return;
        afterDrag();
        if (cancelled) {
          setLive(null);
          return;
        }
        void saveArea(p.space.id, latest).finally(() => setLive((cur) => (cur?.id === p.space.id ? null : cur)));
      },
    );
  };

  /** While arranging, a tray chip can be dragged onto the plan; without a move its press becomes a tap. */
  const trayDown = (item: PlanItem) => (e: ReactPointerEvent) => {
    if (!arranging || (e.pointerType === 'mouse' && e.button !== 0)) return;
    follow(
      e,
      detach,
      (_dx, _dy, at) => setDrag({ item, x: at.x, y: at.y, moved: true }),
      (moved, cancelled, at) => {
        setDrag(null);
        if (!moved) return;
        afterDrag();
        const rect = boardRect();
        if (cancelled || !rect || !inside(at, rect)) return;
        void putAt(item, at).then((ok) => ok && setSelected((cur) => (sameItem(cur, item) ? null : cur)));
      },
    );
  };

  /** With a tray item chosen, a tap on the plan puts it there (and does not open an area). */
  const onBoardClick = (e: ReactMouseEvent) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!selected) return;
    e.preventDefault();
    e.stopPropagation();
    const item = selected;
    void putAt(item, { x: e.clientX, y: e.clientY }).then((ok) => ok && setSelected((cur) => (sameItem(cur, item) ? null : cur)));
  };

  const onTrayClick = (item: PlanItem) => () => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    setSelected((cur) => (sameItem(cur, item) ? null : item));
  };

  const adopt = async () => {
    if (adopting) return;
    setAdopting(true);
    const aspect = size ? size.width / size.height : 1;
    try {
      const n = await adoptLoose(
        services,
        layout.loose.map((l) => ({ id: l.entry.id, pos: l.pos })),
        areas,
        aspect,
      );
      toast.show(adoptedText(n));
    } catch {
      toast.show(SAVE_FAILED, { tone: 'error' });
    } finally {
      setAdopting(false);
    }
  };

  const ghost = drag?.moved ? drag : null;
  const ghostSpace = ghost?.item.type === 'space' ? spaces.find((s) => s.id === ghost.item.id) : undefined;
  const ghostPlant = ghost?.item.type === 'plant' ? plants.find((p) => p.id === ghost.item.id) : undefined;
  const trayEmpty = layout.traySpaces.length === 0 && layout.trayPlants.length === 0;
  const nothing = spaces.length === 0 && plants.filter((p) => p.status === 'have').length === 0;
  const hint = selected ? HINTS[selected.type] : arranging ? HINTS.arrange : HINTS.view;

  return (
    <Screen name="garden-plan">
      <TopBar title="Floor plan" back={back} />
      <div className="ui-body plan-body">
        <div className="plan-bar">
          <button type="button" role="switch" aria-checked={arranging} className="plan-switch" onClick={() => setArranging(!arranging)} data-testid="act-arrange-plan">
            <span className="plan-switch__track" aria-hidden="true">
              <span className="plan-switch__knob" />
            </span>
            Arrange
          </button>
          <Button onClick={() => setChangeOpen(true)} data-testid="act-change-plan">
            Change picture
          </Button>
        </div>
        {/* Above the plan, so a garden from before spaces had areas meets this offer first. */}
        {layout.loose.length > 0 && layout.placed.length > 0 ? (
          <Card className="plan-adopt" data-testid="plan-adopt">
            <p className="plan-adopt__text">{adoptText(layout.loose.length)}</p>
            <Button variant="main" busy={adopting} onClick={() => void adopt()} data-testid="act-adopt-plants">
              Put them in
            </Button>
          </Card>
        ) : null}

        <p className="plan-hint" data-testid="plan-hint">
          {hint}
        </p>

        <div
          ref={board}
          className={['plan-board', arranging && 'plan-board--arrange', selected && 'plan-board--placing'].filter(Boolean).join(' ')}
          onClickCapture={onBoardClick}
          data-testid="plan-board"
        >
          <img className="plan-board__img" src={planUrl} alt="Your floor plan" draggable={false} data-testid="plan-image" />
          {sample
            ? DEMO_NAME_BOXES.map((b, i) => (
                // Invisible boxes over the drawn names, so a layout check can measure areas against them.
                <span
                  key={i}
                  className="plan-namebox"
                  aria-hidden="true"
                  style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                  data-name={b.name}
                  data-testid="plan-name-box"
                />
              ))
            : null}
          <PlanDrawing layout={layout} size={size} mode={arranging ? 'arrange' : 'view'} live={live} onAreaDown={gesture('move')} onResizeDown={gesture('resize')} />
        </div>
        {layout.placed.length > 0 ? (
          <ul className="plan-legend" aria-label="Spaces on the plan" data-testid="plan-legend">
            {layout.placed.map(({ space, plants: inIt }) => (
              <li key={space.id}>
                <Link className="plan-legend__row" to={demoPath(`/space/${space.id}`, demo)} data-testid={`plan-legend-${space.id}`}>
                  <span className="plan-legend__pin" aria-hidden="true">
                    {pinLetters(space.name)}
                  </span>
                  <span className="plan-legend__name">{space.name}</span>
                  <span className="plan-legend__count">· {plantCount(inIt.length)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {sample ? <p className="plan-note">A sample layout drawn for the demo. Change picture to use your own.</p> : null}

        <Card className={arranging ? 'plan-tray plan-tray--arrange' : 'plan-tray'} data-testid="plan-tray">
          <h2 className="plan-tray__title">Not on the plan yet</h2>
          {nothing ? (
            <p className="plan-tray__line">
              No spaces or plants yet. <Link to={demoPath('/garden', demo)}>Add them in My garden</Link>, then place them here.
            </p>
          ) : trayEmpty ? (
            <p className="plan-tray__line">Everything is on the plan. Switch Arrange on to move things around.</p>
          ) : (
            <>
              <p className="plan-tray__line">{arranging ? 'Drag one onto the plan, or tap it and then tap the plan.' : 'Tap one, then tap the plan: a space where it is, a plant on its space.'}</p>
              <ul className="plan-tray__list">
                {layout.traySpaces.map(({ space: s, count }) => {
                  const item: PlanItem = { type: 'space', id: s.id };
                  return (
                    <li key={s.id}>
                      <button type="button" className="plan-tray__item plan-tray__item--space" aria-pressed={sameItem(selected, item)} onClick={onTrayClick(item)} onPointerDown={trayDown(item)} data-testid={`tray-space-${s.id}`}>
                        <span className="plan-tray__name">{s.name}</span>
                        {count > 0 ? <span className="plan-tray__count">· {count}</span> : null}
                      </button>
                    </li>
                  );
                })}
                {layout.trayPlants.map((e) => {
                  const item: PlanItem = { type: 'plant', id: e.id };
                  const { name } = namesOf(e);
                  return (
                    <li key={e.id}>
                      <button type="button" className="plan-tray__item" aria-pressed={sameItem(selected, item)} onClick={onTrayClick(item)} onPointerDown={trayDown(item)} data-testid={`tray-plant-${e.id}`}>
                        <PlantThumb thumb={e.thumb} seed={e.id} size={36} />
                        <span className="plan-tray__name">{name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <Button className="plan-tray__new" onClick={() => setNewOpen(true)} data-testid="act-new-space-plan">
            New space
          </Button>
        </Card>
      </div>
      {ghost ? (
        <div className="plan-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          {ghostSpace ? <span className="plan-ghost__space">{pinLetters(ghostSpace.name)}</span> : null}
          {ghostPlant ? <PlantThumb thumb={ghostPlant.thumb} seed={ghostPlant.id} size={40} /> : null}
        </div>
      ) : null}
      <ReplaceSheet open={changeOpen} onClose={() => setChangeOpen(false)} />
      <NewSpaceSheet
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onSaved={(s) => {
          setNewOpen(false);
          setSelected({ type: 'space', id: s.id });
        }}
      />
    </Screen>
  );
}

function PlanLoader() {
  const { profile } = useServices();
  const { url, sample, failed } = usePlanUrl();
  const back = useBack();
  if (!profile?.planPhotoId && !url) return <NoPlan />;
  // The picture is gone (deleted elsewhere, or not readable): offer a new one.
  if (failed) return <NoPlan />;
  if (!url) {
    return (
      <Screen name="garden-plan">
        <TopBar title="Floor plan" back={back} />
        <div className="ui-body">
          <Spinner label="Loading the plan" />
        </div>
      </Screen>
    );
  }
  return <PlanView planUrl={url} sample={sample} />;
}

export function PlanScreen() {
  const { uid } = useServices();
  const back = useBack();
  if (!uid) {
    return (
      <Screen name="garden-plan">
        <TopBar title="Floor plan" back={back} />
        <div className="ui-body">
          <EmptyState title="Sign in to keep a floor plan" body="Your plan and where your spaces sit on it are kept with your garden." />
        </div>
      </Screen>
    );
  }
  return <PlanLoader />;
}
