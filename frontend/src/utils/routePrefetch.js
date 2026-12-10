/**
 * Zero-latency route chunk prefetcher.
 * Warms up primary app tab chunks during idle time (network-aware, respects Save-Data)
 * and on tab hover/touch so switching tabs feels instantaneous.
 */

const prefetchedPaths = new Set();
let idleScheduled = false;

const ROUTE_LOADERS = {
  '/songs': () => import('../pages/Songs'),
  '/bible': () => import('../pages/Bible'),
  '/chats': () => import('../pages/ChatsList'),
  '/profile': () => import('../pages/Profile'),
  '/login': () => import('../pages/Login'),
  '/setlists': () => import('../pages/Setlists'),
  '/church': () => import('../pages/ChurchHub'),
  '/media': () => import('../pages/MediaHub'),
  '/settings': () => import('../pages/Settings'),
};

function isConstrainedNetwork() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return true;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!conn) return false;
  if (conn.saveData) return true;
  const type = String(conn.effectiveType || '').toLowerCase();
  return type === 'slow-2g' || type === '2g';
}

export function prefetchRoute(path) {
  if (!path || prefetchedPaths.has(path)) return;
  const loader = ROUTE_LOADERS[path];
  if (!loader) return;
  prefetchedPaths.add(path);
  loader().catch(() => {
    prefetchedPaths.delete(path);
  });
}

export function scheduleCoreRoutePrefetch(isAuthenticated = false) {
  if (idleScheduled || typeof window === 'undefined' || isConstrainedNetwork()) return;
  idleScheduled = true;

  const coreRoutes = isAuthenticated
    ? ['/songs', '/bible', '/chats', '/profile']
    : ['/songs', '/bible', '/login'];

  const run = () => {
    if (isConstrainedNetwork()) return;
    coreRoutes.forEach((route, idx) => {
      window.setTimeout(() => prefetchRoute(route), idx * 350);
    });
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    window.setTimeout(run, 1800);
  }
}
