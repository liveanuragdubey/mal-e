// The analytics events table: a copy of CLAUDE.md's "Analytics events" table, the contract the
// firing slices code against. `Events` gives each event's parameters and their types (so `track`
// refuses an unknown event or an undeclared parameter at compile time); `EVENTS` is the same table
// as data, used at send time to drop anything undeclared. Every event also carries `page_location`,
// added by the core, never by the caller.
import type { Facing, LightObs, Listing, Space, TaskKind } from '../../domain/types';

/** No parameters: `{}` with any property refused. */
type None = Record<string, never>;

export type Events = {
  app_open: { display: 'standalone' | 'browser' };
  screen_view: { firebase_screen: string; firebase_screen_class: string };
  welcome_shown: None;
  install_prompt_shown: { where: 'in_app_browser' | 'ios_safari' };
  sign_in_done: { method: 'google' | 'email' };
  invite_ok: None;
  consent_done: None;
  city_set: { city: string; how: 'search' | 'location' };
  /** `query` only when result_count is 0; the core cuts it to 40 characters. */
  plant_search: { result_count: number; script: 'latin' | 'devanagari'; query?: string };
  plant_opened: { from: 'search' | 'browse' | 'photo' };
  plant_added: { source: 'search' | 'browse' | 'photo' | 'request'; status: 'have' | 'planned'; ms_since_plants: number };
  task_done: { kind: TaskKind; result: 'done' | 'skipped' | 'logged' };
  guide_opened: { topic: string };
  /** `topic` for where 'guide' only. */
  report_mistake: { where: 'guide' | 'about'; topic?: string };
  request_plant: { with_image: boolean };
  space_created: { kind: Space['kind']; facing: Facing | 'unknown' };
  light_photo_added: { mark: LightObs['mark'] };
  floor_plan_set: { replaced: boolean };
  photo_help: {
    task: 'identify' | 'diagnose';
    mode: 'sample' | 'live';
    outcome: 'ok' | 'refused' | 'paused' | 'limit' | 'error';
  };
  post_created: { with_video: boolean; with_image: boolean; attach: 'none' | 'listing' | 'link' };
  post_liked: None;
  listing_viewed: { category: Listing['category']; from_post: boolean };
  seller_contacted: { method: 'whatsapp' | 'call'; from_post: boolean };
  referral_tapped: { target: 'listing' | 'link' };
};

export type EventName = keyof Events;
export type EventParams<K extends EventName> = Events[K];

type ParamKind = 'string' | 'number' | 'boolean';
export type EventDef<K extends EventName> = {
  /** Release 1 events fire now; release 2 events belong to Social and Shop. */
  release: 1 | 2;
  params: { readonly [P in keyof Events[K]]-?: ParamKind };
};

/** The table as data, in CLAUDE.md's order. */
export const EVENTS: { readonly [K in EventName]: EventDef<K> } = {
  app_open: { release: 1, params: { display: 'string' } },
  screen_view: { release: 1, params: { firebase_screen: 'string', firebase_screen_class: 'string' } },
  welcome_shown: { release: 1, params: {} },
  install_prompt_shown: { release: 1, params: { where: 'string' } },
  sign_in_done: { release: 1, params: { method: 'string' } },
  invite_ok: { release: 1, params: {} },
  consent_done: { release: 1, params: {} },
  city_set: { release: 1, params: { city: 'string', how: 'string' } },
  plant_search: { release: 1, params: { result_count: 'number', script: 'string', query: 'string' } },
  plant_opened: { release: 1, params: { from: 'string' } },
  plant_added: { release: 1, params: { source: 'string', status: 'string', ms_since_plants: 'number' } },
  task_done: { release: 1, params: { kind: 'string', result: 'string' } },
  guide_opened: { release: 1, params: { topic: 'string' } },
  report_mistake: { release: 1, params: { where: 'string', topic: 'string' } },
  request_plant: { release: 1, params: { with_image: 'boolean' } },
  space_created: { release: 1, params: { kind: 'string', facing: 'string' } },
  light_photo_added: { release: 1, params: { mark: 'string' } },
  floor_plan_set: { release: 1, params: { replaced: 'boolean' } },
  photo_help: { release: 1, params: { task: 'string', mode: 'string', outcome: 'string' } },
  post_created: { release: 2, params: { with_video: 'boolean', with_image: 'boolean', attach: 'string' } },
  post_liked: { release: 2, params: {} },
  listing_viewed: { release: 2, params: { category: 'string', from_post: 'boolean' } },
  seller_contacted: { release: 2, params: { method: 'string', from_post: 'boolean' } },
  referral_tapped: { release: 2, params: { target: 'string' } },
};

/** Google Analytics' reserved event names on the web (Google's list, read 7 Dec 2026). */
export const GA_RESERVED_EVENTS: readonly string[] = [
  'ad_impression',
  'app_remove',
  'app_store_refund',
  'app_store_subscription_cancel',
  'app_store_subscription_renew',
  'click',
  'error',
  'file_download',
  'first_open',
  'first_visit',
  'form_start',
  'form_submit',
  'in_app_purchase',
  'page_view',
  'scroll',
  'session_start',
  'user_engagement',
  'view_complete',
  'video_progress',
  'video_start',
  'view_search_results',
];

/** The one parameter the core adds to every event. */
export const PAGE_LOCATION = 'page_location';

export function isEventName(name: string): name is EventName {
  return Object.prototype.hasOwnProperty.call(EVENTS, name);
}
