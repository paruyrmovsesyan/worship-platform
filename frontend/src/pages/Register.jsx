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
import './Login.css';
import './Register.css';

const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());
const hasWhitespace = (value) => /\s/u.test(String(value));

const Register = () => {
  const navigate = useNavigate();
  const isPWA = useIsAppMode();
  const { user, setUser, checkAuth } = useAuth();
  const isSubmittingRef = useRef(false);
  const [searchParams] = useSearchParams();
  const source = searchParams.get('source') || (isPWA ? 'pwa' : 'web');
  const rawNext = searchParams.get('next') || '/';
  const next = (rawNext.startsWith('/login') || rawNext.startsWith('/register') || rawNext.startsWith('/logout')) ? '/' : rawNext;

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const { t, language, setLanguage } = useLanguage();
  const [isLoading, setIsLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    if (user) {
      navigate(next, { replace: true });
    }
  }, [user, navigate, next]);

  useEffect(() => {
    const socialError = searchParams.get('social_error');
    if (socialError) {
      setError(decodeURIComponent(socialError));
    }
  }, [searchParams]);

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
      } catch (err) {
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

    if (!name.trim() || !username.trim() || !email.trim() || !password) {
      setError(t('auth.fillAllFields'));
      return;
    }

    if (!isValidEmail(email)) {
      setError(t('auth.invalidEmail'));
      return;
    }

    if (hasWhitespace(username)) {
      setError(t('auth.invalidUsernameSpaces'));
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    isSubmittingRef.current = true;
    setIsLoading(true);
    setError('');

    try {
      const response = await fetch('/register_api.php', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        cache: 'no-store',
        body: JSON.stringify({
          name: name.trim(),
          username: username.trim(),
          email: email.trim(),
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
        console.error('Register response JSON parse failed', {
          status: response.status,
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

      if (response.ok && data && data.ok) {
        if (data.user) {
          setUser(data.user);
        }
        navigate(next, { replace: true });
        checkAuth().catch(() => {});
        return;
      }

      setError(data?.error || t('auth.invalidLogin'));
      setIsLoading(false);
    } catch (err) {
      console.error('Register fetch error', err);
      setError(t('auth.networkError'));
      setIsLoading(false);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const googleAuthUrl = `/social_auth.php?provider=google&mode=register&next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}&remember=${rememberMe ? '1' : '0'}`;
  const handleGoogleClick = (event) => {
    event.preventDefault();
    if (!googleEnabled || isLoading) {
      setError(t('auth.googleDisabled'));
      return;
    }
    if (Capacitor.isNativePlatform()) {
      const nativeGoogleUrl = `${API_BASE_URL}/social_auth.php?provider=google&mode=register&next=${encodeURIComponent(next)}&source=native&remember=${rememberMe ? '1' : '0'}`;
      Browser.open({ url: nativeGoogleUrl }).catch(() => {
        window.open(nativeGoogleUrl, '_blank', 'noopener,noreferrer');
      });
      return;
    }
    window.location.href = googleAuthUrl;
  };

  const regLumaText = language === 'ru'
    ? {
        continueGoogle: 'Продолжить с Google',
        orEmail: 'или по почте',
        haveAccount: 'Уже есть аккаунт?',
        signIn: 'Войти',
        privacy: 'Политика конфиденциальности',
        terms: 'Условия использования',
      }
    : language === 'en'
    ? {
        continueGoogle: 'Continue with Google',
        orEmail: 'or with email',
        haveAccount: 'Already have an account?',
        signIn: 'Sign in',
        privacy: 'Privacy Policy',
        terms: 'Terms of Use',
      }
    : {
        continueGoogle: 'Շարունակել Google-ով',
        orEmail: 'կամ էլ. փոստով',
        haveAccount: 'Արդեն ունե՞ք հաշիվ',
        signIn: 'Մուտք',
        privacy: 'Գաղտնիության քաղաքականություն',
        terms: 'Օգտագործման պայմաններ',
      };

  if (isPWA) {
    return (
      <div className="luma-login-screen luma-register-screen animate-fade-in">
        <div className="luma-aurora-backdrop" aria-hidden="true">
          <div className="luma-aurora-orb orb-1" />
          <div className="luma-aurora-orb orb-2" />
          <div className="luma-aurora-orb orb-3" />
          <div className="luma-aurora-fade" />
        </div>

        <div className="luma-floating-top">
          <GlisseButton
            variant="glass"
            size="lg"
            className="luma-glisse-top-btn"
            data-native-route-back="true"
            onClick={() => {
              triggerHaptic('Light');
              navigate(-1);
            }}
            aria-label={t('auth.back', 'Վերադառնալ')}
            icon={
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            }
          />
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

        <div className="luma-bottom-zone luma-register-zone">
          <div className="luma-brand-lockup">
            <img src="/user_uploaded_logo.png" alt="Worship Platform" className="luma-brand-mark" />
            <span className="luma-brand-wordmark">{t('auth.registerTitle', 'Ստեղծել հաշիվ')}</span>
          </div>

          {error && <div className="luma-error-pill">{error}</div>}

          <form className="luma-email-form" onSubmit={handleSubmit}>
            {googleEnabled && (
              <>
                <a
                  href={googleAuthUrl}
                  onClick={handleGoogleClick}
                  className="luma-btn luma-btn-light"
                >
                  <svg viewBox="0 0 24 24" width="19" height="19" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  </svg>
                  <span>{regLumaText.continueGoogle}</span>
                </a>
                <div className="luma-divider"><span>{regLumaText.orEmail}</span></div>
              </>
            )}

            <div className="luma-input-row-2">
              <div className="luma-input-wrap">
                <input
                  type="text"
                  id="reg-name"
                  required
                  maxLength="120"
                  autoComplete="name"
                  placeholder={t('auth.fullName', 'Անուն')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onFocus={handleFocus}
                  disabled={isLoading}
                />
              </div>
              <div className="luma-input-wrap">
                <input
                  type="text"
                  id="reg-username"
                  required
                  maxLength="60"
                  autoComplete="username"
                  placeholder={t('auth.username', 'Օգտանուն')}
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                  onFocus={handleFocus}
                  disabled={isLoading}
                />
              </div>
            </div>

            <div className="luma-input-wrap">
              <input
                type="email"
                id="reg-email"
                required
                autoComplete="email"
                placeholder={t('auth.email', 'Էլ. փոստ')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onFocus={handleFocus}
                disabled={isLoading}
              />
            </div>

            <div className="luma-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                id="reg-password"
                required
                minLength="8"
                autoComplete="new-password"
                placeholder={t('auth.password', 'Գաղտնաբառ (8+ նիշ)')}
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

            <button type="submit" className="luma-btn luma-btn-outline is-submit" disabled={isLoading}>
              {isLoading ? t('auth.pleaseWait') : t('auth.registerBtn', 'Ստեղծել հաշիվ')}
            </button>

            <div className="luma-quiet-links">
              <span>{regLumaText.haveAccount}</span>
              <Link to={`/login?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>
                {regLumaText.signIn}
              </Link>
            </div>
          </form>

          <footer className="luma-legal-footer">
            <Link to="/privacy">{regLumaText.privacy}</Link>
            <span aria-hidden="true">·</span>
            <Link to="/terms">{regLumaText.terms}</Link>
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className={`register-page-container animate-fade-in ${isPWA ? 'pwa-register-page' : 'web-register-page'}`}>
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
      <div className="register-hero-section">
        <div className="register-hero-content">
          <span className="register-hero-badge">Worship Platform</span>
          <h1 className="register-hero-title">{t('auth.registerTitle')}</h1>
          <p className="register-hero-lead">{t('auth.registerSubtitle')}</p>
        </div>
      </div>

      {/* Form Section */}
      <div className="register-form-section">
        <div className="register-form-container">
          <button className="register-back-link" type="button" data-native-route-back="true" onClick={() => navigate(-1)}>
            &larr; {t('auth.back', 'Վերադառնալ')}
          </button>

          <div className="register-form-header">
            <h2>{t('auth.registerTitle', 'Ստեղծել հաշիվ')}</h2>
            <p>{t('auth.joinDesc')}</p>
          </div>

          {error && <div className="register-error-msg">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="register-input-group">
              <input 
                type="text" 
                id="name" 
                placeholder=" "
                maxLength="120"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onFocus={handleFocus}
                disabled={isLoading}
              />
              <label htmlFor="name">{t('auth.fullName')}</label>
            </div>

            <div className="register-input-group">
              <input 
                type="text" 
                id="username" 
                required 
                placeholder=" "
                autoComplete="username"
                pattern="[^\s]+"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                onFocus={handleFocus}
                disabled={isLoading}
              />
              <label htmlFor="username">{t('auth.username')}</label>
            </div>

            <div className="register-input-group">
              <input 
                type="email" 
                id="email" 
                required 
                placeholder=" "
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onFocus={handleFocus}
                disabled={isLoading}
              />
              <label htmlFor="email">{t('auth.email')}</label>
            </div>

            <div className="register-input-group">
              <input 
                type={isPWA && showPassword ? 'text' : 'password'}
                id="password" 
                required 
                placeholder=" "
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={handleFocus}
                disabled={isLoading}
              />
              <label htmlFor="password">{t('auth.password')} (&gt;= 8)</label>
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

            <div className="register-options-row">
              <label className="register-chk">
                <input 
                  type="checkbox" 
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  disabled={isLoading}
                />
                <span className="register-chk-box" aria-hidden="true"></span>
                <span className="register-chk-text">{t('auth.rememberMe')}</span>
              </label>
            </div>

            <button type="submit" className="register-btn-primary" disabled={isLoading}>
              {isLoading ? t('auth.pleaseWait') : t('auth.registerBtn')}
            </button>
          </form>

          <div className="register-social-sep">{t('auth.orContinue')}</div>
          <div className="register-social-btns">
            <a
              className={`register-social-btn ${!googleEnabled ? 'is-disabled' : ''}`}
              href={googleEnabled ? googleAuthUrl : '#'}
              onClick={handleGoogleClick}
              aria-disabled={!googleEnabled}
            >
              <span className="register-social-icon">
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
                <small className="register-social-note">
                  {googleEnabled ? t('auth.googleReady') : t('auth.googleDisabledShort')}
                </small>
              </span>
            </a>
          </div>

          <div className="register-footer-link">
            {t('auth.hasAccount')} <Link to={`/login?next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`}>{t('auth.loginNow')}</Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Register;
