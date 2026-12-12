import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { SegmentedControl } from 'glisse';
import { useLanguage } from '../context/LanguageContext';
import { getLocalizedTitle } from '../utils/titleParser';
import { useFeatureFlags } from '../utils/featureFlags';
import { useIsPWA } from '../hooks/useIsPWA';
import { FeatureDisabledScreen, FeatureComingSoonScreen } from '../components/BetaBadge';
import { liveStageSync } from '../utils/liveStageSync';
import LiveStageBar from '../components/LiveStageBar';
import SmartMetronome from '../components/SmartMetronome';
import ChromaticTuner from '../components/ChromaticTuner';
import ServicePlanner from './ServicePlanner';
import { ambientPadEngine, PAD_KEYS, PAD_TEXTURES, normalizePadKey } from '../utils/ambientPadEngine';
import { triggerHaptic } from '../utils/nativeFeatures';
import './WorshipStudioHub.css';

const PROJECTION_THEMES = [
  { id: 'space', label: { am: 'Մութ', ru: 'Тёмная', en: 'Dark' } },
  { id: 'purple', label: { am: 'Մանուշակ', ru: 'Фиолет', en: 'Violet' } },
  { id: 'ocean', label: { am: 'Օվկիանոս', ru: 'Океан', en: 'Ocean' } },
  { id: 'black', label: { am: 'Սև', ru: 'Чёрная', en: 'Black' } },
];

function isPureChordLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('[')) return false;
  return /^([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?\s*)+$/.test(trimmed);
}

function parseProjectionSlides(rawText, loading, lang) {
  if (!rawText || !rawText.trim()) {
    return [{
      section: lang === 'ru' ? 'Готово' : lang === 'en' ? 'Ready' : 'Պատրաստ',
      text: loading
        ? (lang === 'ru' ? 'Загрузка...' : lang === 'en' ? 'Loading...' : 'Բեռնվում է...')
        : (lang === 'ru' ? 'Выберите песню для слайдов' : lang === 'en' ? 'Choose a song to show lyrics slides' : 'Ընտրեք երգը՝ բառերի սլայդները տեսնելու համար'),
    }];
  }
  const chunks = rawText.split(/\n\s*\n+/);
  const slides = [];
  chunks.forEach((chunk, idx) => {
    const lines = chunk.split('\n');
    let section = '';
    const lyricLines = [];
    lines.forEach((line) => {
      const t = line.trim();
      if (!t || t.startsWith('!') || isPureChordLine(t)) return;
      const hm = t.match(/^\[([^\]]+)\]$/);
      if (hm && !/^[A-G][#b]?/.test(hm[1])) {
        section = hm[1].trim();
        return;
      }
      const clean = t.replace(/\[[A-G][#b]?[^\]]*\]/g, '').trim();
      if (clean) lyricLines.push(clean);
    });
    if (lyricLines.length > 0) {
      if (lyricLines.length > 5) {
        for (let i = 0; i < lyricLines.length; i += 4) {
          slides.push({
            section: section ? `${section}${i > 0 ? ` (${Math.floor(i / 4) + 1})` : ''}` : `Սլայդ ${slides.length + 1}`,
            text: lyricLines.slice(i, i + 4).join('\n'),
          });
        }
      } else {
        slides.push({
          section: section || `Սլայդ ${idx + 1}`,
          text: lyricLines.join('\n'),
        });
      }
    }
  });
  return slides.length > 0 ? slides : [{ section: 'Երգ', text: rawText.trim() }];
}

const normalizeTab = (raw) => {
  if (raw === 'projection' || raw === 'screen') return 'screen';
  if (raw === 'live_stage' || raw === 'planner' || raw === 'team') return 'team';
  return 'pad';
};

export default function WorshipStudioHub() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { language } = useLanguage();
  const { isEnabled, isVisible, isSoon } = useFeatureFlags();
  const isAppMode = useIsPWA();

  const activeTab = normalizeTab(searchParams.get('tab'));

  const setActiveTab = useCallback((nextTab) => {
    triggerHaptic('light');
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', nextTab);
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Shared Singleton Ambient Pad state (synced with SongView!)
  const [padState, setPadState] = useState(() => ambientPadEngine.getState());
  useEffect(() => ambientPadEngine.subscribe(setPadState), []);
  const { key: padKey, texture: padTexture, playing: padPlaying, volume: padVolume } = padState;

  // Songs & Lyrics Stage
  const [songs, setSongs] = useState([]);
  const [selectedSongId, setSelectedSongId] = useState(() => searchParams.get('song') || '');
  const [detailResult, setDetailResult] = useState(null);
  const detailKey = `${language}:${selectedSongId}`;
  const loadingDetail = Boolean(selectedSongId) && detailResult?.key !== detailKey;
  const songDetail = loadingDetail ? null : detailResult?.song;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [songQuery, setSongQuery] = useState('');
  const [projSlideIdx, setProjSlideIdx] = useState(0);
  const [projTheme, setProjTheme] = useState('space');
  const [projBlackout, setProjBlackout] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const pickerRef = useRef(null);

  // Close song picker on outside click
  useEffect(() => {
    if (!pickerOpen) return undefined;
    const onDown = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  // Load songs catalog
  useEffect(() => {
    let cancelled = false;
    fetch(`/api.php?lang=${encodeURIComponent(language || 'am')}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.songs) ? data.songs : Array.isArray(data) ? data : [];
        setSongs(list);
        if (!selectedSongId && list.length > 0) {
          setSelectedSongId(String(list[0].id));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [language]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load selected song detail
  useEffect(() => {
    if (!selectedSongId) return undefined;
    let cancelled = false;
    fetch(`/api.php?id=${encodeURIComponent(selectedSongId)}&lang=${encodeURIComponent(language || 'am')}`)
      .then((r) => {
        if (!r.ok) throw new Error('Song request failed');
        return r.json();
      })
      .then((data) => {
        if (cancelled) return;
        const s = data?.song || data || null;
        setDetailResult({ key: detailKey, song: s });
        setProjSlideIdx(0);
        if (s?.song_key) {
          const cleanKey = normalizePadKey(s.song_key);
          if (cleanKey) {
            ambientPadEngine.setKey(cleanKey);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setDetailResult({ key: detailKey, song: null });
      });
    return () => { cancelled = true; };
  }, [selectedSongId, language, detailKey]);

  const stopPad = useCallback(() => ambientPadEngine.stop(), []);
  const startPad = useCallback((keyName, textureId) => ambientPadEngine.start(keyName, textureId), []);

  const slides = useMemo(
    () => parseProjectionSlides(songDetail?.lyrics || songDetail?.chords || '', loadingDetail, language),
    [songDetail, loadingDetail, language],
  );

  const activeSlide = slides[projSlideIdx] || slides[0];

  const sendSlideToHall = useCallback((idx, blackout = false, theme = projTheme) => {
    const target = slides[idx] || slides[0];
    liveStageSync.broadcastProjection({
      title: songDetail ? getLocalizedTitle(songDetail.title, language) : '',
      section: target?.section || '',
      text: blackout ? '' : (target?.text || ''),
      blackout,
      theme,
      slideIndex: idx,
      totalSlides: slides.length,
    });
  }, [slides, songDetail, language, projTheme]);

  // Keyboard arrows while fullscreen presenter is open
  useEffect(() => {
    if (!fullscreenOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setFullscreenOpen(false);
      } else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        setProjSlideIdx((i) => {
          const next = Math.min(slides.length - 1, i + 1);
          setProjBlackout(false);
          sendSlideToHall(next, false);
          return next;
        });
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setProjSlideIdx((i) => {
          const prev = Math.max(0, i - 1);
          setProjBlackout(false);
          sendSlideToHall(prev, false);
          return prev;
        });
      } else if (e.key === 'b' || e.key === 'B') {
        setProjBlackout((b) => {
          const nextB = !b;
          sendSlideToHall(projSlideIdx, nextB);
          return nextB;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenOpen, slides.length, projSlideIdx, sendSlideToHall]);

  const filteredSongs = useMemo(() => {
    const q = songQuery.trim().toLowerCase();
    if (!q) return songs.slice(0, 40);
    return songs
      .filter((s) => String(getLocalizedTitle(s.title, language) || '').toLowerCase().includes(q))
      .slice(0, 40);
  }, [songs, songQuery, language]);

  const activeSongTitle = songDetail
    ? getLocalizedTitle(songDetail.title, language)
    : (language === 'ru' ? 'Выберите песню' : language === 'en' ? 'Choose a song' : 'Ընտրել երգ');
  const activeBpm = Number.parseInt(songDetail?.bpm, 10) || 76;

  if (isSoon('pro_studio')) {
    return (
      <div className="worship-studio-hub-page">
        <FeatureComingSoonScreen
          title="Worship Studio — Շուտով"
          description="Բեմական գործիքները շուտով հասանելի կդառնան։"
          backUrl="/songs"
          onBack={() => navigate('/songs')}
        />
      </div>
    );
  }

  if (!isEnabled('pro_studio')) {
    return (
      <div className="worship-studio-hub-page">
        <FeatureDisabledScreen
          title="Worship Studio-ն անջատված է"
          description="Այս բաժինը ժամանակավորապես անջատված է։"
          backUrl="/songs"
          backLabel="Գնալ Երգարան"
        />
      </div>
    );
  }

  const tabItems = [
    { value: 'pad', label: language === 'ru' ? 'Pad и Ритм' : language === 'en' ? 'Pad & BPM' : 'Պադ և Ռիթմ' },
    { value: 'screen', label: language === 'ru' ? 'Экран' : language === 'en' ? 'Stage Screen' : 'Էկրան' },
    { value: 'team', label: language === 'ru' ? 'Команда' : language === 'en' ? 'Team' : 'Խումբ' },
  ];

  return (
    <div className={`worship-studio-hub-page ${isAppMode ? 'is-app-surface' : 'is-web-surface'}`}>
      {/* Clean Top Bar */}
      <header className="wsh-header">
        <div className="wsh-header-left">
          <button
            type="button"
            className="wsh-icon-btn"
            onClick={() => navigate(-1)}
            aria-label="Հետ"
          >
            ‹
          </button>
          <div className="wsh-header-title">
            <h1>Worship Studio</h1>
          </div>
        </div>

        {padPlaying && (
          <button
            type="button"
            className="wsh-live-pill"
            onClick={() => {
              triggerHaptic('medium');
              stopPad();
            }}
            title={language === 'ru' ? 'Остановить Pad' : language === 'en' ? 'Stop Pad' : 'Կանգնեցնել Pad-ը'}
          >
            <span className="wsh-live-dot" />
            <span>Pad · {padKey}</span>
            <span className="wsh-live-stop">⏹</span>
          </button>
        )}
      </header>

      {/* Clean 3-Tab Segmented Switcher */}
      <div className="wsh-segmented-wrap">
        <SegmentedControl
          className="wp-glisse-segmented-3"
          aria-label="Worship Studio sections"
          items={tabItems}
          value={activeTab}
          onValueChange={(val) => {
            if (val) setActiveTab(val);
          }}
        />
      </div>

      {/* Active Workspace */}
      <main className="wsh-body">
        {/* 1. AMBIENT PAD & METRONOME */}
        {activeTab === 'pad' && (
          <div className="wsh-stack">
            <section className={`wsh-card ${padPlaying ? 'is-pad-on' : ''}`}>
              <div className="wsh-card-head">
                <div>
                  <h2>{language === 'ru' ? 'Фоновый Pad' : language === 'en' ? 'Ambient Worship Pad' : 'Ֆոնային Pad'}</h2>
                  <p>
                    {language === 'ru'
                      ? 'Плавные переходы между тональностями без щелчков'
                      : language === 'en'
                        ? 'Smooth crossfade pads for prayer & song transitions'
                        : 'Սահուն անցումներով ֆոն՝ աղոթքի և երգերի համար'}
                  </p>
                </div>
                <button
                  type="button"
                  className={`wsh-primary-btn ${padPlaying ? 'is-stop' : ''}`}
                  onClick={() => {
                    triggerHaptic('medium');
                    if (padPlaying) stopPad();
                    else startPad(padKey, padTexture);
                  }}
                >
                  {padPlaying
                    ? (language === 'ru' ? '⏹ Стоп' : language === 'en' ? '⏹ Fade Out' : '⏹ Կանգնեցնել')
                    : (language === 'ru' ? `▶ Вкл (${padKey})` : language === 'en' ? `▶ Play (${padKey})` : `▶ Միացնել (${padKey})`)}
                </button>
              </div>

              {/* Pad Texture Selector */}
              <div className="wsh-texture-row">
                {PAD_TEXTURES.map((tex) => (
                  <button
                    key={tex.id}
                    type="button"
                    className={`wsh-texture-chip ${padTexture === tex.id ? 'is-active' : ''}`}
                    onClick={() => {
                      triggerHaptic('light');
                      ambientPadEngine.setTexture(tex.id);
                    }}
                  >
                    {tex.label[language] || tex.label.am}
                  </button>
                ))}
              </div>

              {/* 12 Chromatic Key Pads */}
              <div className="wsh-pad-grid">
                {PAD_KEYS.map((k) => {
                  const selected = padKey === k.key;
                  return (
                    <button
                      key={k.key}
                      type="button"
                      className={`wsh-pad-key ${selected ? 'is-selected' : ''} ${padPlaying && selected ? 'is-sounding' : ''}`}
                      onClick={() => {
                        triggerHaptic('light');
                        ambientPadEngine.setKey(k.key);
                      }}
                    >
                      {k.key}
                    </button>
                  );
                })}
              </div>

              {/* Volume Control */}
              <div className="wsh-pad-vol-row">
                <span>{language === 'ru' ? 'Громкость' : language === 'en' ? 'Volume' : 'Ձայն'}</span>
                <input
                  type="range"
                  min="0.05"
                  max="1"
                  step="0.05"
                  value={padVolume}
                  onChange={(e) => ambientPadEngine.setVolume(parseFloat(e.target.value))}
                  aria-label="Pad volume"
                />
                <strong>{Math.round(padVolume * 100)}%</strong>
              </div>
            </section>

            {/* Real-Time Chromatic Guitar & Instrument Tuner */}
            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>{language === 'ru' ? 'Хроматический тюнер' : language === 'en' ? 'Chromatic Tuner' : 'Խրոմատիկ Լարող (Tuner)'}</h2>
                  <p>{language === 'ru' ? 'Настройка гитары по микрофону или эталонным струнам' : language === 'en' ? 'Live mic pitch detector & reference guitar strings' : 'Կիթառի լարում միկրոֆոնով կամ լարերի հնչյուններով'}</p>
                </div>
              </div>
              <ChromaticTuner />
            </section>

            {/* Clean Metronome Section */}
            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>{language === 'ru' ? 'Метроном (BPM)' : language === 'en' ? 'Metronome (BPM)' : 'Մետրոնոմ (BPM)'}</h2>
                  <p>{language === 'ru' ? 'Точный ритм и Tap Tempo' : language === 'en' ? 'Precision click & Tap Tempo' : 'Ճշգրիտ ռիթմ և Tap Tempo'}</p>
                </div>
              </div>
              <SmartMetronome initialBpm={activeBpm} enableScreenPulse />
            </section>
          </div>
        )}

        {/* 2. STAGE LYRICS & FULLSCREEN PRESENTER */}
        {activeTab === 'screen' && (
          <div className="wsh-stack">
            {/* Song Picker inside Screen Tab */}
            <div className="wsh-song-picker-card" ref={pickerRef}>
              <button
                type="button"
                className="wsh-song-trigger"
                onClick={() => setPickerOpen((o) => !o)}
              >
                <span className="wsh-song-trigger-label">
                  {language === 'ru' ? 'Песня:' : language === 'en' ? 'Song:' : 'Երգ՝'}
                </span>
                <span className="wsh-song-trigger-text">{activeSongTitle}</span>
                <span className="wsh-song-trigger-caret">▾</span>
              </button>

              {pickerOpen && (
                <div className="wsh-song-menu">
                  <input
                    type="text"
                    className="wsh-song-search"
                    value={songQuery}
                    onChange={(e) => setSongQuery(e.target.value)}
                    placeholder={language === 'ru' ? 'Поиск песни...' : language === 'en' ? 'Search song...' : 'Որոնել երգ...'}
                    autoFocus
                  />
                  <div className="wsh-song-menu-list">
                    {filteredSongs.length === 0 ? (
                      <div className="wsh-song-empty">
                        {language === 'ru' ? 'Песни не найдены' : language === 'en' ? 'No songs found' : 'Երգ չի գտնվել'}
                      </div>
                    ) : (
                      filteredSongs.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className={`wsh-song-option ${String(s.id) === String(selectedSongId) ? 'is-selected' : ''}`}
                          onClick={() => {
                            setSelectedSongId(String(s.id));
                            setPickerOpen(false);
                            setSongQuery('');
                          }}
                        >
                          <span className="wsh-song-opt-name">{getLocalizedTitle(s.title, language)}</span>
                          {s.song_key && <span className="wsh-song-opt-key">{s.song_key}</span>}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>{language === 'ru' ? 'Экран текста' : language === 'en' ? 'Stage Lyrics' : 'Բառերի Էկրան'}</h2>
                  <p>{activeSongTitle} · {projSlideIdx + 1} / {slides.length}</p>
                </div>
                <div className="wsh-head-actions">
                  <button
                    type="button"
                    className="wsh-primary-btn"
                    onClick={() => {
                      triggerHaptic('light');
                      setFullscreenOpen(true);
                    }}
                  >
                    ⛶ {language === 'ru' ? 'На весь экран' : language === 'en' ? 'Fullscreen' : 'Ամբողջ էկրան'}
                  </button>
                  {!isAppMode && (
                    <button
                      type="button"
                      className="wsh-secondary-btn"
                      onClick={() => {
                        sendSlideToHall(projSlideIdx, projBlackout);
                        const session = liveStageSync.isLeader ? liveStageSync.sessionId : null;
                        const url = session ? `/projection/live/${encodeURIComponent(session)}` : '/projection';
                        window.open(url, '_blank', 'noopener,noreferrer');
                      }}
                    >
                      ↗ {language === 'ru' ? 'Окно' : language === 'en' ? 'External' : 'Արտաքին'}
                    </button>
                  )}
                </div>
              </div>

              <div className={`wsh-proj-preview theme-${projTheme} ${projBlackout ? 'is-blackout' : ''}`}>
                <span className="wsh-proj-badge">{projBlackout ? 'ՍԵՎ ԷԿՐԱՆ' : activeSlide?.section}</span>
                <p>{projBlackout ? '' : activeSlide?.text}</p>
              </div>

              <div className="wsh-proj-controls">
                <button
                  type="button"
                  className="wsh-secondary-btn"
                  disabled={projSlideIdx <= 0}
                  onClick={() => {
                    const next = Math.max(0, projSlideIdx - 1);
                    setProjSlideIdx(next);
                    setProjBlackout(false);
                    sendSlideToHall(next, false);
                  }}
                >
                  ‹ {language === 'ru' ? 'Назад' : language === 'en' ? 'Prev' : 'Նախորդ'}
                </button>
                <button
                  type="button"
                  className={`wsh-secondary-btn ${projBlackout ? 'is-danger' : ''}`}
                  onClick={() => {
                    const nextB = !projBlackout;
                    setProjBlackout(nextB);
                    sendSlideToHall(projSlideIdx, nextB);
                  }}
                >
                  {projBlackout
                    ? (language === 'ru' ? 'Показать' : language === 'en' ? 'Show' : 'Ցույց տալ')
                    : (language === 'ru' ? 'Чёрный' : language === 'en' ? 'Blackout' : 'Սև էկրան')}
                </button>
                <button
                  type="button"
                  className="wsh-primary-btn"
                  disabled={projSlideIdx >= slides.length - 1}
                  onClick={() => {
                    const next = Math.min(slides.length - 1, projSlideIdx + 1);
                    setProjSlideIdx(next);
                    setProjBlackout(false);
                    sendSlideToHall(next, false);
                  }}
                >
                  {language === 'ru' ? 'Далее' : language === 'en' ? 'Next' : 'Հաջորդ'} ›
                </button>
              </div>

              <div className="wsh-proj-themes">
                {PROJECTION_THEMES.map((th) => (
                  <button
                    key={th.id}
                    type="button"
                    className={`wsh-theme-chip ${projTheme === th.id ? 'is-active' : ''}`}
                    onClick={() => {
                      setProjTheme(th.id);
                      sendSlideToHall(projSlideIdx, projBlackout, th.id);
                    }}
                  >
                    {th.label[language] || th.label.am}
                  </button>
                ))}
              </div>

              <div className="wsh-slides-list">
                {slides.map((sl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`wsh-slide-item ${idx === projSlideIdx && !projBlackout ? 'is-live' : ''}`}
                    onClick={() => {
                      triggerHaptic('light');
                      setProjSlideIdx(idx);
                      setProjBlackout(false);
                      sendSlideToHall(idx, false);
                    }}
                  >
                    <span className="wsh-slide-item-head">
                      <strong>{idx + 1}</strong> · {sl.section}
                    </span>
                    <span className="wsh-slide-item-text">{sl.text}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* 3. TEAM LIVE STAGE & PLANNER */}
        {activeTab === 'team' && (
          <div className="wsh-stack">
            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>{language === 'ru' ? 'Синхронизация группы (Live)' : language === 'en' ? 'Band Live Sync' : 'Խմբի Ուղիղ Կապ (Live Բեմ)'}</h2>
                  <p>
                    {language === 'ru'
                      ? 'Лидер создаёт код сессии, остальные музыканты подключаются к нему'
                      : language === 'en'
                        ? 'Leader creates a session code; band members join to stay in sync'
                        : 'Առաջնորդը բացում է սեսիայի կոդ, իսկ խմբի անդամները միանում են նույն երգին'}
                  </p>
                </div>
              </div>
              <LiveStageBar songId={selectedSongId} songTitle={activeSongTitle} />
            </section>

            {isVisible('service_planner') && (
              <div className="wsh-planner-wrap">
                <ServicePlanner embedded />
              </div>
            )}
          </div>
        )}
      </main>

      {/* Native In-App Fullscreen Lyrics Presenter */}
      {fullscreenOpen && createPortal(
        <div
          className={`wsh-fullscreen-stage theme-${projTheme} ${projBlackout ? 'is-blackout' : ''}`}
          role="dialog"
          aria-modal="true"
        >
          <div className="wsh-fs-top">
            <span className="wsh-fs-meta">
              {activeSongTitle} · {projSlideIdx + 1} / {slides.length}
            </span>
            <div className="wsh-fs-actions">
              <button
                type="button"
                className="wsh-fs-btn"
                onClick={() => {
                  const nextB = !projBlackout;
                  setProjBlackout(nextB);
                  sendSlideToHall(projSlideIdx, nextB);
                }}
              >
                {projBlackout ? 'Ցույց տալ' : 'Սև'}
              </button>
              <button
                type="button"
                className="wsh-fs-btn"
                onClick={() => setFullscreenOpen(false)}
                aria-label="Փակել"
              >
                ✕
              </button>
            </div>
          </div>

          <div
            className="wsh-fs-canvas"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const isLeft = e.clientX - rect.left < rect.width * 0.35;
              if (isLeft) {
                const prev = Math.max(0, projSlideIdx - 1);
                setProjSlideIdx(prev);
                setProjBlackout(false);
                sendSlideToHall(prev, false);
              } else {
                const next = Math.min(slides.length - 1, projSlideIdx + 1);
                setProjSlideIdx(next);
                setProjBlackout(false);
                sendSlideToHall(next, false);
              }
            }}
          >
            {!projBlackout && (
              <>
                <span className="wsh-fs-section">{activeSlide?.section}</span>
                <p className="wsh-fs-lyrics">{activeSlide?.text}</p>
              </>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
