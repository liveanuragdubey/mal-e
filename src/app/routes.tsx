// Every route of the app (CLAUDE.md "Routes"). A route with no screen yet shows a Placeholder that names it.
// The integrator swaps a placeholder by adding the slice's screen to SCREENS below, one line per route.
import type { ComponentType } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { EmptyState, Screen, TopBar } from '../ui';
import { TodayScreen } from '../care';
import { GardenScreen, PlantScreen } from '../garden';
import { SpaceScreen } from '../light/ui';
import { PlantsScreen, PlantPage, RequestsScreen } from '../catalog/ui';
import { PhotoHelpScreen } from '../vision';
import { PlanScreen } from '../plan';
import { AdminScreen } from '../admin';
import { SettingsScreen, PrivacyScreen } from '../settings';
import { ShopScreen, ListingScreen } from '../shop/browse';
import { MyShopScreen } from '../shop/seller';
import { ReferralsScreen } from '../shop/referrals';
import { SocialScreen } from '../social/feed';
import { ComposeScreen } from '../social/compose';
import { FeedbackScreen } from '../feedback';
import { FeedbackInboxScreen } from '../feedback/inbox';

export type RouteName =
  | 'today'
  | 'garden'
  | 'garden-plant'
  | 'garden-plan'
  | 'space'
  | 'plants'
  | 'plant'
  | 'photo'
  | 'social'
  | 'social-new'
  | 'shop'
  | 'shop-listing'
  | 'my-shop'
  | 'referrals'
  | 'requests'
  | 'settings'
  | 'privacy'
  | 'feedback'
  | 'feedback-inbox'
  | 'admin';

type RouteDef = { name: RouteName; path: string; title: string; owner: string };

const DEFS: RouteDef[] = [
  { name: 'today', path: '/', title: 'Today', owner: 'care' },
  { name: 'garden', path: '/garden', title: 'My garden', owner: 'garden' },
  { name: 'garden-plant', path: '/garden/plant/:id', title: 'Plant', owner: 'garden' },
  { name: 'garden-plan', path: '/garden/plan', title: 'Floor plan', owner: 'plan' },
  { name: 'space', path: '/space/:id', title: 'Space', owner: 'light/ui' },
  { name: 'plants', path: '/plants', title: 'Plants', owner: 'catalog/ui' },
  { name: 'plant', path: '/plants/:catalogId', title: 'Plant guide', owner: 'catalog/ui' },
  { name: 'photo', path: '/photo', title: 'Photo help', owner: 'vision' },
  { name: 'social', path: '/social', title: 'Social', owner: 'social/feed' },
  { name: 'social-new', path: '/social/new', title: 'New post', owner: 'social/compose' },
  { name: 'shop', path: '/shop', title: 'Shop', owner: 'shop/browse' },
  { name: 'shop-listing', path: '/shop/:id', title: 'Listing', owner: 'shop/browse' },
  { name: 'my-shop', path: '/my-shop', title: 'My shop', owner: 'shop/seller' },
  { name: 'referrals', path: '/referrals', title: 'My referrals', owner: 'shop/referrals' },
  { name: 'requests', path: '/requests', title: 'My requests', owner: 'catalog/ui' },
  { name: 'settings', path: '/settings', title: 'Settings', owner: 'settings' },
  { name: 'privacy', path: '/privacy', title: 'Privacy', owner: 'settings' },
  { name: 'feedback', path: '/feedback', title: 'Feedback', owner: 'feedback' },
  { name: 'feedback-inbox', path: '/feedback/inbox', title: 'Feedback inbox', owner: 'feedback/inbox' },
  { name: 'admin', path: '/admin', title: 'Admin', owner: 'admin' },
];

/** The routes as data, for the analytics screen tracker: `name` is the one in `screen-<name>` test ids. */
export const ROUTES: { name: RouteName; path: string }[] = DEFS.map(({ name, path }) => ({ name, path }));

/** Titles, for placeholders, the drawer and anything else that names a route. */
export const ROUTE_TITLES: Record<RouteName, string> = Object.fromEntries(DEFS.map((d) => [d.name, d.title])) as Record<RouteName, string>;

/** The screens built so far. The integrator adds one entry per route as slices land, for example:
 *    today: TodayScreen,
 */
export const SCREENS: Partial<Record<RouteName, ComponentType>> = {
  today: TodayScreen,
  garden: GardenScreen,
  'garden-plant': PlantScreen,
  'garden-plan': PlanScreen,
  space: SpaceScreen,
  plants: PlantsScreen,
  plant: PlantPage,
  requests: RequestsScreen,
  photo: PhotoHelpScreen,
  settings: SettingsScreen,
  privacy: PrivacyScreen,
  admin: AdminScreen,
  shop: ShopScreen,
  'shop-listing': ListingScreen,
  'my-shop': MyShopScreen,
  referrals: ReferralsScreen,
  social: SocialScreen,
  'social-new': ComposeScreen,
  feedback: FeedbackScreen,
  'feedback-inbox': FeedbackInboxScreen,
};

/** A path that keeps `?demo=1` while the demo is on, so a reload stays in the demo. */
export function withDemo(path: string, demo: boolean): string {
  return demo ? `${path}?demo=1` : path;
}

export function Placeholder({ name }: { name: RouteName }) {
  const title = ROUTE_TITLES[name];
  return (
    <Screen name={name}>
      <TopBar title={title} />
      <div className="ui-body" data-route={name}>
        <EmptyState title={`${title} is on its way`} body="This part of the app is still being planted. Try another tab for now." />
      </div>
    </Screen>
  );
}

export function NotFound({ demo = false }: { demo?: boolean }) {
  return (
    <Screen name="not-found">
      <TopBar title="Not found" />
      <div className="ui-body">
        <EmptyState
          title="Nothing here"
          body="This address does not lead to anything. Even the weeds gave up on it."
          action={
            <Link className="ui-btn ui-btn--main" to={withDemo('/', demo)} data-testid="act-go-home">
              Go to Today
            </Link>
          }
        />
      </div>
    </Screen>
  );
}

export function AppRoutes({ demo = false, screens = SCREENS }: { demo?: boolean; screens?: Partial<Record<RouteName, ComponentType>> }) {
  return (
    <Routes>
      {DEFS.map(({ name, path }) => {
        const S = screens[name];
        return <Route key={name} path={path} element={S ? <S /> : <Placeholder name={name} />} />;
      })}
      <Route path="*" element={<NotFound demo={demo} />} />
    </Routes>
  );
}
