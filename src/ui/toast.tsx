// Toasts: a light card above the tab bar. One at a time; a new one replaces the old.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type ToastMsg = { id: number; text: string; tone: 'info' | 'error' };
type ToastApi = { show: (text: string, opts?: { tone?: 'info' | 'error'; ms?: number }) => void };

const Ctx = createContext<ToastApi | null>(null);
const noop: ToastApi = { show: () => {} };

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
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);
  const show = useCallback<ToastApi['show']>((text, opts) => {
    window.clearTimeout(timer.current);
    const m = { id: ++seq.current, text, tone: opts?.tone ?? 'info' };
    setMsg(m);
    timer.current = window.setTimeout(() => setMsg((cur) => (cur?.id === m.id ? null : cur)), opts?.ms ?? 3500);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const api = useRef<ToastApi>({ show });
  api.current.show = show;
  return (
    <Ctx.Provider value={api.current}>
      {children}
      <div className="ui-toast-host" aria-live="polite">
        {msg ? <Toast key={msg.id} text={msg.text} tone={msg.tone} onClose={() => setMsg(null)} /> : null}
      </div>
    </Ctx.Provider>
  );
}
