import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Screen, TextArea, TextInput, TopBar } from '../ui';
import { ROUTES, SCREENS, type RouteName } from './routes';
import { Shell } from './Shell';
import { __resetSlotsForTest, registerSlot, Slot } from './slots';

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

  it('menu holds Social, Shop, My shop, My requests, Settings and no Admin for a member', () => {
    renderShell();
    fireEvent.click(screen.getByTestId('menu-open'));
    const menu = screen.getByTestId('menu');
    const labels = [...menu.querySelectorAll('a')].map((a) => a.textContent);
    expect(labels).toEqual(['Social', 'Shop', 'My shop', 'My requests', 'Settings']);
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
