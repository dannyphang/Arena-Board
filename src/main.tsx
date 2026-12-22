import {StrictMode, Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// RGB LED Strip runs on its own pages (big screen + phone controller) outside the lobby app.
const RgbScreen = lazy(() => import('./components/RgbLedStrip/RgbScreen'));
const RgbController = lazy(() => import('./components/RgbLedStrip/RgbController'));

function Root() {
  const path = window.location.pathname.replace(/\/+$/, '');
  const controllerMatch = path.match(/^\/rgb\/c(?:\/([A-Za-z]{4}))?$/);
  if (controllerMatch) return <RgbController initialCode={controllerMatch[1]} />;
  if (path === '/rgb') return <RgbScreen />;
  return <App />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<div className="min-h-screen bg-slate-950" />}>
      <Root />
    </Suspense>
  </StrictMode>,
);
