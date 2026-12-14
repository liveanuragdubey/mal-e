// The photo viewer (wave 26, s62): a photo full screen and whole, on the light surface of the app.
// Pinch or double-tap to zoom (2x, again to go back), drag to pan while zoomed. Close, Escape or the
// phone's Back close it. With `onChangeSquare` the owner may choose the square its small picture shows.
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PhotoSquare } from '../domain/types';
import { Button, IconButton, Spinner } from './components';
import { IconClose } from './icons';
import { SquarePicker, useLayerEscape } from './SquarePicker';
import './photo.css';

export const CHANGE_SQUARE_LABEL = 'Change the small picture';
/** The toast after a new small picture was saved. */
export const SQUARE_CHANGED = 'Small picture changed.';
export const CHANGE_SQUARE_FAILED = 'The small picture did not change. Check the connection and try again.';

const MAX_ZOOM = 4;
const DOUBLE_TAP_MS = 320;
const TAP_SLOP = 12;

type View = { s: number; tx: number; ty: number };
const WHOLE: View = { s: 1, tx: 0, ty: 0 };

export type PhotoViewerProps = {
  open: boolean;
  /** The full photo's URL; while it is loading, a spinner shows. */
  src: string | null | undefined;
  alt: string;
  onClose: () => void;
  /**
   * The owner's "Change the small picture": runs with the chosen square and saves the new thumbnail.
   * A rejection keeps the chooser open with a message.
   */
  onChangeSquare?: (square: PhotoSquare) => Promise<void> | void;
};

export function PhotoViewer(props: PhotoViewerProps) {
  useLayerEscape(props.open, props.onClose);
  useBackCloses(props.open, props.onClose);
  if (!props.open || typeof document === 'undefined') return null;
  return createPortal(<ViewerBody {...props} />, document.body);
}

/**
 * The phone's Back closes the viewer: opening adds a history entry that keeps the router's own state,
 * so the route does not change; Back pops it. Closing any other way takes that entry off again.
 */
function useBackCloses(open: boolean, onClose: () => void) {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const prior = window.history.state as Record<string, unknown> | null;
    window.history.pushState({ ...(prior ?? {}), photoViewer: true }, '');
    let popped = false;
    const onPop = () => {
      popped = true;
      latest.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      const state = window.history.state as { photoViewer?: boolean } | null;
      if (!popped && state?.photoViewer) window.history.back();
    };
  }, [open]);
}

function ViewerBody({ src, alt, onClose, onChangeSquare }: PhotoViewerProps) {
  const [view, setView] = useState<View>(WHOLE);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: 'pan'; x0: number; y0: number; from: View } | { kind: 'pinch'; d0: number; from: View } | null>(null);
  const tap = useRef<{ x: number; y: number; at: number; moved: boolean } | null>(null);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastToggle = useRef(-Infinity); // when a double tap last zoomed

  useEffect(() => close.current?.focus(), []);

  /** Keeps the zoomed photo over the stage: no pan past its edges, none at all when whole. */
  const held = (v: View): View => {
    const s = Math.min(MAX_ZOOM, Math.max(1, v.s));
    if (s <= 1.001) return WHOLE;
    const r = stage.current?.getBoundingClientRect();
    const mx = r ? ((s - 1) * r.width) / 2 : 0;
    const my = r ? ((s - 1) * r.height) / 2 : 0;
    return { s, tx: Math.min(mx, Math.max(-mx, v.tx)), ty: Math.min(my, Math.max(-my, v.ty)) };
  };
  const toggle = (touchAt?: number) => {
    if (touchAt !== undefined) lastToggle.current = touchAt;
    setView((v) => (v.s > 1 ? WHOLE : held({ s: 2, tx: 0, ty: 0 })));
  };
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.current?.setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 2) {
      gesture.current = { kind: 'pinch', d0: spread(), from: view };
      tap.current = null;
    } else if (pointers.current.size === 1) {
      gesture.current = view.s > 1 ? { kind: 'pan', x0: e.clientX, y0: e.clientY, from: view } : null;
      tap.current = { x: e.clientX, y: e.clientY, at: e.timeStamp, moved: false };
    }
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const t = tap.current;
    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_SLOP) t.moved = true;
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pan') setView(held({ s: g.from.s, tx: g.from.tx + e.clientX - g.x0, ty: g.from.ty + e.clientY - g.y0 }));
    else if (g.d0 > 0) setView(held({ ...g.from, s: (g.from.s * spread()) / g.d0 }));
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    gesture.current = null;
    const t = tap.current;
    tap.current = null;
    // A mouse's double click comes through onDoubleClick; fingers and pens are counted here.
    if (!t || t.moved || e.pointerType === 'mouse' || pointers.current.size > 0) return;
    const prev = lastTap.current;
    if (prev && t.at - prev.at < DOUBLE_TAP_MS && Math.hypot(t.x - prev.x, t.y - prev.y) < TAP_SLOP * 3) {
      lastTap.current = null;
      toggle(e.timeStamp);
    } else lastTap.current = { x: t.x, y: t.y, at: t.at };
  };
  const dbl = (e: ReactMouseEvent<HTMLDivElement>) => {
    // A browser that also sends dblclick after a double tap gets one toggle, not two.
    if (e.timeStamp - lastToggle.current < 500) return;
    toggle();
  };

  const use = async (square: PhotoSquare) => {
    if (!onChangeSquare) return;
    setBusy(true);
    setError(null);
    try {
      await onChangeSquare(square);
      setChoosing(false);
    } catch {
      setError(CHANGE_SQUARE_FAILED);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="ui-col-fixed photo-viewer" role="dialog" aria-modal="true" aria-label={alt || 'Photo'} data-testid="photo-viewer" data-zoom={view.s}>
        <div className="photo-viewer__bar">
          <IconButton ref={close} label="Close" onClick={onClose} data-testid="act-close-photo">
            <IconClose />
          </IconButton>
        </div>
        <div
          ref={stage}
          className="photo-viewer__stage"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onDoubleClick={dbl}
          data-testid="photo-viewer-stage"
        >
          {src ? (
            <img
              className="photo-viewer__img"
              src={src}
              alt={alt}
              draggable={false}
              style={{ transform: `translate(${Math.round(view.tx)}px, ${Math.round(view.ty)}px) scale(${Math.round(view.s * 1000) / 1000})` }}
              data-testid="photo-viewer-img"
            />
          ) : (
            <Spinner label="Loading the photo" />
          )}
        </div>
        {onChangeSquare ? (
          <div className="photo-viewer__foot">
            <Button
              disabled={!src}
              onClick={() => {
                setError(null);
                setChoosing(true);
              }}
              data-testid="act-change-square"
            >
              {CHANGE_SQUARE_LABEL}
            </Button>
          </div>
        ) : null}
      </div>
      {onChangeSquare ? <SquarePicker open={choosing} src={src} onUse={use} onClose={() => (busy ? undefined : setChoosing(false))} busy={busy} error={error} /> : null}
    </>
  );
}

/**
 * The full photo's URL through `photos.url` (cached there), once `enabled`; null while loading, without
 * a photo id, or when it could not be read.
 */
export function usePhotoUrl(photos: { url(photoId: string): Promise<string> }, photoId: string | null | undefined, enabled = true): string | null {
  const [got, setGot] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => {
    if (!photoId || !enabled) return;
    let live = true;
    photos.url(photoId).then(
      (url) => {
        if (live) setGot({ id: photoId, url });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [photos, photoId, enabled]);
  return got && got.id === photoId ? got.url : null;
}

/**
 * A photo shown large in a page: whole, in a box of its own shape (up to about 70% of the screen's
 * height). A tap opens the viewer. `placeholder` (a thumbnail) shows while the full photo loads.
 */
export function WholePhoto({
  src,
  placeholder,
  alt,
  onOpen,
  testId,
  imgTestId,
}: {
  src?: string | null;
  placeholder?: string | null;
  alt: string;
  onOpen: () => void;
  testId?: string;
  imgTestId?: string;
}) {
  const shown = src || (placeholder?.startsWith('data:image/') ? placeholder : null);
  if (!shown) return null;
  return (
    <button type="button" className="photo-whole" onClick={onOpen} aria-label={`Open the photo${alt ? `: ${alt}` : ''}`} data-testid={testId} data-full={src ? 'yes' : 'no'}>
      <img src={shown} alt={alt} data-testid={imgTestId} />
    </button>
  );
}
