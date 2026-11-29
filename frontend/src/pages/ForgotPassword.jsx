import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useIsAppMode } from '../hooks/useIsPWA';
import { useLanguage } from '../context/LanguageContext';
import LanguageSwitcher from '../components/LanguageSwitcher';
import './ForgotPassword.css';

const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());

const COPY = {
  am: {
    back: 'Վերադառնալ',
    eyebrow: 'ԱՆՎՏԱՆԳ ՎԵՐԱԿԱՆԳՆՈՒՄ',
    title: 'Մոռացե՞լ եք գաղտնաբառը',
    subtitle: 'Մուտքագրեք ձեր էլ․ փոստի հասցեն, և մենք կուղարկենք գաղտնաբառը վերականգնելու հղում։',
    emailLabel: 'Էլ․ փոստ',
    submit: 'Ուղարկել հղումը',
    sending: 'Ուղարկվում է…',
    invalidEmail: 'Խնդրում ենք մուտքագրել վավեր էլ․ փոստի հասցե։',
    networkError: 'Կապի խնդիր առաջացավ։ Խնդրում ենք փորձել կրկին։',
    sentEyebrow: 'ՀՂՈՒՄՆ ՈՒՂԱՐԿՎԵՑ',
    sentTitle: 'Ստուգեք ձեր էլ․ փոստը',
    sentDesc: 'Եթե այդ հասցեով գրանցված հաշիվ կա, վերականգնման հղումն արդեն ուղարկվել է։ Ստուգեք նաև «Spam» բաժինը։',
    backToLogin: 'Վերադառնալ մուտքի էջ',
    tryAnother: 'Փորձել այլ էլ․ փոստով',
    remembered: 'Հիշեցի՞ք գաղտնաբառը։',
    loginNow: 'Մուտք գործել',
  },
  ru: {
    back: 'Назад',
    eyebrow: 'ВОССТАНОВЛЕНИЕ ДОСТУПА',
    title: 'Забыли пароль?',
    subtitle: 'Введите адрес электронной почты, и мы отправим ссылку для сброса пароля.',
    emailLabel: 'Эл. почта',
    submit: 'Отправить ссылку',
    sending: 'Отправка…',
    invalidEmail: 'Пожалуйста, введите корректный адрес эл. почты.',
    networkError: 'Ошибка соединения. Попробуйте ещё раз.',
    sentEyebrow: 'ССЫЛКА ОТПРАВЛЕНА',
    sentTitle: 'Проверьте вашу почту',
    sentDesc: 'Если аккаунт с этим адресом существует, мы уже отправили ссылку для восстановления. Проверьте также папку «Спам».',
    backToLogin: 'Вернуться ко входу',
    tryAnother: 'Попробовать другой email',
    remembered: 'Вспомнили пароль?',
    loginNow: 'Войти',
  },
  en: {
    back: 'Back',
    eyebrow: 'ACCOUNT RECOVERY',
    title: 'Forgot password?',
    subtitle: 'Enter your email address and we will send you a link to reset your password.',
    emailLabel: 'Email address',
    submit: 'Send reset link',
    sending: 'Sending…',
    invalidEmail: 'Please enter a valid email address.',
    networkError: 'Connection error. Please try again.',
    sentEyebrow: 'LINK SENT',
    sentTitle: 'Check your inbox',
    sentDesc: 'If an account exists for that email, a password reset link has been sent. Check your Spam folder as well.',
    backToLogin: 'Back to Sign In',
    tryAnother: 'Try another email',
    remembered: 'Remembered your password?',
    loginNow: 'Sign in',
  },
};

export default function ForgotPassword() {
  const navigate = useNavigate();
  const isPWA = useIsAppMode();
  const { t, language } = useLanguage();
  const [searchParams] = useSearchParams();
  const isSubmittingRef = useRef(false);

  const source = searchParams.get('source') || (isPWA ? 'pwa' : 'web');
  const rawNext = searchParams.get('next') || '/';
  const next = (rawNext.startsWith('/login') || rawNext.startsWith('/register') || rawNext.startsWith('/logout')) ? '/' : rawNext;

  const [email, setEmail] = useState(searchParams.get('email') || '');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const copy = COPY[language] || COPY.am;

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, [sent]);

  useEffect(() => {
    const applyViewportHeight = () => {
      const vvh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      document.body.style.setProperty('--vv-height', `${vvh}px`);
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;

    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setError(copy.invalidEmail);
      return;
    }

    isSubmittingRef.current = true;
    setIsLoading(true);
    setError('');

    try {
      const res = await fetch('/forgot_password_request.php', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'fetch',
        },
        cache: 'no-store',
        body: JSON.stringify({
          email: trimmed,
          next,
          source,
        }),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && (!data || data.ok !== false)) {
        setSent(true);
      } else {
        setError(data?.error || copy.networkError);
      }
    } catch {
      setError(copy.networkError);
    } finally {
      setIsLoading(false);
      isSubmittingRef.current = false;
    }
  };

  const loginLink = `/login?mode=login&next=${encodeURIComponent(next)}&source=${encodeURIComponent(source)}`;

  return (
    <div className={`forgot-page-container animate-fade-in ${isPWA ? 'pwa-forgot-page' : 'web-forgot-page'}`}>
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

      <div className="forgot-form-section">
        <div className="forgot-form-container">
          <button
            type="button"
            className="forgot-back-link"
            data-native-route-back="true"
            onClick={() => navigate(loginLink)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
            <span>{copy.back}</span>
          </button>

          <div className="forgot-card">
            {sent ? (
              <div className="forgot-sent-state">
                <div className="forgot-icon-orb is-success" aria-hidden="true">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                    <polyline points="22 4 12 14.01 9 11.01" />
                  </svg>
                </div>
                <span className="forgot-eyebrow">{copy.sentEyebrow}</span>
                <h1 className="forgot-title">{copy.sentTitle}</h1>
                <p className="forgot-subtitle">{copy.sentDesc}</p>
                {email.trim() && (
                  <div className="forgot-email-pill">{email.trim()}</div>
                )}

                <div className="forgot-actions-stack">
                  <button
                    type="button"
                    className="forgot-btn-primary"
                    onClick={() => navigate(loginLink)}
                  >
                    {copy.backToLogin}
                  </button>
                  <button
                    type="button"
                    className="forgot-btn-secondary"
                    onClick={() => {
                      setSent(false);
                      setError('');
                    }}
                  >
                    {copy.tryAnother}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="forgot-icon-orb" aria-hidden="true">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                  </svg>
                </div>

                <span className="forgot-eyebrow">{copy.eyebrow}</span>
                <h1 className="forgot-title">{copy.title}</h1>
                <p className="forgot-subtitle">{copy.subtitle}</p>

                {error && <div className="forgot-error-msg">{error}</div>}

                <form onSubmit={handleSubmit}>
                  <div className="forgot-input-group">
                    <input
                      type="email"
                      id="forgot-email"
                      required
                      placeholder=" "
                      autoComplete="email"
                      inputMode="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={isLoading}
                    />
                    <label htmlFor="forgot-email">{copy.emailLabel}</label>
                  </div>

                  <button type="submit" className="forgot-btn-primary" disabled={isLoading}>
                    {isLoading ? copy.sending : copy.submit}
                  </button>
                </form>

                <div className="forgot-footer-link">
                  {copy.remembered}{' '}
                  <Link to={loginLink}>{copy.loginNow}</Link>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
