// The frame: the four tabs, the drawer, the routes, the gate and tracker slots, the demo label.
// It takes isAdmin and demo as props so it renders in tests without services; App.tsx feeds it from useServices().
// While the drawer is open the page behind it is inert; closing it puts focus back on the menu button.
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { leaveDemo, resetDemo } from '../data/core/demo';
import { useServices, type Services } from '../data/core/services';
import type { Store } from '../data/core/store';
import { DemoLabel, IconButton, IconCamera, IconClose, IconGarden, IconSearch, IconToday, MenuContext, ToastProvider, useToast } from '../ui';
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
};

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
export function Shell({ isAdmin, demo, screens }: ShellProps): ReactNode {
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
