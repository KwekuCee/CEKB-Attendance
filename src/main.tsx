import { StrictMode, lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ToastProvider } from './context/ToastContext';
import { MobileOpeningScreen } from './components/MobileOpeningScreen';
import { MaintenanceGate } from './components/MaintenanceGate';
import { PWAInstallPrompt } from './components/PWAInstallPrompt';
import { SUPABASE_DEFAULT_URL } from './lib/supabaseConfig';
import './index.css';

const DeveloperPortal = lazy(() => import('./components/DeveloperPortal'));

/**
 * Purges all legacy local-database caches from browser storage and resets
 * stale sessions whenever the connected Supabase project changes so the UI
 * displays exclusively data from the active Supabase database.
 */
function purgeLegacyLocalDatabaseCaches() {
  try {
    const LEGACY_KEYS = [
      'cekb_local_portal_db_v1',
      'cekbu_churches',
      'cekbu_church_admins',
      'cekbu_global_services',
      'cekb_evangelism_records_v1',
      'cekb_portal_live_synced_v7',
    ];
    for (const key of LEGACY_KEYS) {
      localStorage.removeItem(key);
    }

    const activeProjectRef = (() => {
      try {
        return new URL(SUPABASE_DEFAULT_URL).hostname.split('.')[0] || '';
      } catch {
        return '';
      }
    })();

    const SYNC_MARKER_KEY = 'cekb_active_supabase_url';
    const previousUrl = localStorage.getItem(SYNC_MARKER_KEY);
    if (previousUrl !== SUPABASE_DEFAULT_URL) {
      localStorage.removeItem('gcyc_auth_session');
      localStorage.removeItem('gcyc_portal_token');
      localStorage.removeItem('cekb_offline_attendance');
      sessionStorage.removeItem('cekb_dev_token');

      // Remove Supabase Auth tokens belonging to any older Supabase project
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('sb-') && (!activeProjectRef || !k.startsWith(`sb-${activeProjectRef}-`))) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        localStorage.removeItem(k);
      }

      localStorage.setItem(SYNC_MARKER_KEY, SUPABASE_DEFAULT_URL);
    }
  } catch {
    /* ignore storage errors in restricted browsing modes */
  }
}

purgeLegacyLocalDatabaseCaches();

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
