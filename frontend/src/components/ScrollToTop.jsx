import { useLayoutEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';

const webScrollPositions = new Map();

const getScrollY = () => Math.max(
  window.scrollY || 0,
  window.pageYOffset || 0,
  document.scrollingElement?.scrollTop || 0,
  document.documentElement?.scrollTop || 0,
  document.body?.scrollTop || 0,
);

const scrollImmediately = top => {
  window.scrollTo({ top, left: 0, behavior: 'instant' });
  if (document.scrollingElement) document.scrollingElement.scrollTop = top;
  if (document.documentElement) document.documentElement.scrollTop = top;
  if (document.body) document.body.scrollTop = top;
};

export default function ScrollToTop() {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  const isNativeApp = Capacitor.isNativePlatform();

  useLayoutEffect(() => {
    if (!isNativeApp || !('scrollRestoration' in window.history)) return undefined;
    const previousMode = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = previousMode;
    };
  }, [isNativeApp]);

  useLayoutEffect(() => {
    if (!isNativeApp) return undefined;
    if (!window.__wpNativeScrollPositions) window.__wpNativeScrollPositions = new Map();
    const recordPosition = () => {
      const scrollY = getScrollY();
      window.__wpNativeScrollPositions.set(pathname, scrollY);
      const snapshot = window.__wpNativeRouteSnapshots?.get(pathname);
      if (snapshot) snapshot.dataset.nativeScrollY = String(scrollY);
    };
    window.addEventListener('scroll', recordPosition, { passive: true });
    return () => {
      // Layout-effect cleanup runs before the destination route resets scroll.
      // Save once more here, then detach so that destination scroll events can
      // never overwrite the route we are leaving with y=0.
      recordPosition();
      window.removeEventListener('scroll', recordPosition);
    };
  }, [isNativeApp, pathname]);

  useLayoutEffect(() => {
    if (!isNativeApp) {
      const saveWebScroll = () => {
        webScrollPositions.set(pathname, getScrollY());
      };
      window.addEventListener('scroll', saveWebScroll, { passive: true });
      if (pathname === '/songs') {
        try {
          if (sessionStorage.getItem('songs_app_restore_pending') === '1') {
            return () => window.removeEventListener('scroll', saveWebScroll);
          }
        } catch {
          // Storage can be unavailable in restricted browser contexts.
        }
      }
      if (navType === 'POP' && webScrollPositions.has(pathname)) {
        const savedY = webScrollPositions.get(pathname) || 0;
        window.requestAnimationFrame(() => window.scrollTo(0, savedY));
      } else {
        window.scrollTo(0, 0);
      }
      return () => {
        saveWebScroll();
        window.removeEventListener('scroll', saveWebScroll);
      };
    }

    const shouldRestore = window.__wpNativeRestoreScrollPath === pathname;
    window.__wpNativeRestoreScrollPath = null;
    if (!shouldRestore) {
      scrollImmediately(0);
      return undefined;
    }

    const targetY = Number(window.__wpNativeScrollPositions?.get(pathname) || 0);
    let cancelled = false;
    let frame = null;
    let stableFrames = 0;
    const startedAt = performance.now();
    document.body.classList.add('native-scroll-restoring');

    const finishRestore = () => {
      if (cancelled) return;
      document.body.classList.remove('native-scroll-restoring');
      window.dispatchEvent(new CustomEvent('wp-native-scroll-restored', {
        detail: { pathname, targetY },
      }));
    };

    const restore = () => {
      if (cancelled) return;
      scrollImmediately(targetY);
      const maxScroll = Math.max(0, (document.scrollingElement?.scrollHeight || 0) - window.innerHeight);
      const targetIsReachable = targetY <= maxScroll + 1;
      const targetIsApplied = Math.abs(getScrollY() - Math.min(targetY, maxScroll)) <= 2;
      stableFrames = targetIsReachable && targetIsApplied ? stableFrames + 1 : 0;
      const elapsed = performance.now() - startedAt;
      if (elapsed < 250 && stableFrames < 1) {
        frame = window.requestAnimationFrame(restore);
        return;
      }
      finishRestore();
    };

    // Restore in the layout phase so the live route never paints at y=0.
    // Retry on subsequent frames only when asynchronously rendered content
    // has not made the saved offset reachable yet.
    restore();
    return () => {
      cancelled = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.body.classList.remove('native-scroll-restoring');
    };
  }, [isNativeApp, pathname]);

  return null;
}
