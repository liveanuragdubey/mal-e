// Compile-time checks only (never imported, never run): `npx tsc --noEmit` passes only while
// `track` refuses an unknown event and an undeclared parameter.
import { track } from './gate';

export function __typecheckTrack(): void {
  // Allowed: declared events with declared parameters.
  track('task_done', { kind: 'water', result: 'done' });
  track('plant_search', { result_count: 0, script: 'latin', query: 'tulsi' });
  track('welcome_shown');
  track('invite_ok', {});

  // @ts-expect-error an unknown event
  track('page_view', {});
  // @ts-expect-error an undeclared parameter
  track('task_done', { kind: 'water', result: 'done', note: 'leaves droopy' });
  // @ts-expect-error a parameter on an event that takes none (never the invite code)
  track('invite_ok', { code: 'ABC123' });
  // @ts-expect-error a missing required parameter
  track('plant_added', { source: 'search', status: 'have' });
  // @ts-expect-error a value outside the declared set
  track('sign_in_done', { method: 'phone' });
}
