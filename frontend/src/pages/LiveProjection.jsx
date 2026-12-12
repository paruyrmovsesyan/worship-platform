import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { liveStageSync } from '../utils/liveStageSync';
import { getCachedSongById, saveCachedSongDetail } from '../utils/songCache';
import {
  getFullscreenElement,
  enterFullscreen,
  exitFullscreen,
} from '../utils/fullscreen';
import { getLocalizedTitle } from '../utils/titleParser';
import { useLanguage } from '../context/LanguageContext';
import { useFeatureFlags } from '../utils/featureFlags';
import { BetaBadge, FeatureDisabledScreen, FeatureComingSoonScreen } from '../components/BetaBadge';
import './LiveProjection.css';

const BEAMER_THEMES = [
  { id: 'space', label: '🌌 Deep Space' },
  { id: 'purple', label: '✨ Royal Worship' },
  { id: 'ocean', label: '🌊 Ocean Glow' },
  { id: 'black', label: '⬛ Pure Black' },
];

function isPureChordLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('[')) return false;
  return /^([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?\s*)+$/.test(trimmed);
}

export default function LiveProjection() {
  const { songId, sessionId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { language } = useLanguage();
  const { isOff, isBeta, isSoon } = useFeatureFlags();

  // Mode: 'beamer' (projector), 'lowerthirds' (OBS stream), 'confidence' (stage monitor)
  const [mode, setMode] = useState(searchParams.get('mode') || 'beamer');
  const [theme, setTheme] = useState('space');
  const [fontScale, setFontScale] = useState(1);
  const [song, setSong] = useState(null);
  const [selectedSongId, setSelectedSongId] = useState(songId);
  const [presentedSlide, setPresentedSlide] = useState(null);
  const [loading, setLoading] = useState(Boolean(songId));
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [isBlank, setIsBlank] = useState(false);
  const [showTitleOverlay, setShowTitleOverlay] = useState(true);
  const [stageMessage, setStageMessage] = useState('');
  const [currentTime, setCurrentTime] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  );

  // Clock tick for Confidence Monitor
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const targetId = selectedSongId || songId;
    if (!targetId) return undefined;
    const controller = new AbortController();
    const cachedSong = getCachedSongById(targetId, { lang: language });
    Promise.resolve(cachedSong).then((cached) => {
      if (cached && !controller.signal.aborted) setSong(cached);
    });
    fetch(`/api.php?id=${encodeURIComponent(targetId)}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!controller.signal.aborted && String(data?.id) === String(targetId)) {
          saveCachedSongDetail(data, language);
          setSong(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selectedSongId, songId, language]);

  const applyPresentedSlide = useCallback((payload) => {
    if (typeof payload?.text !== 'string') return;
    setPresentedSlide(payload);
    setIsBlank(Boolean(payload.blackout));
    if (BEAMER_THEMES.some((theme) => theme.id === payload.theme)) setTheme(payload.theme);
  }, []);

  // If live stage session provided (or active in local mesh), sync with live session
  useEffect(() => {
    const activeSess = sessionId || liveStageSync.sessionId;
    if (!activeSess) return;

    if (sessionId && liveStageSync.sessionId !== sessionId) {
      liveStageSync.joinSession(sessionId);
    }

    const unsub = liveStageSync.subscribe((state) => {
      if (!state) return;
      if (typeof state.stage_message === 'string') {
        setStageMessage(state.stage_message);
      }
      if (state.song_id) setSelectedSongId(state.song_id);
      if (state.projection) applyPresentedSlide(state.projection);
      if (typeof state.section_index === 'number') {
        setCurrentSlideIndex(state.section_index);
      }
    });

    return () => {
      unsub();
    };
  }, [sessionId, applyPresentedSlide]);

  // Listen to BroadcastChannel & localStorage from Pro Studio Presenter Console
  useEffect(() => {
    const applyRemoteProjectionState = (payload) => {
      if (!payload || typeof payload !== 'object') return;
      applyPresentedSlide(payload);
      if (payload.songId) setSelectedSongId(payload.songId);
      if (typeof payload.slideIndex === 'number') {
        setCurrentSlideIndex(payload.slideIndex);
      }
      if (typeof payload.isBlank === 'boolean') {
        setIsBlank(payload.isBlank);
      }
      if (typeof payload.showTitleOverlay === 'boolean') {
        setShowTitleOverlay(payload.showTitleOverlay);
      }
      if (typeof payload.theme === 'string' && payload.theme) {
        setTheme(payload.theme);
      }
      if (typeof payload.mode === 'string' && payload.mode) {
        setMode(payload.mode);
      }
      if (typeof payload.stageMessage === 'string') {
        setStageMessage(payload.stageMessage);
      }
    };

    if (sessionId) return undefined;
    if (!songId) {
      try {
        applyRemoteProjectionState(JSON.parse(localStorage.getItem('wp_projection_live_state')));
      } catch {
        // A presenter may not have sent a slide yet.
      }
    }
    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('worship_projection_sync');
        bc.onmessage = (ev) => applyRemoteProjectionState(ev.data);
      } catch {
        // The storage event can still deliver local projection updates.
      }
    }

    const onStorage = (ev) => {
      if (ev.key === 'wp_projection_live_state' && ev.newValue) {
        try {
          applyRemoteProjectionState(JSON.parse(ev.newValue));
        } catch {
          // Ignore unreadable projection state.
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      if (bc) {
        bc.close();
      }
      window.removeEventListener('storage', onStorage);
    };
  }, [sessionId, songId, applyPresentedSlide]);

  // Parse lyrics into structured slides: [{ section: 'Տուն 1', text: '...' }]
  const slides = useMemo(() => {
    const rawText = song?.lyrics || song?.chords || '';
    if (!rawText.trim()) {
      return [{ section: 'Պատրաստ', text: loading ? 'Երգը բեռնվում է...' : 'Երգի բառերը հասանելի չեն' }];
    }

    const chunks = rawText.split(/\n\s*\n+/);
    const parsedSlides = [];

    chunks.forEach((chunk, idx) => {
      const lines = chunk.split('\n');
      let sectionLabel = '';
      const lyricLines = [];

      lines.forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (trimmed.startsWith('!')) return; // Musician-only stage cue hidden from hall screen
        if (isPureChordLine(trimmed)) return;

        // Check if bracket header like [Տուն 1] or [Կրկներգ]
        const headerMatch = trimmed.match(/^\[([^\]]+)\]$/);
        if (headerMatch && !/^[A-G][#b]?/.test(headerMatch[1])) {
          sectionLabel = headerMatch[1].trim();
          return;
        }

        // Strip inline [Am] chords
        const cleanLine = trimmed.replace(/\[[A-G][#b]?[^\]]*\]/g, '').trim();
        if (cleanLine) {
          lyricLines.push(cleanLine);
        }
      });

      if (lyricLines.length > 0) {
        // Split very long stanzas (> 6 lines) into 4-line slides for readability on projectors
        if (lyricLines.length > 6) {
          for (let i = 0; i < lyricLines.length; i += 4) {
            const subLines = lyricLines.slice(i, i + 4);
            parsedSlides.push({
              section: sectionLabel
                ? `${sectionLabel}${i > 0 ? ` (${Math.floor(i / 4) + 1})` : ''}`
                : `Սլայդ ${parsedSlides.length + 1}`,
              text: subLines.join('\n'),
            });
          }
        } else {
          parsedSlides.push({
            section: sectionLabel || `Սլայդ ${idx + 1}`,
            text: lyricLines.join('\n'),
          });
        }
      }
    });

    return parsedSlides.length > 0
      ? parsedSlides
      : [{ section: 'Երգ', text: rawText.trim() }];
  }, [song, loading]);

  const safeIndex = Math.min(Math.max(0, currentSlideIndex), Math.max(0, slides.length - 1));
  const currentSlide = presentedSlide || slides[safeIndex] || { section: '', text: '' };
  const nextSlide = slides[safeIndex + 1] || null;
  const displayTitle = presentedSlide?.title || (song?.title ? getLocalizedTitle(song.title, language) : (song?.title_hy || 'Worship'));

  const goToSlide = useCallback(
    (index) => {
      const clamped = Math.max(0, Math.min(slides.length - 1, index));
      setCurrentSlideIndex(clamped);
      if (liveStageSync.isLeader) {
        liveStageSync.broadcastState({
          section_index: clamped,
          section_name: slides[clamped]?.section || '',
        });
      }
    },
    [slides]
  );

  const next = useCallback(() => {
    goToSlide(safeIndex + 1);
  }, [goToSlide, safeIndex]);

  const prev = useCallback(() => {
    goToSlide(safeIndex - 1);
  }, [goToSlide, safeIndex]);

  const toggleFullscreen = useCallback(() => {
    if (!getFullscreenElement()) {
      enterFullscreen();
    } else {
      exitFullscreen();
    }
  }, []);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      if (['ArrowRight', 'ArrowDown', ' ', 'PageDown'].includes(e.key)) {
        e.preventDefault();
        next();
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) {
        e.preventDefault();
        prev();
      } else if (e.key === 'b' || e.key === 'B') {
        setIsBlank((b) => !b);
      } else if (e.key === 'l' || e.key === 'L') {
        setShowTitleOverlay((v) => !v);
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = parseInt(e.key, 10) - 1;
        if (idx < slides.length) goToSlide(idx);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [next, prev, toggleFullscreen, slides.length, goToSlide]);

  if (isOff('lyrics_projection')) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#0b0f19', color: '#fff', padding: 20 }}>
        <FeatureDisabledScreen
          title="Պրոյեկցիայի ռեժիմն անջատված է"
          description="Այս ֆունկցիան ժամանակավորապես անջատված է կառավարման վահանակի Լաբարատորիայում (Feature Labs):"
          backUrl="/studio"
          backLabel="Վերադառնալ Studio Hub"
        />
      </div>
    );
  }

  if (isSoon('lyrics_projection')) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#0b0f19', color: '#fff', padding: 20 }}>
        <FeatureComingSoonScreen
          title="Պրոյեկցիայի ռեժիմը շուտով հասանելի կլինի"
          description="Այս ֆունկցիան շուտով պատրաստ կլինի դահլիճի մեծ էկրանների և OBS ուղիղ եթերների համար։"
          backUrl="/studio"
          backLabel="Վերադառնալ Studio Hub"
        />
      </div>
    );
  }

  return (
    <div className={`projection-root mode-${mode} theme-${theme}`}>
      {/* Top Presenter Control Toolbar */}
      <div className="projection-toolbar" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="projection-tool-btn projection-tool-btn--back"
          onClick={() => (songId ? navigate(`/song/${songId}`) : navigate(-1))}
          title="Վերադառնալ երգի էջ"
        >
          ← Ելք
        </button>

        {isBeta('lyrics_projection') && (
          <BetaBadge style={{ marginLeft: 6, marginRight: 6 }} />
        )}

        <div className="projection-tool-group">
          <button
            type="button"
            className={`projection-tool-btn ${mode === 'beamer' ? 'active' : ''}`}
            onClick={() => setMode('beamer')}
          >
            📽️ Պրոյեկտոր
          </button>
          <button
            type="button"
            className={`projection-tool-btn ${mode === 'lowerthirds' ? 'active' : ''}`}
            onClick={() => setMode('lowerthirds')}
          >
            📺 OBS Lower-Thirds
          </button>
          <button
            type="button"
            className={`projection-tool-btn ${mode === 'confidence' ? 'active' : ''}`}
            onClick={() => setMode('confidence')}
          >
            ⏱️ Բեմի Մոնիտոր
          </button>
        </div>

        {mode === 'beamer' && (
          <div className="projection-tool-group">
            {BEAMER_THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`projection-tool-btn ${theme === t.id ? 'active' : ''}`}
                onClick={() => setTheme(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <div className="projection-tool-group">
          <button
            type="button"
            className="projection-tool-btn"
            onClick={() => setFontScale((s) => Math.max(0.7, +(s - 0.1).toFixed(1)))}
            title="Փոքրացնել տառաչափը"
          >
            A−
          </button>
          <button
            type="button"
            className="projection-tool-btn"
            onClick={() => setFontScale((s) => Math.min(1.5, +(s + 0.1).toFixed(1)))}
            title="Մեծացնել տառաչափը"
          >
            A+
          </button>
          <button
            type="button"
            className={`projection-tool-btn ${isBlank ? 'active-danger' : ''}`}
            onClick={() => setIsBlank(!isBlank)}
            title="Սև էկրան աղոթքի պահին (B)"
          >
            {isBlank ? '☀️ Ցուցադրել' : '⬛ Սև էկրան (B)'}
          </button>
          <button
            type="button"
            className="projection-tool-btn"
            onClick={toggleFullscreen}
            title="Ամբողջ էկրանով (F)"
          >
            ⛶ Fullscreen
          </button>
        </div>
      </div>

      {/* Main Slide Canvas (Click left/right zones to navigate) */}
      <div
        className="projection-stage-canvas"
        style={{ '--proj-font-scale': fontScale }}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const clickX = e.clientX - rect.left;
          if (clickX < rect.width * 0.3) {
            prev();
          } else {
            next();
          }
        }}
      >
        {!isBlank ? (
          <>
            {mode === 'beamer' && (
              <div className="projection-beamer-wrap">
                {showTitleOverlay && (
                  <div className="projection-beamer-meta">
                    <span className="projection-song-badge">{displayTitle}</span>
                    {currentSlide.section && (
                      <span className="projection-section-badge">{currentSlide.section}</span>
                    )}
                  </div>
                )}
                <div key={safeIndex} className="projection-beamer-content">
                  {currentSlide.text}
                </div>
              </div>
            )}

            {mode === 'lowerthirds' && (
              <div className="projection-lowerthirds-bar">
                <div className="projection-lowerthirds-header">
                  <span>{displayTitle}</span>
                  {currentSlide.section && <span>• {currentSlide.section}</span>}
                </div>
                <div key={safeIndex} className="projection-lowerthirds-text">
                  {currentSlide.text}
                </div>
              </div>
            )}

            {mode === 'confidence' && (
              <div className="confidence-monitor-layout">
                <div className="confidence-header">
                  <div>
                    <span className="confidence-song-title">{displayTitle}</span>
                    {currentSlide.section && (
                      <span className="confidence-section-pill">{currentSlide.section}</span>
                    )}
                  </div>
                  <span className="confidence-clock">{currentTime}</span>
                </div>

                {stageMessage && (
                  <div className="confidence-stage-alert">
                    📢 ԱՌԱՋՆՈՐԴԻ ԱԶԴԱՆՇԱՆ՝ {stageMessage}
                  </div>
                )}

                <div key={safeIndex} className="confidence-main-lyrics">
                  {currentSlide.text}
                </div>

                <div className="confidence-next-preview">
                  <strong>ՀԱՋՈՐԴԸ ({nextSlide ? nextSlide.section : 'Ավարտ'})՝</strong>{' '}
                  {nextSlide ? nextSlide.text : '— Երգի ավարտ —'}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="projection-blackout-notice">
            <span>⬛ Էկրանը մարված է (Սեղմեք B՝ միացնելու համար)</span>
          </div>
        )}
      </div>

      {/* Bottom Stanza Quick-Jump & Slide Navigation Dock */}
      <div className="projection-bottom-dock" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="projection-nav-btn"
          onClick={prev}
          disabled={safeIndex <= 0}
        >
          ◀ Նախորդ
        </button>

        <div className="projection-stanza-pills">
          {slides.map((sl, idx) => (
            <button
              key={idx}
              type="button"
              className={`projection-stanza-pill ${idx === safeIndex ? 'active' : ''}`}
              onClick={() => goToSlide(idx)}
            >
              <span className="stanza-pill-num">{idx + 1}</span>
              <span>{sl.section}</span>
            </button>
          ))}
        </div>

        <span className="projection-slide-counter">
          {safeIndex + 1} / {slides.length}
        </span>

        <button
          type="button"
          className="projection-nav-btn"
          onClick={next}
          disabled={safeIndex >= slides.length - 1}
        >
          Հաջորդ ▶
        </button>
      </div>
    </div>
  );
}
