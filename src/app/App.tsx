// The app: services, the router and the shell. src/main.tsx loads mount.ts first, then renders this.
import { useEffect } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { loadExtra } from '../admin';
import { ServicesProvider, useServices } from '../data/core/services';
import { Spinner } from '../ui';
import { Shell } from './Shell';

function ServicesShell() {
  const { isAdmin, demo, store, uid, profile } = useServices();
  const hasProfile = profile !== null;
  // Once a signed-in person with a profile is up (only members may read catalogExtra, so a
  // signed-out caller asks nothing): merge the admin-written plants into the catalogue. A refused
  // read merges nothing. Integrator, wave 10, from s20's request (mount.ts runs before services exist).
  useEffect(() => {
    if (uid && hasProfile) void loadExtra(store);
  }, [store, uid, hasProfile]);
  return <Shell isAdmin={isAdmin} demo={demo} />;
}

export function App() {
  return (
    <ServicesProvider
      fallback={
        <div className="app-loading">
          <Spinner label="Opening" />
        </div>
      }
    >
      <BrowserRouter>
        <ServicesShell />
      </BrowserRouter>
    </ServicesProvider>
  );
}

export default App;
