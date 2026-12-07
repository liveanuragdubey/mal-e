// The frame: the four tabs, the drawer, the routes, the gate and tracker slots, the demo label.
// It takes isAdmin and demo as props so it renders in tests without services; App.tsx feeds it from useServices().
// While the drawer is open the page behind it is inert; closing it puts focus back on the menu button.
// Updates (s47): when public/register-sw.js says a new version waits, a light notice offers Reload;
// a resume after more than an hour away, with nothing open, reloads by itself.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { leaveDemo, resetDemo } from '../data/core/demo';
import { useServices, type Services } from '../data/core/services';
import type { Store } from '../data/core/store';
import { Button, DemoLabel, IconButton, IconCamera, IconClose, IconGarden, IconSearch, IconToday, MenuContext, ToastProvider, useToast } from '../ui';
import { AppRoutes, withDemo, type RouteName } from './routes';
import { Slot, SlotOr } from './slots';
import './shell.css';

export const TABS: { id: string; to: string; label: string; Icon: ComponentType<{ size?: number }> }[] = [
  { id: 'today', to: '/', label: 'Today', Icon: IconToday },
  { id: 'garden', to: '/garden', label: 'My garden', Icon: IconGarden },
  { id: 'plants', to: '/plants', label: 'Plants', Icon: IconSearch },
  { id: 'photo', to: '/photo', label: 'Photo help', Icon: IconCamera },
];

export const MENU_ITEMS: { id: string; to: string; label: string; adminOnly?: boolean }[] = [
  { id: 'social', to: '/social', label: 'Social' },
  { id: 'shop', to: '/shop', label: 'Shop' },
  { id: 'my-shop', to: '/my-shop', label: 'My shop' },
  { id: 'referrals', to: '/referrals', label: 'My referrals' },
  { id: 'my-requests', to: '/requests', label: 'My requests' },
  { id: 'settings', to: '/settings', label: 'Settings' },
  { id: 'admin', to: '/admin', label: 'Admin', adminOnly: true },
];

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'tel', 'url', 'password', 'number', '']);

function isTextEntry(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has((el.getAttribute('type') ?? '').toLowerCase());
  return el.isContentEditable;
}

/** True while a text field has focus, so the tab bar never rides up over the keyboard. */
export function useTyping(): boolean {
  const [typing, setTyping] = useState(() => typeof document !== 'undefined' && isTextEntry(document.activeElement));
  useEffect(() => {
    const onIn = (e: FocusEvent) => {
      if (isTextEntry(e.target)) setTyping(true);
    };
    const onOut = (e: FocusEvent) => {
      if (!isTextEntry(e.relatedTarget)) setTyping(false);
    };
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, []);
  return typing;
}

function TabBar({ hidden, demo, inert }: { hidden: boolean; demo: boolean; inert: boolean }) {
  return (
    <nav className="app-tabbar ui-col-fixed" aria-label="Main" hidden={hidden} inert={inert || undefined} data-testid="tabbar">
      {TABS.map(({ id, to, label, Icon }) => (
        <NavLink key={id} to={withDemo(to, demo)} end={to === '/'} className={({ isActive }) => (isActive ? 'app-tab app-tab--on' : 'app-tab')} data-testid={`nav-${id}`}>
          <Icon />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function Drawer({ open, onClose, isAdmin, demo }: { open: boolean; onClose: () => void; isAdmin: boolean; demo: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open, onClose]);
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) closeBtn.current?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <>
      <div className="ui-scrim" onClick={onClose} data-testid="menu-scrim" />
      <aside className="app-drawer" role="dialog" aria-modal="true" aria-label="Menu" data-testid="menu">
        <div className="app-drawer__head">
          <h2 className="app-drawer__title">More</h2>
          <IconButton ref={closeBtn} label="Close menu" onClick={onClose} data-testid="menu-close">
            <IconClose />
          </IconButton>
        </div>
        <nav className="app-drawer__list">
          {MENU_ITEMS.filter((m) => !m.adminOnly || isAdmin).map((m) => (
            <Link key={m.id} to={withDemo(m.to, demo)} className="app-drawer__item" data-testid={`menu-${m.id}`} onClick={onClose}>
              {m.label}
            </Link>
          ))}
        </nav>
      </aside>
    </>
  );
}

export type ShellProps = {
  isAdmin: boolean;
  demo: boolean;
  /** Tests may pass their own screens; the app uses SCREENS from routes.tsx. */
  screens?: Partial<Record<RouteName, ComponentType>>;
  /** Loads the page again; tests record it. The app reloads the window. */
  reload?: () => void;
};

/** How long the app must have been out of sight before a resume reloads it by itself. */
export const AWAY_RELOAD_MS = 60 * 60 * 1000;

/** The page API of public/register-sw.js (absent under vitest and where service workers are not supported). */
type VibeSW = { waiting?: () => boolean; takeUpdate?: () => Promise<boolean> };

function vibeSW(): VibeSW | null {
  return (window as unknown as { vibeSW?: VibeSW }).vibeSW ?? null;
}

const reloadWindow = () => window.location.reload();

/** A text field has focus, or a sheet, dialog or the menu is open: a reload could lose what the person is doing. */
function somethingOpen(): boolean {
  if (isTextEntry(document.activeElement)) return true;
  return document.querySelector('.ui-sheet, .ui-dialog, .app-drawer, [role="dialog"], [role="alertdialog"]') !== null;
}

/** Hands over to a waiting new version when there is one, then reloads. */
async function takeUpdateAndReload(reload: () => void): Promise<void> {
  const sw = vibeSW();
  try {
    if (sw?.takeUpdate && (sw.waiting?.() ?? true)) await sw.takeUpdate();
  } catch {
    // The reload alone still loads the new version on the next open.
  }
  reload();
}

/**
 * The update notice. register-sw.js emits a `vibe-sw` event {type: 'update-waiting'} when a new
 * version waits and the page was not freshly opened; the notice offers Reload. Separately, a page
 * that comes back after more than an hour out of sight (a Home Screen app resumed from memory) reloads
 * by itself when nothing is open, so a fix shipped overnight reaches it. Hidden time is real elapsed
 * time (Date.now), unlike the app's day, which comes from the services clock.
 */
function UpdateNotice({ reload, blocked }: { reload: () => void; blocked: boolean }) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    const onSw = (e: Event) => {
      const d = (e as CustomEvent<{ type?: string } | null>).detail;
      if (d?.type === 'update-waiting') setReady(true);
    };
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (away > AWAY_RELOAD_MS && !blockedRef.current && !somethingOpen()) void takeUpdateAndReload(reloadRef.current);
    };
    window.addEventListener('vibe-sw', onSw);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('vibe-sw', onSw);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  // Wave 17 integrator: the notice sits at the top of the page and scrolls with it; the header bars
  // move down by its height (--update-gap in ui.css) while it shows, so it covers no Menu or Back button.
  const boxRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const app = box?.closest<HTMLElement>('.app');
    if (!ready || !box || !app) return;
    const fit = () => app.style.setProperty('--update-gap', `${box.offsetHeight}px`);
    fit();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    ro?.observe(box);
    return () => {
      ro?.disconnect();
      app.style.removeProperty('--update-gap');
    };
  }, [ready]);
  if (!ready) return null;
  return (
    <div className="app-update" ref={boxRef} inert={blocked || undefined}>
      <div className="app-update__card" role="status" data-testid="update-notice">
        <p className="app-update__text">A new version is ready.</p>
        <Button variant="plain" className="app-update__later" onClick={() => setReady(false)} data-testid="act-update-later">
          Later
        </Button>
        <Button
          variant="main"
          className="app-update__reload"
          busy={busy}
          onClick={() => {
            setBusy(true);
            void takeUpdateAndReload(reload);
          }}
          data-testid="act-reload-update"
        >
          Reload
        </Button>
      </div>
    </div>
  );
}

/** The services when a ServicesProvider is above (the app); null in shell tests that render without one. */
function useOptionalServices(): Services | null {
  try {
    return useServices();
  } catch {
    return null;
  }
}

function canClear(store: Store): store is Store & { clear: () => Promise<void> } {
  return typeof (store as { clear?: unknown }).clear === 'function';
}

/** The Demo data label with its sheet: Leave the demo, and Reset demo when the demo store allows it. */
function ShellDemoLabel({ inert }: { inert: boolean }) {
  const services = useOptionalServices();
  const navigate = useNavigate();
  const toast = useToast();
  const store = services?.demo ? services.store : null;
  const onReset =
    store && services && canClear(store)
      ? async () => {
          await resetDemo(store, services.clock.now());
          navigate('/?demo=1');
          toast.show('The demo is back as it started.');
        }
      : undefined;
  return <DemoLabel onLeave={() => leaveDemo()} onReset={onReset} inert={inert} />;
}

/** Must sit inside a router. */
export function Shell({ isAdmin, demo, screens, reload = reloadWindow }: ShellProps): ReactNode {
  const [menuOpen, setMenuOpen] = useState(false);
  const typing = useTyping();
  const opener = useRef<HTMLElement | null>(null);
  const openMenu = useCallback(() => {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setMenuOpen(true);
  }, []);
  const mainRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    // Back to the button that opened the menu, or the screen's own menu button.
    window.setTimeout(() => {
      const back = opener.current?.isConnected ? opener.current : mainRef.current?.querySelector<HTMLElement>('[data-testid="menu-open"]');
      back?.focus();
    }, 0);
  }, []);
  const { pathname } = useLocation();
  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <ToastProvider>
      <div className="app" data-demo={demo ? '' : undefined}>
        {demo ? <ShellDemoLabel inert={menuOpen} /> : null}
        <UpdateNotice reload={reload} blocked={menuOpen} />
        <Slot name="app.tracker" />
        <SlotOr name="gate">
          <MenuContext.Provider value={openMenu}>
            <div className="app-main" data-testid="app-main" ref={mainRef} inert={menuOpen || undefined}>
              <AppRoutes demo={demo} screens={screens} />
            </div>
            <TabBar hidden={typing} demo={demo} inert={menuOpen} />
            <Drawer open={menuOpen} onClose={closeMenu} isAdmin={isAdmin} demo={demo} />
          </MenuContext.Provider>
        </SlotOr>
      </div>
    </ToastProvider>
  );
}
