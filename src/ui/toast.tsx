// Toasts: a light card above the tab bar. One at a time; a new one replaces the old.
// A toast never sits on the button a person needs next: while one shows, the host rises above any
// fixed bottom bar or button on screen (the photo bar, the Add buttons, the plant page's bar). ui.css
// lifts it by a set amount for each of them; the provider measures the real top edge and refines it.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

type ToastMsg = { id: number; text: string; tone: 'info' | 'error' };
type ToastApi = { show: (text: string, opts?: { tone?: 'info' | 'error'; ms?: number }) => void };

const Ctx = createContext<ToastApi | null>(null);
const noop: ToastApi = { show: () => {} };

/** The fixed bottom bars and buttons a toast must clear. `data-toast-lift` marks any other one. */
export const TOAST_LIFT_SELECTOR = '.vis-bar, .light-fab, .garden-fab, .cat-bar, [data-toast-lift]';
/** The gap between the toast and the thing it clears, in px (--sp-3). */
const GAP = 12;

/**
 * The host's bottom offset in px that keeps a toast clear of every fixed bottom bar or button on
 * screen, or null when there is none (ui.css then places it above the tab bar).
 */
export function toastBottom(doc: Document = document): number | null {
  const view = doc.defaultView;
  if (!view) return null;
  let top = Infinity;
  for (const el of doc.querySelectorAll<HTMLElement>(TOAST_LIFT_SELECTOR)) {
    if (el.closest('.ui-toast-host')) continue;
    if (view.getComputedStyle(el).position !== 'fixed') continue;
    const r = el.getBoundingClientRect();
    if (r.height <= 0 || r.width <= 0) continue;
    top = Math.min(top, r.top);
  }
  if (!Number.isFinite(top)) return null;
  return Math.max(0, Math.ceil(view.innerHeight - top + GAP));
}

export function useToast(): ToastApi {
  return useContext(Ctx) ?? noop;
}

export function Toast({ text, tone = 'info', onClose }: { text: string; tone?: 'info' | 'error'; onClose?: () => void }) {
  return (
    <div className={`ui-toast ui-toast--${tone}`} role={tone === 'error' ? 'alert' : 'status'} data-testid="toast" onClick={onClose}>
      {text}
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const [bottom, setBottom] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);
  const show = useCallback<ToastApi['show']>((text, opts) => {
    window.clearTimeout(timer.current);
    const m = { id: ++seq.current, text, tone: opts?.tone ?? 'info' };
    setMsg(m);
    timer.current = window.setTimeout(() => setMsg((cur) => (cur?.id === m.id ? null : cur)), opts?.ms ?? 3500);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Measure while a toast shows: at once, after the next paint and a moment later, because a toast
  // raised just before a navigation (Remove, then back to the list) shows over a screen still mounting.
  const msgId = msg?.id ?? null;
  useLayoutEffect(() => {
    if (msgId === null) return;
    const measure = () => setBottom(toastBottom());
    measure();
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : undefined;
    const later = window.setTimeout(measure, 300);
    window.addEventListener('resize', measure);
    return () => {
      if (raf !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      window.clearTimeout(later);
      window.removeEventListener('resize', measure);
    };
  }, [msgId]);
  const api = useRef<ToastApi>({ show });
  api.current.show = show;
  const style = msg && bottom !== null ? ({ '--toast-bottom': `${bottom}px` } as CSSProperties) : undefined;
  return (
    <Ctx.Provider value={api.current}>
      {children}
      <div className="ui-toast-host" aria-live="polite" style={style} data-testid="toast-host">
        {msg ? <Toast key={msg.id} text={msg.text} tone={msg.tone} onClose={() => setMsg(null)} /> : null}
      </div>
    </Ctx.Provider>
  );
}
