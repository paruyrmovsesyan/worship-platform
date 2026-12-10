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
import ServicePlanner from './ServicePlanner';
import { triggerHaptic } from '../utils/nativeFeatures';
import './WorshipStudioHub.css';

const PAD_KEYS = [
  { key: 'C', freq: 130.81 },
  { key: 'C#', freq: 138.59 },
  { key: 'D', freq: 146.83 },
  { key: 'Eb', freq: 155.56 },
  { key: 'E', freq: 164.81 },
  { key: 'F', freq: 174.61 },
  { key: 'F#', freq: 185.0 },
  { key: 'G', freq: 196.0 },
  { key: 'Ab', freq: 207.65 },
  { key: 'A', freq: 220.0 },
  { key: 'Bb', freq: 233.08 },
  { key: 'B', freq: 246.94 },
];

const PAD_TEXTURES = [
  {
    id: 'warm',
    label: { am: 'Տաք', ru: 'Тёплый', en: 'Warm' },
    cutoff: 460,
    ratios: [1, 1.498, 2, 1.0035],
    types: ['sine', 'triangle', 'sine', 'sine'],
    gains: [0.46, 0.24, 0.16, 0.16],
  },
  {
    id: 'shimmer',
    label: { am: 'Պայծառ', ru: 'Яркий', en: 'Shimmer' },
    cutoff: 1050,
    ratios: [1, 1.498, 2, 2.996, 1.005],
    types: ['sine', 'triangle', 'sine', 'sine', 'triangle'],
    gains: [0.38, 0.22, 0.2, 0.11, 0.14],
  },
  {
    id: 'deep',
    label: { am: 'Խորը', ru: 'Глубокий', en: 'Deep' },
    cutoff: 320,
    ratios: [0.5, 1, 1.498, 1.003],
    types: ['sine', 'sine', 'triangle', 'sine'],
    gains: [0.42, 0.36, 0.2, 0.14],
  },
];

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

  const [activeTab, setActiveTabState] = useState(() => normalizeTab(searchParams.get('tab')));

  useEffect(() => {
    const next = normalizeTab(searchParams.get('tab'));
    if (next !== activeTab) setActiveTabState(next);
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const setActiveTab = useCallback((nextTab) => {
    triggerHaptic('light');
    setActiveTabState(nextTab);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', nextTab);
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Ambient Pad Synth (smooth crossfade Web Audio engine)
  const [padKey, setPadKey] = useState('G');
  const [padTexture, setPadTexture] = useState('warm');
  const [padPlaying, setPadPlaying] = useState(false);
  const [padVolume, setPadVolume] = useState(0.4);
  const padAudioRef = useRef({ ctx: null, activeVoice: null });

  // Songs & Lyrics Stage
  const [songs, setSongs] = useState([]);
  const [selectedSongId, setSelectedSongId] = useState(() => searchParams.get('song') || '');
  const [songDetail, setSongDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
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
    setLoadingDetail(true);
    fetch(`/api.php?id=${encodeURIComponent(selectedSongId)}&lang=${encodeURIComponent(language || 'am')}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const s = data?.song || data || null;
        setSongDetail(s);
        setProjSlideIdx(0);
        if (s?.song_key) {
          const cleanKey = String(s.song_key).trim().replace(/m$/, '');
          if (PAD_KEYS.some((k) => k.key === cleanKey)) {
            setPadKey(cleanKey);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => { cancelled = true; };
  }, [selectedSongId, language]);

  // Smooth fade-out of an active voice (zero clicks)
  const fadeOutVoice = useCallback((ctx, voice, fadeSeconds = 0.65) => {
    if (!ctx || !voice) return;
    const now = ctx.currentTime;
    try {
      voice.masterGain.gain.cancelScheduledValues(now);
      voice.masterGain.gain.setValueAtTime(Math.max(0.0001, voice.masterGain.gain.value), now);
      voice.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSeconds);
    } catch { /* ignore */ }
    window.setTimeout(() => {
      voice.nodes.forEach((n) => {
        try { n.stop?.(); n.disconnect?.(); } catch { /* ignore */ }
      });
      try { voice.filter?.disconnect?.(); voice.masterGain?.disconnect?.(); } catch { /* ignore */ }
    }, Math.round(fadeSeconds * 1000) + 120);
  }, []);

  const stopPad = useCallback(() => {
    const { ctx, activeVoice } = padAudioRef.current;
    fadeOutVoice(ctx, activeVoice, 0.65);
    padAudioRef.current.activeVoice = null;
    setPadPlaying(false);
  }, [fadeOutVoice]);

  const startPad = useCallback((keyName, textureId = padTexture) => {
    const entry = PAD_KEYS.find((k) => k.key === keyName) || PAD_KEYS[7];
    const preset = PAD_TEXTURES.find((p) => p.id === textureId) || PAD_TEXTURES[0];
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    let ctx = padAudioRef.current.ctx;
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioCtx();
      padAudioRef.current.ctx = ctx;
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    // Crossfade out previous voice smoothly
    if (padAudioRef.current.activeVoice) {
      fadeOutVoice(ctx, padAudioRef.current.activeVoice, 0.75);
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = preset.cutoff;
    filter.Q.value = 0.65;

    const masterGain = ctx.createGain();
    const now = ctx.currentTime;
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(Math.max(0.04, padVolume * 0.45), now + 0.8);

    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    const nodes = preset.ratios.map((ratio, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = preset.types[idx] || 'sine';
      osc.frequency.value = entry.freq * ratio;
      gain.gain.value = preset.gains[idx] ?? 0.16;
      osc.connect(gain);
      gain.connect(filter);
      osc.start(now);
      return osc;
    });

    padAudioRef.current.activeVoice = { masterGain, filter, nodes };
    setPadKey(entry.key);
    setPadPlaying(true);
  }, [padTexture, padVolume, fadeOutVoice]);

  // Live volume adjustment while playing
  useEffect(() => {
    const { ctx, activeVoice } = padAudioRef.current;
    if (padPlaying && ctx && activeVoice?.masterGain) {
      try {
        activeVoice.masterGain.gain.setTargetAtTime(Math.max(0.02, padVolume * 0.45), ctx.currentTime, 0.08);
      } catch { /* ignore */ }
    }
  }, [padVolume, padPlaying]);

  // Cleanup audio on unmount
  useEffect(() => () => {
    const { ctx, activeVoice } = padAudioRef.current;
    activeVoice?.nodes?.forEach((n) => { try { n.stop?.(); } catch { /* ignore */ } });
    try { ctx?.close?.(); } catch { /* ignore */ }
  }, []);

  const slides = useMemo(
    () => parseProjectionSlides(songDetail?.lyrics || songDetail?.chords || '', loadingDetail, language),
    [songDetail, loadingDetail, language],
  );

  const activeSlide = slides[projSlideIdx] || slides[0];

  const sendSlideToHall = useCallback((idx, blackout = false, theme = projTheme) => {
    const target = slides[idx] || slides[0];
    liveStageSync.broadcastProjection?.({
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
                      setPadTexture(tex.id);
                      if (padPlaying) startPad(padKey, tex.id);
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
                        setPadKey(k.key);
                        if (padPlaying) startPad(k.key, padTexture);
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
                  onChange={(e) => setPadVolume(parseFloat(e.target.value))}
                  aria-label="Pad volume"
                />
                <strong>{Math.round(padVolume * 100)}%</strong>
              </div>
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
                      onClick={() => window.open('/live-projection', '_blank', 'noopener,noreferrer')}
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
