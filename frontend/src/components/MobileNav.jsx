import { useCallback, useEffect, useState, useRef } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { usePwaOfflineGuard } from '../hooks/usePwaOfflineGuard';
import { triggerHaptic } from '../utils/nativeFeatures';
import { scheduleCoreRoutePrefetch } from '../utils/routePrefetch';
import { resilientFetchJson } from '../utils/resilientFetch';
import { Capacitor } from '@capacitor/core';
import { TabBar } from 'glisse';
import './MobileNav.css';

export default function MobileNav() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { guardPath } = usePwaOfflineGuard();
  const location = useLocation();
  const navigate = useNavigate();
  const isNativeApp = Capacitor.isNativePlatform();

  const [chatBadgeCount, setChatBadgeCount] = useState(0);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [optimisticTab, setOptimisticTab] = useState(null);
  const tabTransitionRef = useRef(null);
  const suppressClickUntilRef = useRef(0);

  // Clear stale optimisticTab as soon as the route actually changes so
  // subsequent swipes or back navigations never match an old fromPath.
  useEffect(() => {
    setOptimisticTab((prev) => (prev && prev.fromPath !== location.pathname ? null : prev));
  }, [location.pathname]);

  // Warm up primary tab chunks during idle time for instant tab switching
  useEffect(() => {
    scheduleCoreRoutePrefetch(Boolean(user));
  }, [user]);

  useEffect(() => {
    const handleFocusIn = (e) => {
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) {
        const type = e.target?.type?.toLowerCase();
        if (type !== 'checkbox' && type !== 'radio' && type !== 'button' && type !== 'submit') {
          setIsKeyboardOpen(true);
          document.body.classList.add('keyboard-open');
        }
      }
    };

    const handleFocusOut = () => {
      setTimeout(() => {
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'textarea' && !document.activeElement?.isContentEditable) {
          setIsKeyboardOpen(false);
          document.body.classList.remove('keyboard-open');
        }
      }, 100);
    };

    const handleVisualViewportResize = () => {
      if (window.visualViewport) {
        const isShrunk = window.visualViewport.height < window.innerHeight * 0.8;
        setIsKeyboardOpen(isShrunk);
        if (isShrunk) {
          document.body.classList.add('keyboard-open');
        } else {
          document.body.classList.remove('keyboard-open');
        }
      }
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleVisualViewportResize);
      window.visualViewport.addEventListener('scroll', handleVisualViewportResize);
    }

    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      document.body.classList.remove('keyboard-open');
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleVisualViewportResize);
        window.visualViewport.removeEventListener('scroll', handleVisualViewportResize);
      }
    };
  }, []);

  useEffect(() => {
    let intervalId = null;
    let cancelled = false;
    let activeController = null;

    const fetchBadgeCount = async () => {
      if (!user) {
        if (!cancelled) setChatBadgeCount(0);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }

      activeController?.abort();
      activeController = new AbortController();

      try {
        const data = await resilientFetchJson(`/chat_api.php?action=badge_summary&t=${Date.now()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          timeoutMs: 8000,
          retries: 1,
          signal: activeController.signal,
        });
        if (!cancelled && data.ok) {
          setChatBadgeCount(Number(data.total || 0));
        }
      } catch (err) {
        if (!cancelled && err?.name !== 'AbortError') {
          setChatBadgeCount(0);
        }
      }
    };

    fetchBadgeCount();

    if (user) {
      intervalId = window.setInterval(() => {
        const currentPath = window.location.pathname;
        if (currentPath === '/chats' || currentPath.startsWith('/chat/')) return;
        fetchBadgeCount();
      }, 8000);
      const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          fetchBadgeCount();
        }
      };
      window.addEventListener('focus', fetchBadgeCount);
      window.addEventListener('wp-friendship-updated', fetchBadgeCount);
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        cancelled = true;
        activeController?.abort();
        if (intervalId) window.clearInterval(intervalId);
        window.removeEventListener('focus', fetchBadgeCount);
        window.removeEventListener('wp-friendship-updated', fetchBadgeCount);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }

    return () => {
      cancelled = true;
      activeController?.abort();
      if (intervalId) window.clearInterval(intervalId);
    };
  }, [user]);

  const profilePath = user ? '/profile' : '/login?next=/profile';

  const getActiveValue = () => {
    const path = location.pathname;
    if (path === '/') return '/';
    if (path === '/songs' || path === '/transpose' || path.startsWith('/song/')) return '/songs';
    if (path === '/chats' || path.startsWith('/chat/')) return '/chats';
    if (path === '/profile' || path === '/login' || path === '/settings') return profilePath;
    return null;
  };

  const routeActiveValue = getActiveValue();
  const activeValue = optimisticTab && optimisticTab.fromPath === location.pathname
    ? optimisticTab.target
    : routeActiveValue;
  const chatBadge = user && chatBadgeCount > 0 ? (chatBadgeCount > 9 ? '9+' : chatBadgeCount) : null;

  const mainTabs = [
    {
      value: '/',
      label: t('nav.home', 'Գլխավոր'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
          <polyline points="9 22 9 12 15 12 15 22"></polyline>
        </svg>
      ),
    },
    {
      value: '/songs',
      label: t('nav.songs', 'Երգեր'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
      ),
    },
    {
      value: '/chats',
      label: t('chats.chats', 'Չաթեր'),
      icon: (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>
          </svg>
          {chatBadge && <span className="nav-count-badge">{chatBadge}</span>}
        </>
      ),
    },
    {
      value: profilePath,
      label: user ? t('profile.title', 'Պրոֆիլ') : t('nav.login', 'Մուտք'),
      icon: user ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
          <circle cx="12" cy="7" r="4"></circle>
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path>
          <polyline points="10 17 15 12 10 7"></polyline>
          <line x1="15" y1="12" x2="3" y2="12"></line>
        </svg>
      ),
    },
  ];

  const switchNativeTab = useCallback((path, swipeDirection = null) => {
    const targetPathname = path.split('?')[0];
    if (targetPathname === location.pathname || tabTransitionRef.current || window.__wpNativeTransitionInFlight) return;
    const performNavigation = () => navigate(path, { replace: true });
    if (!isNativeApp) {
      performNavigation();
      return;
    }

    const transitionToken = {};
    tabTransitionRef.current = transitionToken;
    window.__wpNativeTransitionInFlight = true;
    document.body.classList.add('native-transition-running', 'native-tab-switching');

    let coverLayer = null;
    const snapshot = window.__wpNativeRouteSnapshots?.get(targetPathname);
    if (snapshot) {
      window.__wpNativeRouteSnapshots.delete(targetPathname);
      snapshot.classList.remove('native-tab-transition', 'native-push-transition', 'native-pop-transition');
      snapshot.classList.add('native-tab-cover-content');
      const savedY = Number(snapshot.dataset.nativeScrollY || 0);
      snapshot.style.transform = savedY > 0 ? `translate3d(0, -${savedY}px, 0)` : 'translate3d(0, 0, 0)';
      snapshot.setAttribute('inert', '');
      coverLayer = document.createElement('div');
      coverLayer.className = 'native-tab-cover-layer';
      coverLayer.setAttribute('aria-hidden', 'true');
      coverLayer.appendChild(snapshot);
      document.body.appendChild(coverLayer);
    }

    let timeoutId = null;
    let completed = false;
    const exitX = swipeDirection === 'left' ? '-18px' : swipeDirection === 'right' ? '18px' : '0px';
    const exitY = swipeDirection ? '0px' : '4px';
    const finishTabSwitch = (event) => {
      if (completed || (event?.detail?.pathname && event.detail.pathname !== targetPathname)) return;
      completed = true;
      window.removeEventListener('wp-native-scroll-restored', finishTabSwitch);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (coverLayer) {
        coverLayer.animate([
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: `translate3d(${exitX}, ${exitY}, 0)` }
        ], { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' })
          .finished.then(() => coverLayer?.remove()).catch(() => coverLayer?.remove());
      }
      if (tabTransitionRef.current === transitionToken) tabTransitionRef.current = null;
      document.body.classList.remove('native-transition-running', 'native-tab-switching');
      window.__wpNativeTransitionInFlight = false;
      window.dispatchEvent(new CustomEvent('wp-native-transition-idle'));
    };

    window.addEventListener('wp-native-scroll-restored', finishTabSwitch);
    timeoutId = window.setTimeout(() => finishTabSwitch(), 250);
    window.__wpNativeRestoreScrollPath = targetPathname;
    flushSync(performNavigation);
  }, [isNativeApp, location.pathname, navigate]);

  useEffect(() => {
    const primaryPaths = ['/', '/songs', '/chats', '/profile', '/login'];
    if (!isNativeApp || !primaryPaths.includes(location.pathname)) {
      return undefined;
    }

    let start = null;
    const isHorizontalScroller = (target) => {
      for (let node = target; node && node !== document.body; node = node.parentElement) {
        if (!(node instanceof HTMLElement)) continue;
        const overflow = getComputedStyle(node).overflowX;
        if ((overflow === 'auto' || overflow === 'scroll') && node.scrollWidth > node.clientWidth + 8) return true;
      }
      return false;
    };

    const onStart = (event) => {
      if (
        event.touches.length !== 1 ||
        tabTransitionRef.current ||
        isKeyboardOpen ||
        document.querySelector('.sla-modal-overlay, .sv-modal-overlay, .modal-backdrop, .modal-overlay, .profile-lang-modal, .drawer-overlay, [data-modal-open="true"]') ||
        event.target?.closest?.('input, textarea, select, [contenteditable], [data-no-swipe], .no-swipe-nav, .mobile-bottom-nav-wrap, .lg-tab-bar, .lg-segmented') ||
        isHorizontalScroller(event.target)
      ) {
        start = null;
        return;
      }
      const touch = event.touches[0];
      // Leave screen edges free for OS back-swipe gestures
      if (touch.clientX < 20 || touch.clientX > window.innerWidth - 20) {
        start = null;
        return;
      }
      start = { x: touch.clientX, y: touch.clientY, t: Date.now() };
    };

    const onCancel = () => {
      start = null;
    };

    const onEnd = (event) => {
      if (!start || event.changedTouches.length !== 1) return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const dt = Date.now() - start.t;
      start = null;

      if (Math.abs(dx) < 58 || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      if (dt > 750 && Math.abs(dx) < 95) return;

      const tabs = user ? ['/', '/songs', '/chats', profilePath] : ['/', '/songs', profilePath];
      const currentIndex = location.pathname === '/login' || location.pathname === '/profile'
        ? tabs.length - 1
        : tabs.indexOf(location.pathname);
      if (currentIndex === -1) return;

      const nextIndex = currentIndex + (dx < 0 ? 1 : -1);
      const target = tabs[nextIndex];
      if (!target || !guardPath(target)) return;

      // Swallow the synthetic click event that mobile browsers fire right after touchend
      // so swiping across a button/card (e.g. Friends on Chats/Profile) never triggers its onClick.
      suppressClickUntilRef.current = Date.now() + 450;
      triggerHaptic('Light');
      flushSync(() => {
        setOptimisticTab({ fromPath: location.pathname, target });
      });
      switchNativeTab(target, dx < 0 ? 'left' : 'right');
    };

    const onClickCapture = (event) => {
      if (Date.now() < suppressClickUntilRef.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onCancel, { passive: true });
    document.addEventListener('click', onClickCapture, true);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
      document.removeEventListener('click', onClickCapture, true);
    };
  }, [isNativeApp, location.pathname, profilePath, user, isKeyboardOpen, guardPath, switchNativeTab]);

  const handleTabChange = (nextPath) => {
    if (!nextPath || !guardPath(nextPath)) return;
    triggerHaptic('Light');
    if (location.pathname !== nextPath) {
      // Synchronously commit the new tab value before glisse's next animation
      // frame so its spring settles once on the target tab instead of bouncing
      // back to the previous tab and animating a second time.
      flushSync(() => {
        setOptimisticTab({ fromPath: location.pathname, target: nextPath });
      });
      if (isNativeApp) {
        switchNativeTab(nextPath);
      } else {
        navigate(nextPath);
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (location.pathname.startsWith('/chat/') || isKeyboardOpen) {
    return null;
  }

  return createPortal(
    <div
      id="wpAppDock"
      className={`mobile-bottom-nav-wrap ${isKeyboardOpen ? 'keyboard-hidden' : ''}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <TabBar
        className="wp-glisse-tabbar"
        aria-label={t('nav.main', 'Main navigation')}
        items={mainTabs}
        value={activeValue}
        onValueChange={handleTabChange}
      />
    </div>,
    document.body,
  );
}
