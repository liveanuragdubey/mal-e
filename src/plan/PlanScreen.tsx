// The floor plan at `/garden/plan` (R-23): a picture of the flat's layout with space pins and plant
// markers. Arrange turns dragging on; off, a tap opens the plant or the space. What is not placed yet
// waits in a tray under the plan: drag it on (while arranging), or tap it and then tap the plan.
import { useEffect, useRef, useState, type CSSProperties, type RefObject, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { paths } from '../data/core/paths';
import { useCol, useServices } from '../data/core/services';
import type { PlantEntry, Space } from '../domain/types';
import { demoPath, namesOf } from '../garden/shared';
import { Button, Card, EmptyState, PhotoPicker, PlantThumb, Screen, Sheet, Spinner, TopBar, photoErrorText, useToast } from '../ui';
import { placeItem, setPlanPhoto, type PlanItem } from './actions';
import { DEMO_NAME_BOXES, DEMO_PLAN_POS, DEMO_PLAN_URL } from './demoPlan';
import { clusterOffsets, inside, isPos, spreadMarkers, toFraction, type PlanPos, type Size } from './geometry';
import './plan.css';

export const PLAN_EMPTY_TEXT = "Add a picture of your flat's layout: the builder's floor plan, or a sketch on paper.";

/** What the plan draws: spaces with a pin, plants with a marker (own position or around their pin), and the tray. */
export type PlanLayout = {
  pins: { space: Space; pos: PlanPos }[];
  marks: { entry: PlantEntry; pos: PlanPos; dx: number; dy: number }[];
  traySpaces: Space[];
  trayPlants: PlantEntry[];
};

/**
 * Sorts spaces and plants (status "have" only) into pins, markers and the tray. `fallback` gives a
 * position for a space that has none of its own (the demo's drawn plan).
 */
export function layoutPlan(spaces: Space[], plants: PlantEntry[], fallback: (s: Space) => PlanPos | undefined = () => undefined): PlanLayout {
  const byName = (a: { createdAt: number; id: string }, b: { createdAt: number; id: string }) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const pins: PlanLayout['pins'] = [];
  const traySpaces: Space[] = [];
  const pinAt = new Map<string, PlanPos>();
  for (const s of [...spaces].sort(byName)) {
    const pos = isPos(s.planPos) ? s.planPos : fallback(s);
    if (pos) {
      pins.push({ space: s, pos });
      pinAt.set(s.id, pos);
    } else traySpaces.push(s);
  }
  const marks: PlanLayout['marks'] = [];
  const trayPlants: PlantEntry[] = [];
  const clusters = new Map<string, PlantEntry[]>();
  for (const e of plants.filter((p) => p.status === 'have').sort(byName)) {
    if (isPos(e.planPos)) marks.push({ entry: e, pos: e.planPos, dx: 0, dy: 0 });
    else if (e.spaceId && pinAt.has(e.spaceId)) clusters.set(e.spaceId, [...(clusters.get(e.spaceId) ?? []), e]);
    else trayPlants.push(e);
  }
  for (const [spaceId, list] of clusters) {
    const pos = pinAt.get(spaceId)!;
    const offs = clusterOffsets(list.length);
    list.forEach((entry, i) => marks.push({ entry, pos, dx: offs[i]!.dx, dy: offs[i]!.dy }));
  }
  return { pins, marks, traySpaces, trayPlants };
}

/** Up to two letters for a space's round pin: the first letters of its first two words. */
export function pinLetters(name: string): string {
  const words = name.trim().split(/[\s_\/-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/**
 * Pixel nudges that keep every 44 px marker clear of the others and inside the plan, in the order
 * pins then plant markers. Without a measured plan (before layout, or under tests) nothing moves.
 */
export function markerNudges(layout: PlanLayout, size: Size | null): { pins: { dx: number; dy: number }[]; marks: { dx: number; dy: number }[] } {
  const want = [...layout.pins.map((p) => ({ pos: p.pos, dx: 0, dy: 0 })), ...layout.marks];
  if (!size || !(size.width > 0) || !(size.height > 0)) {
    return { pins: layout.pins.map(() => ({ dx: 0, dy: 0 })), marks: layout.marks.map((m) => ({ dx: m.dx, dy: m.dy })) };
  }
  const out = spreadMarkers(
    want.map((w) => ({ x: w.pos.x * size.width + w.dx, y: w.pos.y * size.height + w.dy })),
    size,
  ).map((c, i) => ({
    dx: Math.round((c.x - want[i]!.pos.x * size.width) * 10) / 10,
    dy: Math.round((c.y - want[i]!.pos.y * size.height) * 10) / 10,
  }));
  return { pins: out.slice(0, layout.pins.length), marks: out.slice(layout.pins.length) };
}

/** The plan's inner size in px (what % positions are measured against), kept current on resize. */
function useBoxSize(ref: RefObject<HTMLDivElement | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((prev) => (width > 0 && height > 0 ? (prev && prev.width === width && prev.height === height ? prev : { width, height }) : null));
    };
    read();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read);
      return () => window.removeEventListener('resize', read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

const at = (pos: PlanPos, dx = 0, dy = 0): CSSProperties => ({
  left: dx ? `calc(${pos.x * 100}% + ${dx}px)` : `${pos.x * 100}%`,
  top: dy ? `calc(${pos.y * 100}% + ${dy}px)` : `${pos.y * 100}%`,
});

type Drag = { item: PlanItem; x: number; y: number; moved: boolean; fromTray: boolean };
const sameItem = (a: PlanItem | null, b: PlanItem) => !!a && a.type === b.type && a.id === b.id;
const MOVE_PX = 6;

function NoPlan() {
  const services = useServices();
  const toast = useToast();
  const navigate = useNavigate();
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
      <TopBar title="Floor plan" back={() => navigate(demoPath('/garden', services.demo))} />
      <div className="ui-body plan-body">
        <EmptyState
          testId="plan-empty"
          title="No floor plan yet"
          body={PLAN_EMPTY_TEXT}
          action={busy ? <Spinner label="Saving the picture" /> : <PhotoPicker onPick={(f) => void pick(f)} testId="plan" cameraLabel="Take a photo of it" libraryLabel="Choose a picture" />}
        />
        <p className="plan-note">The picture stays private to you. Then drag your spaces and plants onto it.</p>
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
      toast.show('New plan saved. Your pins stay where they were.');
      onClose();
    } catch (e) {
      toast.show(photoErrorText(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Change the plan picture" testId="sheet-change-plan">
      <p className="plan-note">The old picture is deleted. Pins keep their places, so a picture of the same layout lines up best.</p>
      {busy ? <Spinner label="Saving the picture" /> : <PhotoPicker onPick={(f) => void pick(f)} testId="plan" cameraLabel="Take a photo of it" libraryLabel="Choose a picture" />}
    </Sheet>
  );
}

function PlanView({ planUrl, sample }: { planUrl: string; sample: boolean }) {
  const services = useServices();
  const { uid, demo } = services;
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const arranging = params.get('arrange') === '1';
  const { rows: spaces } = useCol<Space>(uid ? paths.spaces(uid) : null);
  const { rows: plants } = useCol<PlantEntry>(uid ? paths.plants(uid) : null, { where: [['status', '==', 'have']] });
  const [selected, setSelected] = useState<PlanItem | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const detach = useRef<(() => void) | null>(null);

  useEffect(() => () => detach.current?.(), []);

  const layout = layoutPlan(spaces, plants, sample ? (s) => DEMO_PLAN_POS[s.id] : undefined);
  const size = useBoxSize(board);
  const nudge = markerNudges(layout, size);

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

  const place = async (item: PlanItem, pointer: { x: number; y: number }) => {
    const el = board.current;
    if (!el) return;
    const pos = toFraction(pointer, el.getBoundingClientRect());
    try {
      await placeItem(services, item, pos);
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    }
  };

  /** Starts following the pointer for a marker, or for a tray item while arranging. */
  const startDrag = (item: PlanItem, fromTray: boolean) => (e: ReactPointerEvent) => {
    if (!arranging || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!fromTray) e.preventDefault();
    detach.current?.();
    const d: Drag = { item, x: e.clientX, y: e.clientY, moved: false, fromTray };
    dragRef.current = d;
    if (!fromTray) setDrag(d);
    const move = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const moved = cur.moved || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > MOVE_PX;
      const next = { ...cur, x: ev.clientX, y: ev.clientY, moved };
      dragRef.current = next;
      if (moved) setDrag(next);
    };
    const end = (ev: PointerEvent, cancel: boolean) => {
      const cur = dragRef.current;
      stop();
      if (!cur) return;
      const p = { x: ev.clientX, y: ev.clientY };
      // A drag ends with a click on whatever is under the finger; let that one pass unanswered.
      if (cur.moved) {
        swallowClick.current = true;
        window.setTimeout(() => (swallowClick.current = false), 0);
      }
      if (!cancel && cur.moved && board.current && inside(p, board.current.getBoundingClientRect())) void place(cur.item, p);
      // Without a move, a marker's press is only a press; a tray item's press becomes a tap (select).
    };
    const up = (ev: PointerEvent) => end(ev, false);
    const cancel = (ev: PointerEvent) => end(ev, true);
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      dragRef.current = null;
      detach.current = null;
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    detach.current = stop;
  };

  /** With a tray item chosen, a tap on the plan places it there (and does not open a marker). */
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
    setSelected(null);
    void place(item, { x: e.clientX, y: e.clientY });
  };

  const onTrayClick = (item: PlanItem) => () => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    setSelected((cur) => (sameItem(cur, item) ? null : item));
  };

  const dragging = (item: PlanItem) => !!drag?.moved && sameItem(drag.item, item);
  const ghost = drag?.moved ? drag : null;
  const ghostSpace = ghost?.item.type === 'space' ? spaces.find((s) => s.id === ghost.item.id) : undefined;
  const ghostPlant = ghost?.item.type === 'plant' ? plants.find((p) => p.id === ghost.item.id) : undefined;
  const trayEmpty = layout.traySpaces.length === 0 && layout.trayPlants.length === 0;
  const nothing = spaces.length === 0 && plants.filter((p) => p.status === 'have').length === 0;

  return (
    <Screen name="garden-plan">
      <TopBar title="Floor plan" back={() => navigate(demoPath('/garden', demo))} />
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
        <p className="plan-hint" data-testid="plan-hint">
          {selected
            ? 'Now tap the plan where it lives.'
            : arranging
              ? 'Drag pins and plants to where they live. Switch Arrange off when done.'
              : 'Tap a pin to open the space, or a plant to open its page.'}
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
                // Invisible boxes over the drawn names, so a layout check can measure pins against them.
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
          {layout.pins.map(({ space, pos }, i) => {
            const item: PlanItem = { type: 'space', id: space.id };
            const cls = ['plan-mark', 'plan-pin', dragging(item) && 'plan-mark--dragging'].filter(Boolean).join(' ');
            const style = at(pos, nudge.pins[i]!.dx, nudge.pins[i]!.dy);
            const letters = <span aria-hidden="true">{pinLetters(space.name)}</span>;
            return arranging ? (
              <button key={space.id} type="button" className={cls} style={style} onPointerDown={startDrag(item, false)} aria-label={`Move ${space.name}`} data-testid={`plan-space-${space.id}`}>
                {letters}
              </button>
            ) : (
              <Link key={space.id} className={cls} style={style} to={demoPath(`/space/${space.id}`, demo)} aria-label={space.name} draggable={false} data-testid={`plan-space-${space.id}`}>
                {letters}
              </Link>
            );
          })}
          {layout.marks.map(({ entry, pos }, i) => {
            const { dx, dy } = nudge.marks[i]!;
            const item: PlanItem = { type: 'plant', id: entry.id };
            const { name } = namesOf(entry);
            const cls = ['plan-mark', 'plan-plant', dragging(item) && 'plan-mark--dragging'].filter(Boolean).join(' ');
            const thumb = <PlantThumb thumb={entry.thumb} seed={entry.id} size={40} />;
            return arranging ? (
              <button key={entry.id} type="button" className={cls} style={at(pos, dx, dy)} onPointerDown={startDrag(item, false)} aria-label={`Move ${name}`} data-testid={`plan-plant-${entry.id}`}>
                {thumb}
              </button>
            ) : (
              <Link key={entry.id} className={cls} style={at(pos, dx, dy)} to={demoPath(`/garden/plant/${entry.id}`, demo)} aria-label={name} draggable={false} data-testid={`plan-plant-${entry.id}`}>
                {thumb}
              </Link>
            );
          })}
        </div>
        {layout.pins.length > 0 ? (
          <ul className="plan-legend" aria-label="Spaces on the plan" data-testid="plan-legend">
            {layout.pins.map(({ space }) => (
              <li key={space.id} className="plan-legend__item">
                <span className="plan-legend__pin" aria-hidden="true">
                  {pinLetters(space.name)}
                </span>
                <span className="plan-legend__name">{space.name}</span>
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
              <p className="plan-tray__line">{arranging ? 'Drag one onto the plan, or tap it and then tap the plan.' : 'Tap one, then tap the plan where it lives.'}</p>
              <ul className="plan-tray__list">
                {layout.traySpaces.map((s) => {
                  const item: PlanItem = { type: 'space', id: s.id };
                  return (
                    <li key={s.id}>
                      <button type="button" className="plan-tray__item plan-tray__item--space" aria-pressed={sameItem(selected, item)} onClick={onTrayClick(item)} onPointerDown={startDrag(item, true)} data-testid={`tray-space-${s.id}`}>
                        <span className="plan-tray__name">{s.name}</span>
                      </button>
                    </li>
                  );
                })}
                {layout.trayPlants.map((e) => {
                  const item: PlanItem = { type: 'plant', id: e.id };
                  const { name } = namesOf(e);
                  return (
                    <li key={e.id}>
                      <button type="button" className="plan-tray__item" aria-pressed={sameItem(selected, item)} onClick={onTrayClick(item)} onPointerDown={startDrag(item, true)} data-testid={`tray-plant-${e.id}`}>
                        <PlantThumb thumb={e.thumb} seed={e.id} size={36} />
                        <span className="plan-tray__name">{name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Card>
      </div>
      {ghost ? (
        <div className="plan-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          {ghostSpace ? <span className="plan-pin plan-mark" style={{ position: 'static', transform: 'none' }}>{pinLetters(ghostSpace.name)}</span> : null}
          {ghostPlant ? <PlantThumb thumb={ghostPlant.thumb} seed={ghostPlant.id} size={40} /> : null}
        </div>
      ) : null}
      <ReplaceSheet open={changeOpen} onClose={() => setChangeOpen(false)} />
    </Screen>
  );
}

/** Loads the plan picture's address; the demo falls back to its drawn layout. */
function usePlanUrl(): { url: string | null; sample: boolean; failed: boolean } {
  const { profile, photos, demo } = useServices();
  const id = profile?.planPhotoId ?? null;
  const [loaded, setLoaded] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    photos.url(id).then(
      (url) => live && setLoaded({ id, url }),
      () => live && setLoaded({ id, url: null }),
    );
    return () => {
      live = false;
    };
  }, [id, photos]);
  if (!id) return { url: demo ? DEMO_PLAN_URL : null, sample: demo, failed: false };
  if (loaded?.id !== id) return { url: null, sample: false, failed: false };
  return { url: loaded.url, sample: false, failed: loaded.url === null };
}

function PlanLoader() {
  const { profile, demo } = useServices();
  const { url, sample, failed } = usePlanUrl();
  const navigate = useNavigate();
  if (!profile?.planPhotoId && !url) return <NoPlan />;
  if (failed) {
    // The picture is gone (deleted elsewhere, or not readable): offer a new one.
    return <NoPlan />;
  }
  if (!url) {
    return (
      <Screen name="garden-plan">
        <TopBar title="Floor plan" back={() => navigate(demoPath('/garden', demo))} />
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
  if (!uid) {
    return (
      <Screen name="garden-plan">
        <TopBar title="Floor plan" />
        <div className="ui-body">
          <EmptyState title="Sign in to keep a floor plan" body="Your plan and where your plants sit on it are kept with your garden." />
        </div>
      </Screen>
    );
  }
  return <PlanLoader />;
}
