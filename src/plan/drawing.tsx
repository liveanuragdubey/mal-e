// The floor plan's drawing (s56, R-23), shared by the plan screen and My garden's preview so the two
// never disagree: each space is a marked area with a letters tag, and its plants are drawn inside the
// area, as thumbs when there is room and as dots when there is not. The area is the only tap target:
// plant markers never take a tap (see SpaceArea).
import { useEffect, useLayoutEffect, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useServices } from '../data/core/services';
import type { PlanArea, PlantEntry, Space } from '../domain/types';
import { demoPath } from '../garden/shared';
import { PlantThumb } from '../ui';
import { areaOf, fallbackGrid, fitMarkers, isArea } from './areas';
import { DEMO_PLAN_AREA, DEMO_PLAN_URL } from './demoPlan';
import { isPos, type PlanPos, type Size } from './geometry';

/** A space on the plan with its area and its plants (status "have"). */
export type PlacedSpace = { space: Space; area: PlanArea; plants: PlantEntry[] };

/** What the plan draws, and what waits in the tray. */
export type PlanLayout = {
  placed: PlacedSpace[];
  /** Plants with an old position of their own (before s56) and no space on the plan: drawn as a dot there. */
  loose: { entry: PlantEntry; pos: PlanPos }[];
  /** Spaces with no area, with how many plants they hold. */
  traySpaces: { space: Space; count: number }[];
  /** Plants with no space, or whose space is gone (loose plants included). */
  trayPlants: PlantEntry[];
};

const byAge = (a: { createdAt: number; id: string }, b: { createdAt: number; id: string }) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

/**
 * The area a space is drawn at. On the demo's drawn sample plan, a demo space with no area of its own
 * takes its room from the drawing (the seed's old pins would only give a default box).
 */
export function spaceArea(space: Space, demoAreas?: Record<string, PlanArea> | null): PlanArea | null {
  const room = demoAreas?.[space.id];
  if (!isArea(space.planArea) && room) return areaOf({}, room);
  return areaOf(space);
}

/** Sorts spaces and plants (status "have" only) into areas, loose dots and the tray. */
export function layoutPlan(spaces: Space[], plants: PlantEntry[], demoAreas?: Record<string, PlanArea> | null): PlanLayout {
  const placed: PlacedSpace[] = [];
  const traySpaces: PlanLayout['traySpaces'] = [];
  const onPlan = new Map<string, PlacedSpace>();
  const known = new Set(spaces.map((s) => s.id));
  const have = plants.filter((p) => p.status === 'have').sort(byAge);
  for (const s of [...spaces].sort(byAge)) {
    const area = spaceArea(s, demoAreas);
    if (area) {
      const p: PlacedSpace = { space: s, area, plants: [] };
      placed.push(p);
      onPlan.set(s.id, p);
    } else traySpaces.push({ space: s, count: have.filter((e) => e.spaceId === s.id).length });
  }
  const loose: PlanLayout['loose'] = [];
  const trayPlants: PlantEntry[] = [];
  for (const e of have) {
    const home = e.spaceId ? onPlan.get(e.spaceId) : undefined;
    if (home) home.plants.push(e);
    else if (isPos(e.planPos)) {
      loose.push({ entry: e, pos: e.planPos });
      trayPlants.push(e);
    } else if (!e.spaceId || !known.has(e.spaceId)) trayPlants.push(e);
    // A plant whose space exists but is not on the plan comes with its space.
  }
  return { placed, loose, traySpaces, trayPlants };
}

/** Up to two letters for a space's tag: the first letters of its first two words. */
export function pinLetters(name: string): string {
  const words = name.trim().split(/[\s_/-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** "3 plants", "1 plant", "No plants yet". */
export function plantCount(n: number): string {
  return n === 0 ? 'No plants yet' : n === 1 ? '1 plant' : `${n} plants`;
}

/** An element's inner size in px (what % positions are measured against), kept current on resize. */
export function useBoxSize(ref: RefObject<HTMLElement | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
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

/** Loads the plan picture's address; the demo with no picture of its own shows the drawn sample. */
export function usePlanUrl(): { id: string | null; url: string | null; sample: boolean; failed: boolean } {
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
  if (!id) return { id: null, url: demo ? DEMO_PLAN_URL : null, sample: demo, failed: false };
  if (loaded?.id !== id) return { id, url: null, sample: false, failed: false };
  return { id, url: loaded.url, sample: false, failed: loaded.url === null };
}

/** The demo's areas when the drawn sample is shown, else none. */
export const demoAreasFor = (sample: boolean) => (sample ? DEMO_PLAN_AREA : null);

/** Back on the plan screen: one step back in history, or My garden when the plan was opened directly. */
export function useBack(): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  const { demo } = useServices();
  return () => {
    if (location.key !== 'default') navigate(-1);
    else navigate(demoPath('/garden', demo), { replace: true });
  };
}

const pct = (v: number) => `${Math.round(v * 1_000_000) / 10_000}%`;
const boxStyle = (a: PlanArea): CSSProperties => ({ left: pct(a.x), top: pct(a.y), width: pct(a.w), height: pct(a.h) });

/** The smallest an area may be made, in px each way. */
export const MIN_AREA_PX = 28;
/** The corner the name tag covers when it sits inside an area (two letters at 11 px, 18 px high), with a pixel of air. */
const TAG_BOX = { width: 31, height: 19 };
/** Areas narrower or shorter than this carry their tag above the box. */
const TAG_OUT_UNDER = { width: 60, height: 50 };
/** From this size up a plant's marker shows its picture; below it, a plain dot. */
export const THUMB_MIN = 28;
const HANDLE_HALF = 22;
const KNOB = 18;
const TAP = 44;

type Mode = 'view' | 'arrange' | 'preview';

export type DrawingProps = {
  layout: PlanLayout;
  /** The board's measured inner size; null before it is measured (and under jsdom). */
  size: Size | null;
  mode: Mode;
  /** The area being moved or resized right now, drawn at its live size. */
  live?: { id: string; area: PlanArea } | null;
  onAreaDown?: (placed: PlacedSpace) => (e: ReactPointerEvent) => void;
  onResizeDown?: (placed: PlacedSpace) => (e: ReactPointerEvent) => void;
};

/** The areas, their tags and their plants' markers (and loose plants' dots), laid over the picture. */
export function PlanDrawing({ layout, size, mode, live, onAreaDown, onResizeDown }: DrawingProps) {
  const { demo } = useServices();
  return (
    <>
      {layout.placed.map((p) => {
        const area = live?.id === p.space.id ? live.area : p.area;
        return <SpaceArea key={p.space.id} placed={p} area={area} size={size} mode={mode} demo={demo} onAreaDown={onAreaDown} onResizeDown={onResizeDown} />;
      })}
      {layout.loose.map(({ entry, pos }) => (
        <span
          key={entry.id}
          className="plan-marker plan-marker--dot plan-loose"
          aria-hidden="true"
          style={{ left: pct(pos.x), top: pct(pos.y), width: 14, height: 14 }}
          data-size={14}
          data-testid={`plan-loose-${entry.id}`}
        />
      ))}
    </>
  );
}

function SpaceArea({ placed, area, size, mode, demo, onAreaDown, onResizeDown }: { placed: PlacedSpace; area: PlanArea; size: Size | null; mode: Mode; demo: boolean } & Pick<DrawingProps, 'onAreaDown' | 'onResizeDown'>) {
  const { space, plants } = placed;
  const px = size ? { width: area.w * size.width, height: area.h * size.height } : null;
  // The name tag: on a small area it sits just above the box, like a folder's tab, so the whole box is
  // left for the plants; on a roomy one (or one at the picture's top edge) it sits inside the top-left
  // corner and the markers keep clear of it.
  const tagOut = !!px && !!size && (px.width < TAG_OUT_UNDER.width || px.height < TAG_OUT_UNDER.height) && area.y * size.height >= TAG_BOX.height;
  const fit = px ? fitMarkers(px, plants.length, tagOut ? undefined : TAG_BOX) : null;
  const hidden = fit ? fit.hidden : 0;
  const small = px ? px.width < TAP || px.height < TAP : false;
  const common = {
    'aria-label': mode === 'preview' ? undefined : space.name,
    'data-plants': plants.length,
    'data-testid': `plan-space-${space.id}`,
  };

  // A plant's marker is drawn, never tapped, at every size: it is a span hidden from readers with no
  // pointer events, so a tap on it lands on the area under it and opens the space, whose page lists
  // its plants. A 44 px marker that was its own link sat on top of the area's link (wave 24: two
  // tap targets on one spot, an overlap fault at 430 px and on any roomy area).
  const markers = plants.map((entry, i) => {
    let style: CSSProperties;
    let s: number;
    if (fit) {
      const pt = fit.points[i];
      if (!pt) return null;
      s = fit.size;
      style = { left: pt.x, top: pt.y, width: s, height: s };
    } else {
      const pt = fallbackGrid(plants.length)[i]!;
      s = 14;
      style = { left: `${pt.x}%`, top: `${pt.y}%`, width: s, height: s };
    }
    const id = `plan-plant-${entry.id}`;
    if (s < THUMB_MIN) {
      return <span key={entry.id} className={s <= 10 ? 'plan-marker plan-marker--dot plan-marker--tiny' : 'plan-marker plan-marker--dot'} aria-hidden="true" style={style} data-size={s} data-testid={id} />;
    }
    return (
      <span key={entry.id} className="plan-marker plan-marker--thumb" aria-hidden="true" style={style} data-size={s} data-testid={id}>
        <PlantThumb thumb={entry.thumb} seed={entry.id} size={s} />
      </span>
    );
  });

  let areaEl;
  if (mode === 'view') {
    areaEl = <Link className="plan-area" to={demoPath(`/space/${space.id}`, demo)} draggable={false} data-tap-ok={small ? '' : undefined} {...common} />;
  } else if (mode === 'arrange') {
    areaEl = <div className="plan-area plan-area--arrange" role="group" onPointerDown={onAreaDown?.(placed)} {...common} />;
  } else {
    areaEl = <span className="plan-area" {...common} />;
  }

  // The resize knob sits on the bottom-right corner; its 44 px hit box is kept inside the board.
  let handle = null;
  if (mode === 'arrange') {
    const room = size ? { r: (1 - area.x - area.w) * size.width, b: (1 - area.y - area.h) * size.height } : { r: HANDLE_HALF, b: HANDLE_HALF };
    const out = { r: Math.max(0, Math.min(HANDLE_HALF, room.r)), b: Math.max(0, Math.min(HANDLE_HALF, room.b)) };
    handle = (
      <button
        type="button"
        className="plan-resize"
        style={{ right: -out.r, bottom: -out.b }}
        aria-label={`Resize ${space.name}`}
        onPointerDown={onResizeDown?.(placed)}
        data-testid={`plan-resize-${space.id}`}
      >
        <span className="plan-resize__knob" aria-hidden="true" style={{ left: TAP - out.r - KNOB / 2, top: TAP - out.b - KNOB / 2 }} />
      </button>
    );
  }

  return (
    <div className={mode === 'arrange' ? 'plan-space plan-space--arrange' : 'plan-space'} style={boxStyle(area)}>
      {areaEl}
      <span className={tagOut ? 'plan-area__tag plan-area__tag--out' : 'plan-area__tag'} aria-hidden="true">
        {pinLetters(space.name)}
        {hidden > 0 ? <span className="plan-area__more">+{hidden}</span> : null}
      </span>
      {markers}
      {handle}
    </div>
  );
}
