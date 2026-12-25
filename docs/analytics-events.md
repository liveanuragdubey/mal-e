# Analytics events

Nothing personal is sent: no user id, name, e-mail, phone number, photo, note or post text, coordinates or invite code. Nothing is sent in the demo, before consent, or with the switch in Settings off.

Analytics events (`src/analytics/core/events.ts` copies this table; every event also carries `page_location`):
| Event | Parameters | Fired by | Answers (PRD section 3) |
|---|---|---|---|
| `app_open` | display: 'standalone'\|'browser' | s31 tracker, once a page load | installs, return use |
| `screen_view` | firebase_screen, firebase_screen_class: the route name | s31 tracker, each route change | which tabs and screens are used |
| `welcome_shown` | none | s13, the sign-in step | first-run funnel |
| `install_prompt_shown` | where: 'in_app_browser'\|'ios_safari' | s13, "Open in Safari first" or "Add to Home Screen first" | first-run funnel |
| `sign_in_done` | method: 'google'\|'email' | s13 | first-run funnel |
| `invite_ok` | none (never the code) | s13 | first-run funnel |
| `consent_done` | none (sent at consent, when sending starts) | s13 | first-run funnel |
| `city_set` | city: city name; how: 'search'\|'location' | s13 | first-run funnel |
| `plant_search` | result_count: number; script: 'latin'\|'devanagari'; query: string, only when result_count is 0 | s10, when typing pauses for 1 s or the search is submitted | search finds the plant |
| `plant_opened` | from: 'search'\|'browse'\|'photo' | s10 | search ends in a tap on a result |
| `plant_added` | source: 'search'\|'browse'\|'photo'\|'request'; status: 'have'\|'planned'; ms_since_plants: number | s10 | 3 or more plants; time to add a plant (under 30 s) |
| `task_done` | kind: TaskKind; result: 'done'\|'skipped'\|'logged' ('logged': care logged at will from the plant page, wave 26) | s09, s63 | return use |
| `guide_opened` | topic | s09 | guidance trusted (reports per 100 guide views) |
| `report_mistake` | where: 'guide'\|'about'; topic (guide only) | s09, s21 | guidance trusted |
| `request_plant` | with_image: boolean | s10 | search finds the plant |
| `space_created` | kind; facing: Facing\|'unknown' | s12 | spaces in use |
| `light_photo_added` | mark | s12 | light photos in use |
| `floor_plan_set` | replaced: boolean | s16 | floor plan in use |
| `photo_help` | task: 'identify'\|'diagnose'; mode: 'sample'\|'live'; outcome: 'ok'\|'refused'\|'paused'\|'limit'\|'error' | s15 | photo credits |
| `post_created` (release 2) | with_video: boolean; with_image: boolean; attach: 'none'\|'listing'\|'link' | s24 | Social in use |
| `post_liked` (release 2) | none | s23 | Social in use |
| `listing_viewed` (release 2) | category; from_post: boolean | s25 | Shop in use |
| `seller_contacted` (release 2) | method: 'whatsapp'\|'call'; from_post: boolean | s25 | Shop in use |
| `referral_tapped` (release 2) | target: 'listing'\|'link' | s27 | referrals in use |
