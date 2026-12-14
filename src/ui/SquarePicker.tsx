// The square chooser (wave 26, s62): the whole photo with a square frame over it; the square is what
// the photo's small picture (thumbnail) shows. Drag the frame to move it, pinch or the slider to resize
// it, arrow keys move it when it has focus. Closing cancels the pick altogether.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { fitSquare } from '../data/core/photos';
import type { PhotoSquare } from '../domain/types';
import { Button, IconButton } from './components';
import { IconClose } from './icons';
import './photo.css';

export const SQUARE_TITLE = 'Choose the small picture';
export const SQUARE_HINT = 'This square shows in lists. The whole photo is kept.';
/** The smallest square the chooser offers, as a fraction of the shorter edge. */
export const SQUARE_MIN = 0.25;
/** One arrow-key step, as a fraction of the photo's width or height (Shift: five steps). */
const KEY_STEP = 0.02;

/* ---------- Escape for stacked layers ---------- */

// The viewer and the chooser can be open at once, over a Sheet. Escape closes only the top one: one
// capture listener on window calls the newest layer and stops the key before any Sheet hears it.
const layers: (() => void)[] = [];

function onLayerKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || layers.length === 0) return;
  e.stopPropagation();
  e.preventDefault();
  layers[layers.length - 1]!();
}

/** While `open`, Escape calls `onClose` when this is the newest open layer, and reaches nothing else. */
export function useLayerEscape(open: boolean, onClose: () => void) {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const fn = () => latest.current();
    layers.push(fn);
    if (layers.length === 1) window.addEventListener('keydown', onLayerKey, true);
    return () => {
      const i = layers.lastIndexOf(fn);
      if (i >= 0) layers.splice(i, 1);
      if (layers.length === 0) window.removeEventListener('keydown', onLayerKey, true);
    };
  }, [open]);
}

/* ---------- the chooser ---------- */

type Dims = { w: number; h: number };

/** The square's side as fractions of the photo's width and height. */
function sides(d: Dims, size: number): { sx: number; sy: number } {
  const short = Math.min(d.w, d.h);
  return { sx: (size * short) / d.w, sy: (size * short) / d.h };
}

/** The square resized to `size` around its centre, kept inside the photo. */
function resized(d: Dims, from: PhotoSquare, size: number): PhotoSquare {
  const before = sides(d, from.size);
  const next = Math.min(1, Math.max(SQUARE_MIN, size));
  const after = sides(d, next);
  const cx = from.x + before.sx / 2;
  const cy = from.y + before.sy / 2;
  return fitSquare(d.w, d.h, { x: cx - after.sx / 2, y: cy - after.sy / 2, size: next });
}

const round = (v: number) => Math.round(v * 10_000) / 10_000;
const pct = (v: number) => `${round(v * 100)}%`;

export type SquarePickerProps = {
  open: boolean;
  /** The photo to choose from: an object URL of a picked file, or a stored photo's URL. */
  src: string | null | undefined;
  /** Runs with the chosen square after "Use this square" or "Use the middle". */
  onUse: (square: PhotoSquare) => void;
  /** Close, Escape or a tap on the scrim: the pick is cancelled. */
  onClose: () => void;
  /** A save of the square is running: the buttons wait. */
  busy?: boolean;
  /** A message to show, for example when saving the square failed. */
  error?: string | null;
  /** Where the frame starts; without it, the largest centred square. */
  initial?: PhotoSquare | null;
};

export function SquarePicker(props: SquarePickerProps) {
  useLayerEscape(props.open, props.onClose);
  if (!props.open || typeof document === 'undefined') return null;
  return createPortal(<SquareSheet key={props.src ?? ''} {...props} />, document.body);
}

function SquareSheet({ src, onUse, onClose, busy, error, initial }: SquarePickerProps) {
  // Until the image loads its shape is unknown; a square stands in, so the frame and keys still work.
  const [dims, setDims] = useState<Dims | null>(null);
  const [chosen, setChosen] = useState<PhotoSquare | null>(initial ?? null);
  const d: Dims = dims ?? { w: 1, h: 1 };
  const sq = fitSquare(d.w, d.h, chosen);
  const { sx, sy } = sides(d, sq.size);

  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: 'drag'; x0: number; y0: number; from: PhotoSquare } | { kind: 'pinch'; d0: number; from: PhotoSquare } | null>(null);

  const box = () => {
    const r = stage.current?.getBoundingClientRect();
    return { w: r && r.width > 0 ? r.width : 1, h: r && r.height > 0 ? r.height : 1 };
  };
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.current?.setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 2) gesture.current = { kind: 'pinch', d0: spread(), from: sq };
    else if (pointers.current.size === 1 && (e.target as HTMLElement).closest('.photo-square__frame')) {
      gesture.current = { kind: 'drag', x0: e.clientX, y0: e.clientY, from: sq };
    }
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'drag') {
      const b = box();
      setChosen(fitSquare(d.w, d.h, { x: g.from.x + (e.clientX - g.x0) / b.w, y: g.from.y + (e.clientY - g.y0) / b.h, size: g.from.size }));
    } else if (g.d0 > 0) {
      setChosen(resized(d, g.from, (g.from.size * spread()) / g.d0));
    }
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    // Lifting one finger of a pinch ends the gesture; the other finger starts nothing until it lifts.
    gesture.current = null;
  };

  const key = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP * 5 : KEY_STEP;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const v = by[e.key];
    if (!v) return;
    e.preventDefault();
    setChosen(fitSquare(d.w, d.h, { x: sq.x + v[0], y: sq.y + v[1], size: sq.size }));
  };

  const use = (s: PhotoSquare) => onUse({ x: round(s.x), y: round(s.y), size: round(s.size) });
  const ratio = d.w / d.h;

  return (
    <>
      <div className="ui-scrim photo-square__scrim" onClick={busy ? undefined : onClose} />
      <section className="ui-sheet photo-square" role="dialog" aria-modal="true" aria-label={SQUARE_TITLE} data-testid="sheet-square">
        <div className="ui-sheet__head">
          <h2 className="ui-sheet__title">{SQUARE_TITLE}</h2>
          <IconButton label="Close" onClick={onClose} disabled={busy} data-testid="act-close-square">
            <IconClose />
          </IconButton>
        </div>
        <div className="ui-sheet__body">
          <div
            ref={stage}
            className="photo-square__stage"
            style={{ aspectRatio: `${d.w} / ${d.h}`, width: `min(100%, calc(var(--square-stage-h) * ${round(ratio)}))` }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            data-testid="square-stage"
          >
            {src ? (
              <img
                className="photo-square__img"
                src={src}
                alt=""
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) setDims({ w: img.naturalWidth, h: img.naturalHeight });
                }}
              />
            ) : null}
            <div
              className="photo-square__frame"
              style={{ left: pct(sq.x), top: pct(sq.y), width: pct(sx), height: pct(sy) }}
              tabIndex={0}
              role="group"
              aria-label="The square. Drag it, or use the arrow keys, to move it."
              onKeyDown={key}
              data-testid="square-frame"
              data-x={round(sq.x)}
              data-y={round(sq.y)}
              data-size={round(sq.size)}
            />
          </div>
          <p className="photo-square__hint">{SQUARE_HINT}</p>
          <label className="photo-square__size">
            <span>Square size</span>
            <input
              type="range"
              min={SQUARE_MIN}
              max={1}
              step={0.01}
              value={round(sq.size)}
              onChange={(e) => setChosen(resized(d, sq, Number(e.currentTarget.value)))}
              data-testid="input-square-size"
            />
          </label>
          {error ? (
            <p className="photo-square__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="photo-square__actions">
            <Button variant="plain" disabled={busy} onClick={() => use(fitSquare(d.w, d.h))} data-testid="act-square-middle">
              Use the middle
            </Button>
            <Button variant="main" busy={busy} disabled={busy} onClick={() => use(sq)} data-testid="act-use-square">
              Use this square
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
