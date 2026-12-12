import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentType, ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_UID, ensureDemoSeed } from '../data/core/demo';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import type { City, Profile } from '../domain/types';
import { MyShopScreen } from '../shop/seller';
import { Button, Form, Screen, TextArea, TextInput, TopBar } from '../ui';
import { ROUTES, SCREENS, type RouteName } from './routes';
import { PRESS_SETTLE_MS, Shell } from './Shell';
import { __resetSlotsForTest, registerSlot, Slot } from './slots';

// Leave the demo runs for real (session flag and all); only the page load at the end is recorded.
const leave = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock('../data/core/demo', async (importOriginal) => {
  const m = await importOriginal<typeof import('../data/core/demo')>();
  return { ...m, leaveDemo: () => m.leaveDemo(sessionStorage, leave.go) };
});

// Built screens need a ServicesProvider; these tests check the shell and its routing only, so each
// screen in SCREENS is swapped for a stub with the same root test id and a TopBar, which carries the
// menu button as every screen's header does (integrator, wave 5).
const STUB_SCREENS: Partial<Record<RouteName, ComponentType>> = Object.fromEntries(
  Object.keys(SCREENS).map((name) => [
    name,
    () => (
      <Screen name={name}>
        <TopBar title={name} />
        <p data-stub={name}>{name}</p>
      </Screen>
    ),
  ]),
);

function renderShell(path = '/', props: { isAdmin?: boolean; demo?: boolean } = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Shell isAdmin={props.isAdmin ?? false} demo={props.demo ?? false} screens={STUB_SCREENS} />
    </MemoryRouter>,
  );
}

beforeEach(() => __resetSlotsForTest());
afterEach(() => cleanup());

describe('tabs and menu (R-36)', () => {
  it('renders exactly the four tabs', () => {
    renderShell();
    for (const id of ['nav-today', 'nav-garden', 'nav-plants', 'nav-photo']) expect(screen.getByTestId(id)).toBeTruthy();
    const bar = screen.getByTestId('tabbar');
    expect(bar.querySelectorAll('a').length).toBe(4);
    expect(bar.textContent).toBe('TodayMy gardenPlantsPhoto help');
    expect(bar.textContent).not.toMatch(/Social|Shop/);
  });

  it('marks the active tab', () => {
    renderShell('/garden');
    expect(screen.getByTestId('nav-garden').className).toContain('app-tab--on');
    expect(screen.getByTestId('nav-today').className).not.toContain('app-tab--on');
  });

  it('menu holds Social, Shop, My shop, My referrals, My requests, Settings and no Admin for a member', () => {
    renderShell();
    fireEvent.click(screen.getByTestId('menu-open'));
    const menu = screen.getByTestId('menu');
    const labels = [...menu.querySelectorAll('a')].map((a) => a.textContent);
    expect(labels).toEqual(['Social', 'Shop', 'My shop', 'My referrals', 'My requests', 'Settings']);
    expect(screen.queryByTestId('menu-admin')).toBeNull();
  });

  it('shows Admin to an admin only', () => {
    renderShell('/', { isAdmin: true });
    fireEvent.click(screen.getByTestId('menu-open'));
    expect(screen.getByTestId('menu-admin').textContent).toBe('Admin');
  });

  it('a menu item navigates and closes the menu', () => {
    renderShell();
    fireEvent.click(screen.getByTestId('menu-open'));
    fireEvent.click(screen.getByTestId('menu-settings'));
    expect(screen.queryByTestId('menu')).toBeNull();
    expect(screen.getByTestId('screen-settings')).toBeTruthy();
  });

  it('Escape closes the menu', () => {
    renderShell();
    fireEvent.click(screen.getByTestId('menu-open'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('menu')).toBeNull();
  });

  it('hides the tab bar while a TextInput or TextArea has focus', () => {
    function Typing() {
      return (
        <>
          <TextInput data-testid="ti" />
          <TextArea data-testid="ta" />
          <button type="button" data-testid="btn">
            ok
          </button>
        </>
      );
    }
    render(
      <MemoryRouter>
        <Shell isAdmin={false} demo={false} screens={{ today: Typing }} />
      </MemoryRouter>,
    );
    const bar = screen.getByTestId('tabbar');
    expect(bar.hidden).toBe(false);
    act(() => screen.getByTestId('ti').focus());
    expect(bar.hidden).toBe(true);
    act(() => screen.getByTestId('ta').focus());
    expect(bar.hidden).toBe(true);
    act(() => screen.getByTestId('btn').focus());
    expect(bar.hidden).toBe(false);
    act(() => screen.getByTestId('ta').focus());
    act(() => (document.activeElement as HTMLElement).blur());
    expect(bar.hidden).toBe(false);
  });

  it('shows the demo label and keeps ?demo=1 on links only in the demo', () => {
    renderShell('/', { demo: true });
    expect(screen.getByTestId('demo-label').textContent).toBe('Demo data');
    expect(screen.getByTestId('nav-garden').getAttribute('href')).toBe('/garden?demo=1');
    cleanup();
    renderShell('/');
    expect(screen.queryByTestId('demo-label')).toBeNull();
    expect(screen.getByTestId('nav-garden').getAttribute('href')).toBe('/garden');
  });
});

describe('a tap that leaves a text field lands where it was aimed (s50, requirements-1)', () => {
  function Compose() {
    return (
      <Form onSubmit={() => {}}>
        <TextArea data-testid="ta" />
        <TextInput data-testid="ti" />
        <Button type="submit" variant="main" data-testid="post">
          Post
        </Button>
      </Form>
    );
  }
  function renderCompose() {
    render(
      <MemoryRouter>
        <Shell isAdmin={false} demo={false} screens={{ today: Compose }} />
      </MemoryRouter>,
    );
    return screen.getByTestId('tabbar');
  }

  it('a press on Post while typing keeps the tab bar hidden until its click has fired, then shows it', async () => {
    const bar = renderCompose();
    const post = screen.getByTestId('post');
    act(() => screen.getByTestId('ta').focus());
    expect(bar.hidden).toBe(true);
    // The press: pointerdown, then mousedown moves focus to the button, then pointerup.
    act(() => {
      fireEvent.pointerDown(post);
      post.focus();
      fireEvent.pointerUp(post);
    });
    expect(document.activeElement).toBe(post);
    expect(bar.hidden).toBe(true);
    // The click lands while the bar is still hidden; the tab bar returns on the next turn.
    let hiddenAtClick: boolean | null = null;
    post.addEventListener('click', () => (hiddenAtClick = bar.hidden === true), { once: true });
    act(() => fireEvent.click(post));
    expect(hiddenAtClick).toBe(true);
    await vi.waitFor(() => expect(bar.hidden).toBe(false));
  });

  it('on a touch tap the focus moves after pointerup: the bar still waits for the click', async () => {
    const bar = renderCompose();
    const post = screen.getByTestId('post');
    act(() => screen.getByTestId('ta').focus());
    act(() => {
      fireEvent.pointerDown(post);
      fireEvent.pointerUp(post);
      (document.activeElement as HTMLElement).blur(); // WebKit: a tapped button takes no focus
    });
    expect(bar.hidden).toBe(true);
    act(() => fireEvent.click(post));
    await vi.waitFor(() => expect(bar.hidden).toBe(false));
  });

  it('a tap seen only as touch and mouse events (no pointer events) also waits for its click', async () => {
    const bar = renderCompose();
    const post = screen.getByTestId('post');
    act(() => screen.getByTestId('ta').focus());
    act(() => {
      fireEvent.touchStart(post);
      fireEvent.touchEnd(post);
      fireEvent.mouseDown(post);
      post.focus();
      fireEvent.mouseUp(post);
    });
    expect(bar.hidden).toBe(true);
    act(() => fireEvent.click(post));
    await vi.waitFor(() => expect(bar.hidden).toBe(false));
  });

  it('a press with no click (a drag or a cancelled press) shows the bar about 300 ms after release', async () => {
    vi.useFakeTimers();
    try {
      const bar = renderCompose();
      act(() => screen.getByTestId('ta').focus());
      act(() => {
        fireEvent.pointerDown(document.body);
        (document.activeElement as HTMLElement).blur();
      });
      expect(bar.hidden).toBe(true);
      act(() => fireEvent.pointerCancel(document.body));
      act(() => vi.advanceTimersByTime(PRESS_SETTLE_MS - 50));
      expect(bar.hidden).toBe(true);
      act(() => vi.advanceTimersByTime(60));
      expect(bar.hidden).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a press that moves focus to another text field keeps the bar hidden; keyboard moves are unchanged', async () => {
    const bar = renderCompose();
    act(() => screen.getByTestId('ta').focus());
    act(() => {
      fireEvent.pointerDown(screen.getByTestId('ti'));
      screen.getByTestId('ti').focus();
      fireEvent.pointerUp(screen.getByTestId('ti'));
      fireEvent.click(screen.getByTestId('ti'));
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(bar.hidden).toBe(true);
    // Tab to the button with no pointer: the bar returns at once, as before.
    act(() => screen.getByTestId('post').focus());
    expect(bar.hidden).toBe(false);
  });

  it('the bars that sit above the tab bar still drop while it hides (source check)', () => {
    const composeCss = readFileSync(join(process.cwd(), 'src', 'social', 'compose', 'compose.css'), 'utf8');
    const visionCss = readFileSync(join(process.cwd(), 'src', 'vision', 'vision.css'), 'utf8');
    expect(composeCss).toContain('.app:has(.app-tabbar[hidden]) .compose-bar');
    expect(visionCss).toContain('.app:has(.app-tabbar[hidden]) .vis-bar');
  });
});

describe('the drawer (wave 2 note)', () => {
  it('makes the page behind it inert while open, and closing it puts focus back on the menu button', async () => {
    renderShell('/garden', { demo: true });
    const main = screen.getByTestId('app-main');
    const opener = screen.getByTestId('menu-open');
    opener.focus();
    fireEvent.click(opener);
    expect(main.hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('tabbar').hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('demo-label').closest('[inert]')).toBeTruthy();
    expect(screen.getByTestId('menu').closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('menu-close'));

    fireEvent.click(screen.getByTestId('menu-close'));
    expect(main.hasAttribute('inert')).toBe(false);
    expect(screen.getByTestId('tabbar').hasAttribute('inert')).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('menu-open')));
  });

  it('Escape and the scrim also close it and return focus, even when the tap did not focus the button', async () => {
    renderShell('/');
    fireEvent.click(screen.getByTestId('menu-open'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('app-main').hasAttribute('inert')).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('menu-open')));
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByTestId('menu-open'));
    fireEvent.click(screen.getByTestId('menu-scrim'));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('menu-open')));
  });
});

describe('a way out of the demo (phone-3)', () => {
  afterEach(() => {
    leave.go.mockClear();
    sessionStorage.clear();
  });

  it('the Demo data label opens a sheet with Leave the demo; Leave clears the flag and opens /?demo=0', () => {
    sessionStorage.setItem('mal-e-demo', '1');
    renderShell('/settings?demo=1', { demo: true });
    const label = screen.getByTestId('demo-label');
    expect(label.tagName).toBe('BUTTON');
    expect(label.textContent).toBe('Demo data');
    fireEvent.click(label);
    const sheet = screen.getByTestId('demo-sheet');
    expect(sheet.textContent).toContain('You are looking at sample data.');
    expect(screen.getByTestId('act-leave-demo').textContent).toBe('Leave the demo');
    fireEvent.click(screen.getByTestId('act-leave-demo'));
    expect(sessionStorage.getItem('mal-e-demo')).toBeNull();
    expect(leave.go).toHaveBeenCalledWith('/?demo=0');
  });

  it('Reset demo in the same sheet puts the demo garden back as it started', async () => {
    const core = createLocalServices({ demo: true });
    await ensureDemoSeed(core.store as Parameters<typeof ensureDemoSeed>[0], core.clock.now());
    const plants = await core.store.count(paths.plants(DEMO_UID));
    await core.store.put(paths.plants(DEMO_UID), { id: 'added-by-visitor', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: 1, updatedAt: 1 });
    render(
      <ServicesProvider core={core}>
        <MemoryRouter initialEntries={['/garden?demo=1']}>
          <Shell isAdmin={false} demo screens={STUB_SCREENS} />
        </MemoryRouter>
      </ServicesProvider>,
    );
    fireEvent.click(await screen.findByTestId('demo-label'));
    expect(screen.getByTestId('act-leave-demo')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-reset-demo-data'));
    await vi.waitFor(() => expect(screen.queryByTestId('demo-sheet')).toBeNull());
    expect(await core.store.count(paths.plants(DEMO_UID))).toBe(plants);
    expect(await core.store.get(`${paths.plants(DEMO_UID)}/added-by-visitor`)).toBeNull();
    expect(screen.getByTestId('screen-today')).toBeTruthy();
    expect(leave.go).not.toHaveBeenCalled();
  });

  it('without a demo store the sheet offers Leave only', () => {
    renderShell('/', { demo: true });
    fireEvent.click(screen.getByTestId('demo-label'));
    expect(screen.getByTestId('act-leave-demo')).toBeTruthy();
    expect(screen.queryByTestId('act-reset-demo-data')).toBeNull();
  });
});

describe('slots', () => {
  it('renders nothing when unregistered and the component once registered', () => {
    function X({ word }: { word: string }) {
      return <b data-testid="x">{word}</b>;
    }
    const { container } = render(
      <div data-testid="host">
        <Slot name="x" word="hello" />
      </div>,
    );
    expect(container.querySelector('[data-testid="host"]')!.innerHTML).toBe('');
    act(() => registerSlot('x', X));
    expect(screen.getByTestId('x').textContent).toBe('hello');
  });

  it('the gate slot wraps the routes when registered', () => {
    function Gate({ children }: { children: ReactNode }) {
      return <div data-testid="gate">{children}</div>;
    }
    registerSlot('gate', Gate);
    renderShell('/plants');
    const gate = screen.getByTestId('gate');
    expect(gate.contains(screen.getByTestId('screen-plants'))).toBe(true);
    expect(gate.contains(screen.getByTestId('tabbar'))).toBe(true);
  });

  it('a gate that holds its children back hides the routes and tabs', () => {
    registerSlot('gate', () => <p data-testid="welcome">Welcome</p>);
    renderShell('/');
    expect(screen.getByTestId('welcome')).toBeTruthy();
    expect(screen.queryByTestId('screen-today')).toBeNull();
    expect(screen.queryByTestId('tabbar')).toBeNull();
  });

  it('app.tracker renders inside the router and outside the gate', () => {
    function Tracker() {
      const loc = useLocation(); // throws outside a router
      return <i data-testid="tracker">{loc.pathname}</i>;
    }
    function Gate() {
      return <div data-testid="gate">held</div>;
    }
    registerSlot('app.tracker', Tracker);
    registerSlot('gate', Gate);
    renderShell('/shop');
    const tracker = screen.getByTestId('tracker');
    expect(tracker.textContent).toBe('/shop');
    expect(screen.getByTestId('gate').contains(tracker)).toBe(false);
  });
});

describe('routes', () => {
  const CLAUDE_MD_PATHS = [
    '/',
    '/garden',
    '/garden/plant/:id',
    '/garden/plan',
    '/space/:id',
    '/plants',
    '/plants/:catalogId',
    '/photo',
    '/social',
    '/social/new',
    '/shop',
    '/shop/:id',
    '/my-shop',
    '/referrals',
    '/requests',
    '/settings',
    '/privacy',
    '/feedback',
    '/feedback/inbox',
    '/admin',
  ];

  it('ROUTES lists every route of CLAUDE.md with unique names', () => {
    expect(ROUTES.map((r) => r.path).sort()).toEqual([...CLAUDE_MD_PATHS].sort());
    expect(new Set(ROUTES.map((r) => r.name)).size).toBe(ROUTES.length);
  });

  it.each(ROUTES)('$path resolves to screen-$name', ({ name, path }) => {
    const url = path.replace(/:[A-Za-z]+/g, 'abc123');
    renderShell(url);
    const root = screen.getByTestId(`screen-${name}`);
    if (!SCREENS[name]) {
      // the placeholder names the route
      expect(root.querySelector(`[data-route="${name}"]`)).toBeTruthy();
      expect(root.textContent).toMatch(/is on its way/);
    } else {
      // a built screen is mounted on its route (stubbed here, see STUB_SCREENS)
      expect(root.querySelector(`[data-stub="${name}"]`)).toBeTruthy();
    }
  });

  it('an unknown address shows "Nothing here" with a way home', () => {
    renderShell('/no/such/place');
    expect(screen.getByText('Nothing here')).toBeTruthy();
    const home = screen.getByTestId('act-go-home');
    expect(home.getAttribute('href')).toBe('/');
    fireEvent.click(home);
    expect(screen.getByTestId('screen-today')).toBeTruthy();
  });
});

describe('a new version (phone-r2-2)', () => {
  const HOUR = 60 * 60 * 1000;
  function renderWithReload(reload: () => void, path = '/') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Shell isAdmin={false} demo={false} screens={STUB_SCREENS} reload={reload} />
      </MemoryRouter>,
    );
  }
  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  function fakeSW(waiting = true) {
    const sw = { waiting: vi.fn(() => waiting), takeUpdate: vi.fn(async () => true) };
    (window as unknown as { vibeSW?: unknown }).vibeSW = sw;
    return sw;
  }
  let clockNow = 1_800_000_000_000;
  beforeEach(() => {
    clockNow = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clockNow);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { vibeSW?: unknown }).vibeSW;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('an update-waiting event shows the notice; Reload asks the waiting worker to take over, then reloads', async () => {
    const sw = fakeSW();
    const order: string[] = [];
    sw.takeUpdate.mockImplementation(async () => {
      order.push('take');
      return true;
    });
    const reload = vi.fn(() => order.push('reload'));
    renderWithReload(reload);
    expect(screen.queryByTestId('update-notice')).toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent('vibe-sw', { detail: { type: 'update-waiting' } }));
    });
    const notice = screen.getByTestId('update-notice');
    expect(notice.textContent).toContain('A new version is ready.');
    expect(screen.getByTestId('act-reload-update').textContent).toBe('Reload');
    expect(screen.getByTestId('act-reload-update').className).toContain('ui-btn--main');
    await act(async () => {
      fireEvent.click(screen.getByTestId('act-reload-update'));
    });
    expect(sw.takeUpdate).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['take', 'reload']);
  });

  it('wave 17 integrator: the notice makes room above the header bars while it shows, so it covers no Menu or Back button', () => {
    fakeSW();
    renderWithReload(vi.fn());
    const app = document.querySelector<HTMLElement>('.app')!;
    expect(app.style.getPropertyValue('--update-gap')).toBe('');
    act(() => {
      window.dispatchEvent(new CustomEvent('vibe-sw', { detail: { type: 'update-waiting' } }));
    });
    expect(app.style.getPropertyValue('--update-gap')).toMatch(/^\d+px$/);
    fireEvent.click(screen.getByTestId('act-update-later'));
    expect(app.style.getPropertyValue('--update-gap')).toBe('');
    const shellCss = readFileSync(join(process.cwd(), 'src', 'app', 'shell.css'), 'utf8');
    const uiCss = readFileSync(join(process.cwd(), 'src', 'ui', 'ui.css'), 'utf8');
    const rule = (css: string, sel: string) => css.match(new RegExp(`\\n${sel.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule(shellCss, '.app-update')).toMatch(/position: absolute/);
    expect(rule(uiCss, '.ui-band')).toMatch(/padding: calc\(env\(safe-area-inset-top\) \+ var\(--update-gap, 0px\)/);
    expect(rule(uiCss, '.ui-topbar')).toMatch(/padding: calc\(env\(safe-area-inset-top\) \+ var\(--update-gap, 0px\)/);
    expect(rule(uiCss, '.ui-demo')).toMatch(/top: calc\(env\(safe-area-inset-top\) \+ var\(--update-gap, 0px\)\)/);
  });

  it('Later hides the notice; other vibe-sw events show nothing', () => {
    fakeSW();
    const reload = vi.fn();
    renderWithReload(reload);
    act(() => {
      window.dispatchEvent(new CustomEvent('vibe-sw', { detail: { type: 'updated', version: 'x' } }));
    });
    expect(screen.queryByTestId('update-notice')).toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent('vibe-sw', { detail: { type: 'update-waiting' } }));
    });
    fireEvent.click(screen.getByTestId('act-update-later'));
    expect(screen.queryByTestId('update-notice')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a resume after more than an hour hidden, with nothing open, takes the update and reloads by itself', async () => {
    const sw = fakeSW();
    const reload = vi.fn();
    renderWithReload(reload);
    setVisibility('hidden');
    clockNow += HOUR + 1000;
    await act(async () => {
      setVisibility('visible');
    });
    expect(sw.takeUpdate).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('with no update waiting, a long resume still reloads (the fresh open then takes any new version)', async () => {
    const sw = fakeSW(false);
    const reload = vi.fn();
    renderWithReload(reload);
    setVisibility('hidden');
    clockNow += 2 * HOUR;
    await act(async () => {
      setVisibility('visible');
    });
    expect(sw.takeUpdate).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a short absence, a focused text field, an open sheet or the open menu keeps the page as it is', async () => {
    fakeSW();
    const reload = vi.fn();
    function Typing() {
      return <TextInput aria-label="Note" data-testid="note" />;
    }
    render(
      <MemoryRouter initialEntries={['/']}>
        <Shell isAdmin={false} demo={false} screens={{ ...STUB_SCREENS, today: Typing }} reload={reload} />
      </MemoryRouter>,
    );
    // Short: 59 minutes.
    setVisibility('hidden');
    clockNow += HOUR - 60_000;
    await act(async () => setVisibility('visible'));
    expect(reload).not.toHaveBeenCalled();
    // A focused field.
    const field = screen.getByTestId('note');
    field.focus();
    setVisibility('hidden');
    clockNow += 2 * HOUR;
    await act(async () => setVisibility('visible'));
    expect(reload).not.toHaveBeenCalled();
    field.blur();
    // An open sheet.
    const sheet = document.createElement('div');
    sheet.className = 'ui-sheet';
    document.body.appendChild(sheet);
    setVisibility('hidden');
    clockNow += 2 * HOUR;
    await act(async () => setVisibility('visible'));
    expect(reload).not.toHaveBeenCalled();
    sheet.remove();
    cleanup();
    // The open menu.
    renderWithReload(reload);
    fireEvent.click(screen.getByTestId('menu-open'));
    setVisibility('hidden');
    clockNow += 2 * HOUR;
    await act(async () => setVisibility('visible'));
    expect(reload).not.toHaveBeenCalled();
  });

  describe('unsaved input holds the away-reload (s50, data-6)', () => {
    const DELHI: City = { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' };
    const SELLER_UID = 'u-shell-seller';
    async function sellerCore(): Promise<CoreServices> {
      const core = createLocalServices({ user: { uid: SELLER_UID, displayName: 'Meera Test' }, clock: { now: () => 1_765_022_400_000 } });
      const profile: Profile = { uid: SELLER_UID, displayName: 'Meera Test', city: DELHI, consentAt: 1, analyticsOn: false, isSeller: false, createdAt: 1 };
      await core.store.set(paths.user(SELLER_UID), profile);
      return core;
    }
    async function renderMyShop(reload: () => void) {
      const core = await sellerCore();
      render(
        <ServicesProvider core={core}>
          <MemoryRouter initialEntries={['/my-shop']}>
            <Shell isAdmin={false} demo={false} screens={{ ...STUB_SCREENS, 'my-shop': MyShopScreen }} reload={reload} />
          </MemoryRouter>
        </ServicesProvider>,
      );
      fireEvent.click(await screen.findByTestId('act-start-selling'));
      return screen.getByTestId('input-shop-name') as HTMLInputElement;
    }
    async function away() {
      setVisibility('hidden');
      clockNow += 2 * HOUR;
      await act(async () => setVisibility('visible'));
    }

    it('Start selling with a typed name, field blurred, two hours away: no reload', async () => {
      fakeSW(false);
      const reload = vi.fn();
      const name = await renderMyShop(reload);
      name.focus();
      fireEvent.input(name, { target: { value: 'Meera Greens' } });
      expect(name.value).toBe('Meera Greens');
      name.blur();
      expect(document.activeElement).toBe(document.body);
      await away();
      expect(reload).not.toHaveBeenCalled();
      // A picked kind alone counts too.
      fireEvent.input(name, { target: { value: '' } });
      fireEvent.change(screen.getByTestId('select-shop-kind'), { target: { value: 'nursery' } });
      await away();
      expect(reload).not.toHaveBeenCalled();
    });

    it('with no unsaved input (the form only as it opened, the city prefilled) it reloads once', async () => {
      fakeSW(false);
      const reload = vi.fn();
      const name = await renderMyShop(reload);
      expect((screen.getByTestId('input-shop-city') as HTMLInputElement).value).toBe('Delhi');
      expect(name.value).toBe('');
      await away();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a typed field that was emptied again, a search field and a field outside a form do not hold it', async () => {
      fakeSW(false);
      const reload = vi.fn();
      function Mixed() {
        return (
          <>
            <Form onSubmit={() => {}}>
              <TextInput data-testid="name" />
              <TextInput enterKeyHint="search" data-testid="find" />
              <TextInput type="search" data-testid="find2" />
            </Form>
            <TextInput data-testid="loose" />
          </>
        );
      }
      render(
        <MemoryRouter>
          <Shell isAdmin={false} demo={false} screens={{ today: Mixed }} reload={reload} />
        </MemoryRouter>,
      );
      fireEvent.input(screen.getByTestId('name'), { target: { value: 'x' } });
      fireEvent.input(screen.getByTestId('name'), { target: { value: '' } });
      fireEvent.input(screen.getByTestId('find'), { target: { value: 'tulsi' } });
      fireEvent.input(screen.getByTestId('find2'), { target: { value: 'tulsi' } });
      fireEvent.input(screen.getByTestId('loose'), { target: { value: 'note' } });
      await away();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a form marked data-unsaved (Compose with a picked photo) holds it', async () => {
      fakeSW(false);
      const reload = vi.fn();
      function Marked() {
        return (
          <Form onSubmit={() => {}} data-unsaved="">
            <p>photo picked</p>
          </Form>
        );
      }
      render(
        <MemoryRouter>
          <Shell isAdmin={false} demo={false} screens={{ today: Marked }} reload={reload} />
        </MemoryRouter>,
      );
      await away();
      expect(reload).not.toHaveBeenCalled();
    });
  });

  it('the shell listens for the vibe-sw event and register-sw.js lets it hand over (source check)', () => {
    const src = readFileSync(join(process.cwd(), 'public', 'register-sw.js'), 'utf8');
    expect(src).toMatch(/takeUpdate: function/);
    expect(src).toMatch(/waiting: function/);
    expect(src).toMatch(/vibe-sw-skip-waiting/);
  });
});
