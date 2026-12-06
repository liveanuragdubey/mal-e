// The consent gate: decides whether an event may leave the phone, holds events raised before
// consent, and starts the sink only when sending is allowed. Nothing is sent in the demo, under
// vitest (unless a test sink was injected), without VITE_FIREBASE_MEASUREMENT_ID, when the sink
// reports unsupported, before consent, or with the switch off. `track` returns at once and never throws.
import { isEventName, type EventName, type Events } from './events';
import { cleanParams, pageLocation, type Params } from './privacy';
import { clearQueue, pushQueue, takeQueue, type Queued } from './queue';

/** The Google Analytics sink (s17's src/analytics/firebase/sink.ts) or a recording sink in tests. */
export type Sink = {
  /** Resolves false when this browser cannot run analytics (isSupported() false). */
  start(measurementId: string): Promise<boolean>;
  send(name: string, params: Params): void;
  /** Collection off and the `_ga*` cookies cleared. */
  stop(): void;
};

export type AnalyticsState = 'off' | 'pending' | 'on' | 'unavailable';

type Env = { measurementId: string | undefined; isTest: boolean };

function defaultEnv(): Env {
  return { measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || undefined, isTest: import.meta.env.MODE === 'test' };
}

// Lazy: the sink module (and firebase/analytics with it) is fetched only when sending is allowed.
// A glob, so the build type-checks before s17's file exists.
const SINK_LOADERS = import.meta.glob('../firebase/sink.ts');

let env: Env = defaultEnv();
let testSink: Sink | null = null;
let registered: Sink | null = null;
let demoMarked = false;
/** null: no answer yet (before consent); then the switch. */
let allowed: boolean | null = null;
let phase: 'idle' | 'starting' | 'on' | 'unsupported' = 'idle';
let active: Sink | null = null;
let generation = 0;
let pattern = '/';
let loadAttempts = 0;

const DEMO_FLAG = 'mal-e-demo';

function demoAddress(): boolean {
  try {
    if (typeof location === 'undefined') return false;
    const v = new URLSearchParams(location.search).get('demo');
    if (v === '1') return true;
    if (v === '0') return false;
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DEMO_FLAG) === '1';
  } catch {
    return false;
  }
}

function isDemo(): boolean {
  return demoMarked || demoAddress();
}

/** Something about this page means nothing can ever be sent. */
function blocked(): boolean {
  return isDemo() || !env.measurementId || (env.isTest && !testSink) || phase === 'unsupported';
}

function origin(): string {
  try {
    return typeof location === 'undefined' ? '' : location.origin;
  } catch {
    return '';
  }
}

function deliver(sink: Sink, item: Queued): void {
  const params = cleanParams(item.name, item.params);
  if (!params) return;
  try {
    sink.send(item.name, { ...params, page_location: pageLocation(origin(), item.pattern) });
  } catch {
    // A failing sink never reaches the screen that fired the event.
  }
}

function isSink(x: unknown): x is Sink {
  if (x === null || typeof x !== 'object') return false;
  const s = x as Record<string, unknown>;
  return typeof s.start === 'function' && typeof s.send === 'function' && typeof s.stop === 'function';
}

async function getSink(): Promise<Sink | null> {
  if (testSink) return testSink;
  if (env.isTest) return null; // never load the Firebase sink under vitest
  if (registered) return registered;
  const load = Object.values(SINK_LOADERS)[0];
  if (!load) return null;
  loadAttempts++;
  const mod = (await load()) as { default?: unknown; sink?: unknown };
  if (registered) return registered; // the module may register itself on import
  if (isSink(mod.sink)) return mod.sink;
  if (isSink(mod.default)) return mod.default;
  return null;
}

async function begin(): Promise<void> {
  phase = 'starting';
  const gen = ++generation;
  let sink: Sink | null = null;
  let ok = false;
  try {
    sink = await getSink();
    if (sink && env.measurementId) ok = await sink.start(env.measurementId);
  } catch {
    ok = false;
  }
  if (gen !== generation) {
    // Switched off while starting.
    if (ok && sink) safeStop(sink);
    return;
  }
  if (!ok || !sink) {
    phase = 'unsupported';
    clearQueue();
    return;
  }
  active = sink;
  phase = 'on';
  for (const item of takeQueue()) deliver(sink, item);
}

function safeStop(sink: Sink): void {
  try {
    sink.stop();
  } catch {
    // nothing to do
  }
}

/** Removes Google Analytics' `_ga*` cookies on this phone, so "off" also forgets the device id. */
export function clearGaCookies(): void {
  try {
    if (typeof document === 'undefined') return;
    const host = typeof location === 'undefined' ? '' : location.hostname;
    const parts = host.split('.');
    const domains = [''];
    for (let i = 0; i < parts.length - 1; i++) domains.push('; domain=.' + parts.slice(i).join('.'));
    for (const pair of document.cookie.split(';')) {
      const name = pair.split('=')[0]?.trim() ?? '';
      if (!name.startsWith('_ga')) continue;
      for (const d of domains) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d}`;
    }
  } catch {
    // nothing to do
  }
}

/** Reports one event. Typed: an unknown event or an undeclared parameter fails the type check. */
export function track<K extends EventName>(
  name: K,
  ...args: Record<string, never> extends Events[K] ? [params?: Events[K]] : [params: Events[K]]
): void {
  try {
    if (blocked() || allowed === false) return;
    if (!isEventName(name)) return;
    const params = cleanParams(name, args[0] ?? {});
    if (!params) return;
    const item: Queued = { name, params, pattern };
    if (phase === 'on' && active) deliver(active, item);
    else pushQueue(item);
  } catch {
    // never throws
  }
}

/** Records the current route and fires `screen_view` with the route's name. */
export function screen(routeName: string, routePattern: string): void {
  setPattern(routePattern);
  track('screen_view', { firebase_screen: routeName, firebase_screen_class: routeName });
}

/** The route pattern stamped on the next events as `page_location` (no screen_view). */
export function setPattern(routePattern: string): void {
  pattern = routePattern.split(/[?#]/)[0] || '/';
}

/** The consent answer and the switch: true sends the queue in order and starts sending; false drops it and stops. */
export function setAnalyticsAllowed(on: boolean): void {
  try {
    allowed = on;
    if (!on) {
      clearQueue();
      generation++;
      if (active) safeStop(active);
      active = null;
      if (phase !== 'unsupported') phase = 'idle';
      clearGaCookies();
      return;
    }
    if (blocked()) {
      clearQueue();
      return;
    }
    if (phase === 'idle') void begin();
  } catch {
    // never throws
  }
}

/** The tracker marks the demo from useServices().demo, so nothing is queued or sent. */
export function markDemo(on: boolean): void {
  demoMarked = on;
  if (on) {
    clearQueue();
    setAnalyticsAllowed(false);
  }
}

export function analyticsState(): AnalyticsState {
  if (blocked()) return 'unavailable';
  if (allowed === false) return 'off';
  if (phase === 'on') return 'on';
  return 'pending';
}

/** Lets a sink register itself (s17's module may call this when imported). */
export function registerSink(sink: Sink): void {
  registered = sink;
}

/** Tests: route events to a recording sink (null removes it). */
export function __setSinkForTest(sink: Sink | null): void {
  testSink = sink;
}

/** Tests: stand in for the build's env. */
export function __setEnvForTest(patch: Partial<Env>): void {
  env = { ...env, ...patch };
}

/** Tests: back to a fresh page load; `reload` keeps sessionStorage, as a real reload does. */
export function __resetForTest(opts: { reload?: boolean } = {}): void {
  env = defaultEnv();
  testSink = null;
  registered = null;
  demoMarked = false;
  allowed = null;
  phase = 'idle';
  active = null;
  generation++;
  pattern = '/';
  loadAttempts = 0;
  if (!opts.reload) clearQueue();
}

/** Tests: how often the Firebase sink module was asked for. */
export function __sinkLoadAttemptsForTest(): number {
  return loadAttempts;
}
