import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { API_BASE_URL } from '../utils/nativeConfig';
import { useIsAppMode } from '../hooks/useIsPWA';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { triggerHaptic } from '../utils/nativeFeatures';
import { Button as GlisseButton } from 'glisse';
import LanguageSwitcher from '../components/LanguageSwitcher';
import {
  getBiometricStatus,
  isBiometricLoginEnabled,
  saveBiometricCredentials,
  performBiometricLogin,
  getBiometricAccount,
} from '../utils/biometricAuth';
import './Login.css';

const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());

const Login = () => {
  const navigate = useNavigate();
  const isPWA = useIsAppMode();
  const { user, setUser, checkAuth } = useAuth();
  const isSubmittingRef = useRef(false);
  const [searchParams] = useSearchParams();
  const source = searchParams.get('source') || (isPWA ? 'pwa' : 'web');
  const rawNext = searchParams.get('next') || '/';
  const next = (rawNext.startsWith('/login') || rawNext.startsWith('/register') || rawNext.startsWith('/logout')) ? '/' : rawNext;
  
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const { t, language } = useLanguage();
  const [isLoading, setIsLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [lastLoginMethod, setLastLoginMethod] = useState(() => {
    try {
      return localStorage.getItem('wp_last_login_method') || '';
    } catch {
      return '';
    }
  });
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState('Face ID');
  const [biometricReady, setBiometricReady] = useState(false);
  const [biometricAccount, setBiometricAccount] = useState('');
  const [biometricConfirmOpen, setBiometricConfirmOpen] = useState(false);
  const [viewMode, setViewMode] = useState(() => {
    if (searchParams.get('mode') === 'login') return 'login';
    return isPWA ? 'welcome' : 'login';
  });

  useEffect(() => {
    let cancelled = false;
    const checkBio = async () => {
      const status = await getBiometricStatus();
      if (!cancelled && status.available) {
        setBiometricAvailable(true);
        if (status.label) setBiometricLabel(status.label);
        const hasSaved = await isBiometricLoginEnabled();
        const savedAccount = hasSaved ? await getBiometricAccount() : '';
        if (!cancelled) {
          setBiometricReady(hasSaved);
          setBiometricAccount(savedAccount);
        }
      }
    };
    checkBio();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (isPWA && searchParams.get('action') === 'forgot') {
      navigate(`/forgot-password?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`, { replace: true });
      return;
    }
    const socialError = searchParams.get('social_error');
    if (socialError) {
      setError(decodeURIComponent(socialError));
    }
  }, [searchParams, isPWA, navigate, next, source]);

  useEffect(() => {
    if (user) {
      navigate(next, { replace: true });
      return;
    }
    // If user navigated to /login while a server session or remember_me cookie exists, verify immediately
    if (searchParams.get('logged_out') !== '1') {
      checkAuth().catch(() => {});
    }
  }, [user, navigate, next, checkAuth, searchParams]);

  // Apply visual viewport fix for iOS PWA keyboard
  useEffect(() => {
    const applyViewportHeight = () => {
      const vvh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      document.body.style.setProperty('--vv-height', vvh + 'px');
    };

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', applyViewportHeight);
      window.visualViewport.addEventListener('scroll', applyViewportHeight);
      applyViewportHeight();
    }

    return () => {
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', applyViewportHeight);
        window.visualViewport.removeEventListener('scroll', applyViewportHeight);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadSocialStatus = async () => {
      try {
        const response = await fetch('/social_auth.php?action=status', {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        const data = await response.json();
        if (!cancelled) {
          setGoogleEnabled(Boolean(data?.providers?.google?.enabled));
        }
      } catch {
        if (!cancelled) {
          setGoogleEnabled(false);
        }
      }
    };

    loadSocialStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFocus = (e) => {
    setTimeout(() => {
      e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 350);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (isSubmittingRef.current) return;

    if (!login.trim() || !password) {
      setError(t('auth.fillAllFields'));
      return;
    }

    isSubmittingRef.current = true;
    setIsLoading(true);
    setError('');

    try {
      const response = await fetch('/login_api.php', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        cache: 'no-store',
        body: JSON.stringify({
          login: login.trim(),
          password,
          remember_me: rememberMe,
          source
        }),
      });

      const rawText = await response.text();
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch (jsonErr) {
        console.error('Login response JSON parse failed', {
          status: response.status,
          contentType: response.headers.get('content-type'),
          rawText: rawText.slice(0, 200),
        });
        if (response.ok) {
          try {
            await new Promise((r) => setTimeout(r, 150));
            const u = await checkAuth();
            if (u) {
              navigate(next, { replace: true });
              return;
            }
          } catch (_) {}
        }
        setError(t('auth.networkError'));
        setIsLoading(false);
        return;
      }

      if (response.ok && data && (data.ok || data.success)) {
        try { localStorage.setItem('wp_last_login_method', 'email'); } catch {}
        if (data.user) {
          setUser(data.user);
        }
        if (rememberMe) {
          if (data.biometric_token) {
            saveBiometricCredentials(login.trim(), data.biometric_token).catch(() => {});
          }
        }
        navigate(next, { replace: true });
        checkAuth().catch(() => {});
        return;
      }

      if (response.status === 401) {
        setError(data?.error || data?.message || t('auth.invalidLogin'));
      } else if (response.status >= 500) {
        setError(t('auth.networkError'));
      } else {
        setError(data?.error || data?.message || t('auth.invalidLogin'));
      }
      setIsLoading(false);
    } catch (err) {
      console.error('Login fetch error', err);
      setError(t('auth.networkError'));
      setIsLoading(false);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleBiometricLogin = async () => {
    if (isLoading) return;
    setError('');
    setIsLoading(true);

    try {
      const result = await performBiometricLogin(`Մուտք ${biometricLabel}-ով`);
      if (result?.authenticated) {
        const activeUser = result.user || await checkAuth();
        if (!activeUser) {
          throw new Error('Նիստն ավարտվել է։ Մուտքագրեք գաղտնաբառը մեկ անգամ՝ այն վերականգնելու համար։');
        }
        try { localStorage.setItem('wp_last_login_method', 'biometric'); } catch {}
        setUser(activeUser);
        navigate(next, { replace: true });
        return;
      }
    } catch (bioErr) {
      console.warn('Biometric login failed:', bioErr);
      const msg = bioErr?.message || '';
      if (!msg.includes('cancel') && !msg.includes('Cancel') && !msg.includes('userCancel')) {
        setError(msg || `${biometricLabel} մուտքը չհաջողվեց`);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const openBiometricConfirmation = () => {
    setError('');
    setBiometricConfirmOpen(true);
  };

  const googleAuthUrl = `/social_auth.php?provider=google&mode=login&next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}&remember=${rememberMe ? '1' : '0'}`;
  const handleGoogleClick = (event) => {
    event.preventDefault();
    if (!googleEnabled || isLoading) {
      setError(t('auth.googleDisabled'));
      return;
    }
    triggerHaptic('Light');
    try { localStorage.setItem('wp_last_login_method', 'google'); setLastLoginMethod('google'); } catch {}
    if (Capacitor.isNativePlatform()) {
      const nativeGoogleUrl = `${API_BASE_URL}/social_auth.php?provider=google&mode=login&next=${encodeURIComponent(next)}&source=native&remember=${rememberMe ? '1' : '0'}`;
      Browser.open({ url: nativeGoogleUrl }).catch(() => {
        window.open(nativeGoogleUrl, '_blank', 'noopener,noreferrer');
      });
      return;
    }
    window.location.href = googleAuthUrl;
  };



  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, [viewMode]);

  const lumaText = language === 'ru'
    ? {
        continueGoogle: 'Продолжить с Google',
        continueEmail: 'Продолжить с почтой',
        continueBiometric: `Продолжить с ${biometricLabel}`,
        lastUsed: 'Последний вход',
        createAccount: 'Создать аккаунт',
        browseSongs: 'Открыть песни',
        privacy: 'Политика конфиденциальности',
        terms: 'Условия использования',
        emailStepTitle: 'Вход по почте',
      }
    : language === 'en'
    ? {
        continueGoogle: 'Continue with Google',
        continueEmail: 'Continue with Email',
        continueBiometric: `Continue with ${biometricLabel}`,
        lastUsed: 'Last used',
        createAccount: 'Create account',
        browseSongs: 'Browse songs',
        privacy: 'Privacy Policy',
        terms: 'Terms of Use',
        emailStepTitle: 'Sign in with Email',
      }
    : {
        continueGoogle: 'Շարունակել Google-ով',
        continueEmail: 'Շարունակել էլ. փոստով',
        continueBiometric: `Շարունակել ${biometricLabel}-ով`,
        lastUsed: 'Վերջին մուտք',
        createAccount: 'Ստեղծել հաշիվ',
        browseSongs: 'Դիտել երգերը',
        privacy: 'Գաղտնիության քաղաքականություն',
        terms: 'Օգտագործման պայմաններ',
        emailStepTitle: 'Մուտք էլ. փոստով',
      };

  const effectiveLastMethod = lastLoginMethod || (googleEnabled ? 'google' : '');

  if (isPWA && !biometricConfirmOpen) {
    return (
      <div className={`luma-login-screen animate-fade-in ${viewMode === 'login' ? 'is-email-step' : 'is-entry-step'}`}>
        {/* Atmospheric Aurora Mesh Backdrop */}
        <div className="luma-aurora-backdrop" aria-hidden="true">
          <div className="luma-aurora-orb orb-1" />
          <div className="luma-aurora-orb orb-2" />
          <div className="luma-aurora-orb orb-3" />
          <div className="luma-aurora-fade" />
        </div>

        {/* Minimal Floating Top-Right Controls with Glisse Liquid Glass */}
        <div className="luma-floating-top">
          {viewMode === 'login' ? (
            <GlisseButton
              variant="glass"
              size="lg"
              className="luma-glisse-top-btn"
              onClick={() => {
                triggerHaptic('Light');
                setError('');
                setViewMode('welcome');
              }}
              aria-label={t('auth.back', 'Վերադառնալ')}
              icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              }
            />
          ) : (
            <span />
          )}
          <div className="luma-top-right-group">
            <GlisseButton
              variant="glass"
              size="lg"
              className="luma-glisse-top-btn"
              onClick={() => {
                triggerHaptic('Light');
                navigate('/settings');
              }}
              aria-label={t('settings.title')}
              icon={
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              }
            />
            <LanguageSwitcher />
          </div>
        </div>

        {/* Bottom Thumb-Zone Content */}
        <div className="luma-bottom-zone">
          {/* Minimal Brand Mark + Wordmark right above controls */}
          <div className="luma-brand-lockup">
            <img src="/user_uploaded_logo.png" alt="Worship Platform" className="luma-brand-mark" />
            <span className="luma-brand-wordmark">Worship Platform</span>
          </div>

          {error && <div className="luma-error-pill">{error}</div>}

          {viewMode === 'welcome' ? (
            <div className="luma-action-stack">
              {biometricAvailable && biometricReady && (
                <button
                  type="button"
                  className="luma-btn luma-btn-light"
                  onClick={() => {
                    triggerHaptic('Light');
                    openBiometricConfirmation();
                  }}
                  disabled={isLoading}
                >
                  {effectiveLastMethod === 'biometric' && (
                    <span className="luma-last-badge">{lumaText.lastUsed}</span>
                  )}
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                    <path d="M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0" />
                  </svg>
                  <span>{lumaText.continueBiometric}</span>
                </button>
              )}

              {googleEnabled && (
                <a
                  href={googleAuthUrl}
                  onClick={handleGoogleClick}
                  className="luma-btn luma-btn-light"
                >
                  {effectiveLastMethod === 'google' && (
                    <span className="luma-last-badge">{lumaText.lastUsed}</span>
                  )}
                  <svg viewBox="0 0 24 24" width="19" height="19" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  </svg>
                  <span>{lumaText.continueGoogle}</span>
                </a>
              )}

              <button
                type="button"
                className="luma-btn luma-btn-outline"
                onClick={() => {
                  triggerHaptic('Light');
                  setError('');
                  setViewMode('login');
                }}
              >
                {effectiveLastMethod === 'email' && (
                  <span className="luma-last-badge">{lumaText.lastUsed}</span>
                )}
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="4" width="20" height="16" rx="2.5" />
                  <polyline points="22,6 12,13 2,6" />
                </svg>
                <span>{lumaText.continueEmail}</span>
              </button>

              <div className="luma-quiet-links">
                <Link to={`/register?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>
                  {lumaText.createAccount}
                </Link>
                <span aria-hidden="true">·</span>
                <button type="button" onClick={() => navigate('/songs')}>
                  {lumaText.browseSongs}
                </button>
              </div>
            </div>
          ) : (
            <form className="luma-email-form" onSubmit={handleSubmit}>
              <div className="luma-input-wrap">
                <input
                  type="email"
                  id="login"
                  required
                  autoComplete="email"
                  placeholder={t('auth.loginOrEmail')}
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  onFocus={handleFocus}
                  disabled={isLoading}
                />
              </div>

              <div className="luma-input-wrap">
                <input
                  type={showPassword ? 'text' : 'password'}
                  id="password"
                  required
                  autoComplete="current-password"
                  placeholder={t('auth.password')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onFocus={handleFocus}
                  disabled={isLoading}
                />
                <button
                  type="button"
                  className="luma-eye-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Թաքցնել գաղտնաբառը' : 'Ցուցադրել գաղտնաբառը'}
                  tabIndex={-1}
                >
                  {showPassword ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                  )}
                </button>
              </div>

              <div className="luma-form-meta">
                <label className="luma-remember">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    disabled={isLoading}
                  />
                  <span>{t('auth.rememberMe')}</span>
                </label>
                <Link to={`/forgot-password?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>
                  {t('auth.forgotPassword')}
                </Link>
              </div>

              <button type="submit" className="luma-btn luma-btn-light" disabled={isLoading}>
                {isLoading ? t('auth.pleaseWait') : t('auth.loginBtn')}
              </button>

              <div className="luma-quiet-links">
                <Link to={`/register?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>
                  {lumaText.createAccount}
                </Link>
              </div>
            </form>
          )}

          {/* Minimal Legal Footer at bottom edge */}
          <footer className="luma-legal-footer">
            <Link to="/privacy">{lumaText.privacy}</Link>
            <span aria-hidden="true">·</span>
            <Link to="/terms">{lumaText.terms}</Link>
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className={`login-page-container animate-fade-in ${isPWA ? 'pwa-login-page' : 'web-login-page'} ${viewMode === 'welcome' ? 'is-welcome' : 'is-login-form'}`}>
      {isPWA && (
        <div className="prelogin-topbar">
          <Link to="/" className="prelogin-brand">
            <img src="/user_uploaded_logo.png" alt="" className="prelogin-brand-logo" />
            <span>Worship Platform</span>
          </Link>
          <div className="prelogin-actions">
            <button type="button" className="qs-btn" onClick={() => navigate('/settings')} aria-label={t('settings.title')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
              <span>{t('settings.title')}</span>
            </button>
            <LanguageSwitcher />
          </div>
        </div>
      )}

      {/* Hero Section */}
      <div className="login-hero-section">
        <div className="login-hero-content">
          <span className="login-hero-badge">Worship Platform</span>
          <h1 className="login-hero-title">{t('auth.loginTitle')}</h1>
          <p className="login-hero-lead">{t('auth.loginSubtitle')}</p>
        </div>
      </div>

      {/* Form Section */}
      <div className="login-form-section">
        <div className="login-form-container">
          {biometricConfirmOpen ? (
            <section className="biometric-confirmation" aria-labelledby="biometric-confirm-title">
              <button
                type="button"
                className="biometric-confirm-back"
                onClick={() => setBiometricConfirmOpen(false)}
                disabled={isLoading}
                aria-label="Վերադառնալ"
              >
                <span aria-hidden="true">‹</span>
              </button>

              <div className={`biometric-face-orb ${isLoading ? 'is-scanning' : ''}`} aria-hidden="true">
                <svg viewBox="0 0 64 64" fill="none">
                  <path d="M19 8H12a4 4 0 0 0-4 4v7M45 8h7a4 4 0 0 1 4 4v7M56 45v7a4 4 0 0 1-4 4h-7M19 56h-7a4 4 0 0 1-4-4v-7" />
                  <path d="M23 27h.01M41 27h.01M24 40c5 4 11 4 16 0" />
                </svg>
              </div>

              <div className="biometric-profile-avatar">
                {(biometricAccount || 'W').trim().charAt(0).toUpperCase()}
              </div>
              <span className="biometric-confirm-eyebrow">ԱՆՎՏԱՆԳ ՄՈՒՏՔ</span>
              <h1 id="biometric-confirm-title">Հաստատեք մուտքը</h1>
              <p className="biometric-confirm-copy">
                Օգտագործեք {biometricLabel}-ը՝ ձեր պրոֆիլ անվտանգ մուտք գործելու համար։
              </p>

              <div className="biometric-account-card">
                <span>Պրոֆիլ</span>
                <strong>{biometricAccount || 'Worship Platform'}</strong>
                <small>Միայն այս սարքում</small>
              </div>

              {error && <div className="login-error-msg biometric-confirm-error">{error}</div>}

              <button
                type="button"
                className="biometric-confirm-button"
                onClick={handleBiometricLogin}
                disabled={isLoading}
              >
                <span>{isLoading ? 'Հաստատվում է…' : `Հաստատել ${biometricLabel}-ով`}</span>
                {!isLoading && <span aria-hidden="true">→</span>}
              </button>
              <button
                type="button"
                className="biometric-password-button"
                onClick={() => { setBiometricConfirmOpen(false); setViewMode('login'); }}
                disabled={isLoading}
              >
                Մուտք գործել գաղտնաբառով
              </button>
            </section>
          ) : viewMode === 'welcome' ? (
            <div className="welcome-landing-wrap">
              <div className="welcome-intro">
                <img src="/user_uploaded_logo.png" alt="Worship Platform" className="welcome-app-logo" />
                <span className="welcome-badge-tag">{t('auth.guestEyebrow')}</span>
                <h1 className="welcome-heading">Worship Platform</h1>
                <p className="welcome-sub">{t('auth.guestDescription')}</p>

                {/* Feature Chips */}
                <div className="welcome-feature-pills" aria-label="Platform highlights">
                  <div className="welcome-pill">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>
                    <span>1000+ {t('hub.categories.songs', 'Երգեր')}</span>
                  </div>
                  <div className="welcome-pill">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7h16M7 4 4 7l3 3M20 17H4m13-3 3 3-3 3" /></svg>
                    <span>{t('hub.categories.transposer', 'Տրանսպոզ')}</span>
                  </div>
                  <div className="welcome-pill">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>
                    <span>{t('hub.categories.setlists', 'Երգացանկեր')}</span>
                  </div>
                  <div className="welcome-pill">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 1l22 22M16.72 11.06A10.94 10.94 0 0 1 19 12.55M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.58 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" /></svg>
                    <span>{t('nav.offline', 'Օֆֆլայն')}</span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="welcome-actions-stack">
                {biometricAvailable && biometricReady && (
                  <button type="button" className="btn-welcome-biometric" onClick={openBiometricConfirmation} disabled={isLoading}>
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                      <path d="M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0" />
                    </svg>
                    <span>Մուտք {biometricLabel}-ով</span>
                  </button>
                )}

                <button type="button" className="btn-welcome-primary" onClick={() => setViewMode('login')}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" strokeWidth="2.2" /></svg>
                  <span>{t('auth.guestLogin')}</span>
                </button>

                <Link
                  to={`/register?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}
                  className="btn-welcome-secondary"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="8.5" cy="7" r="4" />
                    <line x1="20" y1="8" x2="20" y2="14" />
                    <line x1="23" y1="11" x2="17" y2="11" />
                  </svg>
                  <span>{t('auth.registerTitle', 'Ստեղծել հաշիվ')}</span>
                </Link>

                {googleEnabled && (
                  <a
                    href={googleAuthUrl}
                    onClick={handleGoogleClick}
                    className="btn-welcome-google"
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg">
                      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                    </svg>
                    <span>{t('auth.googleLogin', 'Մուտք Google-ով')}</span>
                  </a>
                )}

                <button type="button" className="btn-welcome-ghost" onClick={() => navigate('/songs')}>
                  <svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M9 18V5l12-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
                  </svg>
                  <span>{t('auth.guestBrowseSongs')}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {isPWA && (
                <button type="button" className="login-back-link" onClick={() => setViewMode('welcome')}>
                  &larr; {t('auth.back', 'Վերադառնալ')}
                </button>
              )}

              <div className="login-form-header">
                <h2>{t('auth.welcomeBack')}</h2>
                <p>{t('auth.welcomeBackDesc')}</p>
              </div>

              {error && <div className="login-error-msg">{error}</div>}

              <form onSubmit={handleSubmit}>
                <div className="login-input-group">
                  <input
                    type="email"
                    id="login"
                    required
                    placeholder=" "
                    autoComplete="email"
                    value={login}
                    onChange={(e) => setLogin(e.target.value)}
                    onFocus={handleFocus}
                    disabled={isLoading}
                  />
                  <label htmlFor="login">{t('auth.loginOrEmail')}</label>
                </div>

                <div className="login-input-group">
                  <input
                    type={isPWA && showPassword ? 'text' : 'password'}
                    id="password"
                    required
                    placeholder=" "
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={handleFocus}
                    disabled={isLoading}
                  />
                  <label htmlFor="password">{t('auth.password')}</label>
                  {isPWA && (
                    <button
                      type="button"
                      className="auth-password-toggle"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Թաքցնել գաղտնաբառը' : 'Ցուցադրել գաղտնաբառը'}
                      tabIndex={-1}
                    >
                      {showPassword ? (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
                      ) : (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                      )}
                    </button>
                  )}
                </div>

                <div className="login-options-row">
                  <label className="login-chk">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      disabled={isLoading}
                    />
                    <span className="login-chk-box" aria-hidden="true"></span>
                    <span className="login-chk-text">{t('auth.rememberMe')}</span>
                  </label>
                  {isPWA ? (
                    <Link className="login-text-link" to={`/forgot-password?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>
                      {t('auth.forgotPassword')}
                    </Link>
                  ) : (
                    <a className="login-text-link" href={`/forgot_password.php?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>
                      {t('auth.forgotPassword')}
                    </a>
                  )}
                </div>

                <button type="submit" className="login-btn-primary" disabled={isLoading}>
                  {isLoading ? t('auth.pleaseWait') : t('auth.loginBtn')}
                </button>

                {biometricAvailable && biometricReady && (
                  <button
                    type="button"
                    className="login-btn-biometric"
                    onClick={openBiometricConfirmation}
                    disabled={isLoading}
                  >
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                      <path d="M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0" />
                    </svg>
                    <span>Մուտք {biometricLabel}-ով</span>
                  </button>
                )}
              </form>

              <div className="login-social-sep">{t('auth.orContinue')}</div>
              <div className="login-social-btns">
                <a
                  className={`login-social-btn ${!googleEnabled ? 'is-disabled' : ''}`}
                  href={googleEnabled ? googleAuthUrl : '#'}
                  onClick={handleGoogleClick}
                  aria-disabled={!googleEnabled}
                >
                  <span className="login-social-icon">
                    <svg viewBox="0 0 24 24" width="20" height="20" xmlns="http://www.w3.org/2000/svg">
                      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                      <path d="M1 1h22v22H1z" fill="none"/>
                    </svg>
                  </span>
                  <span>
                    {t('auth.googleLogin')}
                    <small className="login-social-note">
                      {googleEnabled ? t('auth.googleReady') : t('auth.googleDisabledShort')}
                    </small>
                  </span>
                </a>
              </div>

              <div className="login-footer-link">
                {t('auth.noAccount')} <Link to={`/register?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>{t('auth.createNow')}</Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default Login;
