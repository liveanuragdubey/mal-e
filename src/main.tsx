import { createRoot } from 'react-dom/client';
import type { ComponentType } from 'react';

// Builds before the shell exists: the glob is empty until s03 writes src/app/App.tsx and mount.ts.
const mounts = import.meta.glob('./app/mount.ts');
const apps = import.meta.glob<{ default?: ComponentType; App?: ComponentType }>('./app/App.tsx');

// viewport-fit=cover: keep the placeholder out of the notch and the home bar.
const placeholder = (
  <p style={{ font: '17px system-ui', margin: 0, padding: 'calc(env(safe-area-inset-top) + 24px) calc(env(safe-area-inset-right) + 24px) calc(env(safe-area-inset-bottom) + 24px) calc(env(safe-area-inset-left) + 24px)' }}>
    Mal-E is being built
  </p>
);

async function start() {
  for (const load of Object.values(mounts)) await load();
  const root = createRoot(document.getElementById('root')!);
  const loadApp = Object.values(apps)[0];
  if (!loadApp) {
    root.render(placeholder);
    return;
  }
  const mod = await loadApp();
  const App = mod.default ?? mod.App;
  root.render(App ? <App /> : placeholder);
}

void start();
