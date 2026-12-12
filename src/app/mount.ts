// The mount list: one side-effect import per slice, so its index.ts registers its slots
// before the app renders. src/main.tsx loads this file first.
// The integrator adds one line per slice at wave end, for example:
//   import '../onboarding';
import '../data/firebase';
import '../analytics/core';
import '../care';
import '../onboarding';
import '../garden';
import '../light/ui';
import '../plan';
import '../vision';
import '../catalog/photos';
import '../admin';
import '../shop/browse';
import '../shop/seller';
import '../shop/referrals';
import '../social/feed';
import '../social/compose';
import '../demo/seed';
export {};
