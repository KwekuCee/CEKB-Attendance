import { StrictMode, lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ToastProvider } from './context/ToastContext';
import { MobileOpeningScreen } from './components/MobileOpeningScreen';
import { MaintenanceGate } from './components/MaintenanceGate';
import { PWAInstallPrompt } from './components/PWAInstallPrompt';
import './index.css';

const DeveloperPortal = lazy(() => import('./components/DeveloperPortal'));

const root = document.getElementById('root');
if (!root) throw new Error('Application root is missing');

function isDeveloperRoute(): boolean {
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const hash = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '').toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const devParam = (params.get('developer') || '').toLowerCase();
  return (
    path === '/developer' ||
    path.startsWith('/developer/') ||
    hash === 'developer' ||
    hash.startsWith('developer/') ||
    devParam === '1' ||
    devParam === 'true'
  );
}

function RootRouter() {
  const [isDeveloper, setIsDeveloper] = useState<boolean>(() => isDeveloperRoute());

  useEffect(() => {
    const syncRoute = () => setIsDeveloper(isDeveloperRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  if (isDeveloper) {
    return (
      <Suspense fallback={<div className="view-loader" role="status" aria-label="Loading"><span /></div>}>
        <DeveloperPortal />
      </Suspense>
    );
  }

  return (
    <MaintenanceGate>
      <MobileOpeningScreen>
        <App />
        <PWAInstallPrompt />
      </MobileOpeningScreen>
    </MaintenanceGate>
  );
}

// Suppress unhandled rejections and errors originating from browser extensions (e.g. MetaMask, Phantom)
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  const msg = (typeof reason === 'string' ? reason : reason?.message || '') + '';
  const stack = (reason?.stack || '') + '';
  if (
    msg.toLowerCase().includes('metamask') ||
    msg.toLowerCase().includes('ethereum') ||
    stack.includes('chrome-extension://') ||
    stack.includes('moz-extension://')
  ) {
    event.preventDefault();
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <RootRouter />
    </ToastProvider>
  </StrictMode>,
);
