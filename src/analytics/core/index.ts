// Usage analytics (s31). Screens import only `track`, `screen` and `setAnalyticsAllowed` from here.
// Importing this file registers the `app.tracker` slot (the integrator adds it to src/app/mount.ts).
import { registerSlot } from '../../app/slots';
import { AnalyticsTracker } from './Tracker';

registerSlot('app.tracker', AnalyticsTracker);

export { analyticsState, registerSink, screen, setAnalyticsAllowed, track, __setSinkForTest } from './gate';
export type { AnalyticsState, Sink } from './gate';
export { EVENTS } from './events';
export type { EventName, EventParams, Events } from './events';
export type { Params } from './privacy';
