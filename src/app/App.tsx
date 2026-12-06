// The app: services, the router and the shell. src/main.tsx loads mount.ts first, then renders this.
import { BrowserRouter } from 'react-router-dom';
import { ServicesProvider, useServices } from '../data/core/services';
import { Spinner } from '../ui';
import { Shell } from './Shell';

function ServicesShell() {
  const { isAdmin, demo } = useServices();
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
