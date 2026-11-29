import { useEffect } from 'react';

const EDGE_ZONE = 42;
const SWIPE_THRESHOLD = 56;
const VERTICAL_TOLERANCE = 1.35;
let homeGuardInstalledForDocument = false;

const isTextEntryTarget = (target) => {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], .no-swipe-nav'));
};

const isDetailInteractiveTarget = (target) => {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('input, textarea, select, button, a, [role="button"], [contenteditable="true"], .no-swipe-nav'));
};

const isHorizontalScrollTarget = (target) => {
  if (!target || typeof target.closest !== 'function') return false;

  // 1. Dedicated horizontal containers, cards, and carousels
  if (
    target.closest(
      '.no-swipe-nav, [data-no-swipe], .hub-horizontal, .recent-songs-scroll, .hub-fav-card, .recent-song-card, .sla-song-card, .sla-item-list, .song-filter-nav, .tag-scroll, .category-pills, .chip-group'
    )
  ) {
    return true;
  }

  // 2. Any ancestor with horizontal scroll overflow
  let el = target;
  while (el && el !== document.body && el !== document.documentElement) {
    try {
      const style = window.getComputedStyle(el);
      const overflowX = style.overflowX;
      if ((overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth) {
        return true;
      }
    } catch (_) {}
    el = el.parentElement;
  }

  return false;
};

const getNavIndex = (pathname, routes) => routes.findIndex((route) => {
  const routePath = route.path.split('?')[0];
  return routePath === pathname;
});

const getFallbackBackPath = (pathname, user) => {
  if (pathname.startsWith('/song/') || pathname === '/favorites' || pathname === '/transpose') return '/songs';
  if (pathname.startsWith('/chat/') || pathname === '/friends') return '/chats';
  if (pathname.startsWith('/settings') || pathname === '/notifications') return user ? '/profile' : '/';
  if (pathname.startsWith('/setlists/')) return '/setlists';
  if (pathname.startsWith('/news/')) return '/news';
  return '/';
};

export function usePwaSwipeNavigation({
  enabled,
  pathname,
  navigate,
  canAccessPath,
  onBlocked,
  user,
}) {
  useEffect(() => {
    if (!enabled || pathname !== '/') return undefined;

    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const state = window.history.state || {};
    const hasCurrentHomeGuard = state.wpHomeBackGuard && state.wpHomeBackGuardUrl === currentUrl;
    if (!homeGuardInstalledForDocument || !hasCurrentHomeGuard) {
      window.history.replaceState({ ...state, wpHomeBackGuardBase: true }, '', currentUrl);
      window.history.pushState({ ...state, wpHomeBackGuard: true, wpHomeBackGuardUrl: currentUrl }, '', currentUrl);
      homeGuardInstalledForDocument = true;
    }

    const onPopState = () => {
      if (window.location.pathname !== '/') {
        navigate('/', { replace: true });
      }
      window.history.pushState({
        ...(window.history.state || state),
        wpHomeBackGuard: true,
        wpHomeBackGuardUrl: currentUrl,
      }, '', currentUrl);
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [enabled, navigate, pathname]);

  useEffect(() => {
    if (!enabled) return undefined;
    if (pathname.startsWith('/register') || pathname.startsWith('/forgot-password')) return undefined;

    const routes = user
      ? [
          { key: 'home', path: '/' },
          { key: 'songs', path: '/songs' },
          { key: 'chats', path: '/chats' },
          { key: 'profile', path: '/profile' },
        ]
      : [
          { key: 'home', path: '/' },
          { key: 'songs', path: '/songs' },
          { key: 'profile', path: '/login?next=/profile' },
        ];

    let startX = 0;
    let startY = 0;
    let tracking = false;
    let horizontalIntent = false;
    let isPrimaryRoute = false;
    let navigationLocked = false;

    const getTargetRoute = (direction) => {
      const currentIndex = getNavIndex(pathname, routes);
      if (currentIndex < 0) return null;
      const nextIndex = currentIndex + direction;
      if (nextIndex < 0 || nextIndex >= routes.length) return null;
      return routes[nextIndex];
    };

    const goToRoute = (route) => {
      if (!route) return false;
      if (typeof canAccessPath === 'function' && !canAccessPath(route.path)) {
        if (typeof onBlocked === 'function') onBlocked();
        return false;
      }
      navigate(route.path, { replace: true });
      return true;
    };

    const goBack = () => {
      const historyIndex = Number(window.history.state?.idx);
      if (Number.isFinite(historyIndex) && historyIndex > 0) {
        navigate(-1);
        return true;
      }

      const fallbackPath = getFallbackBackPath(pathname, user);
      if (typeof canAccessPath === 'function' && !canAccessPath(fallbackPath)) {
        if (typeof onBlocked === 'function') onBlocked();
        return false;
      }
      navigate(fallbackPath, { replace: true });
      return true;
    };

    const onTouchStart = (event) => {
      if (event.touches.length !== 1) return;

      const touch = event.touches[0];
      const width = window.innerWidth || document.documentElement.clientWidth || 0;
      const nearLeftEdge = touch.clientX <= EDGE_ZONE;
      const nearRightEdge = touch.clientX >= width - EDGE_ZONE;
      isPrimaryRoute = getNavIndex(pathname, routes) >= 0;

      if (isTextEntryTarget(event.target)) return;
      if (isHorizontalScrollTarget(event.target)) return;
      if (!isPrimaryRoute && isDetailInteractiveTarget(event.target)) return;
      if (pathname.startsWith('/song/') && (window.location.search.includes('setlist_') || window.location.search.includes('list='))) {
        return;
      }

      tracking = isPrimaryRoute || nearLeftEdge;
      horizontalIntent = false;
      startX = touch.clientX;
      startY = touch.clientY;

      if (tracking) {
        document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
      }
    };

    const stopTracking = () => {
      if (tracking) {
        document.removeEventListener('touchmove', onTouchMove, true);
      }
      tracking = false;
      horizontalIntent = false;
    };

    const onTouchMove = (event) => {
      if (!tracking || event.touches.length !== 1) {
        stopTracking();
        return;
      }

      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      // If vertical movement dominates, this is a page scroll: immediately stop tracking and detach listener
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 5) {
        stopTracking();
        return;
      }

      if (isHorizontalScrollTarget(event.target)) {
        stopTracking();
        return;
      }

      if (!horizontalIntent && Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * VERTICAL_TOLERANCE) {
        horizontalIntent = true;
      }

      if (horizontalIntent && event.cancelable) {
        event.preventDefault();
      }
    };

    const onTouchEnd = (event) => {
      if (!tracking || navigationLocked) {
        stopTracking();
        return;
      }
      const touch = event.changedTouches?.[0] || event.touches?.[0];
      if (!touch) {
        stopTracking();
        return;
      }
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      stopTracking();

      if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * VERTICAL_TOLERANCE) {
        return;
      }

      if (!isPrimaryRoute) {
        if (dx > 0) {
          navigationLocked = goBack();
        }
        return;
      }

      const targetRoute = getTargetRoute(dx < 0 ? 1 : -1);
      if (!targetRoute) return;
      navigationLocked = goToRoute(targetRoute);
    };

    const onTouchCancel = () => {
      stopTracking();
    };

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      stopTracking();
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [canAccessPath, enabled, navigate, onBlocked, pathname, user]);
}
