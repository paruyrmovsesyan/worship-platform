import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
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

const PROJECTION_THEMES = [
  { id: 'space', label: 'Մութ' },
  { id: 'purple', label: 'Մանուշակ' },
  { id: 'ocean', label: 'Օվկիանոս' },
  { id: 'black', label: 'Սև' },
];

function isPureChordLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('[')) return false;
  return /^([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?\s*)+$/.test(trimmed);
}

function parseProjectionSlides(rawText, loading) {
  if (!rawText || !rawText.trim()) {
    return [{
      section: 'Պատրաստ',
      text: loading ? 'Բեռնվում է...' : 'Ընտրեք երգը՝ բառերի սլայդները տեսնելու համար',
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
      if (lyricLines.length > 6) {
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

const VALID_TABS = ['metronome', 'projection', 'live_stage', 'planner'];

export default function WorshipStudioHub() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { language } = useLanguage();
  const { isEnabled, isVisible, isSoon } = useFeatureFlags();
  const isAppMode = useIsPWA();

  const normalizeTab = (raw) => (VALID_TABS.includes(raw) ? raw : 'metronome');
  const [activeTab, setActiveTabState] = useState(() => normalizeTab(searchParams.get('tab')));

  // Sync tab with URL
  useEffect(() => {
    const t = normalizeTab(searchParams.get('tab'));
    if (t !== activeTab) setActiveTabState(t);
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const setActiveTab = useCallback((nextTab) => {
    triggerHaptic('light');
    setActiveTabState(nextTab);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', nextTab);
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Songs list + active song (for Projection / BPM / Key)
  const [songs, setSongs] = useState([]);
  const [selectedSongId, setSelectedSongId] = useState(() => searchParams.get('song') || '');
  const [songDetail, setSongDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [songQuery, setSongQuery] = useState('');
  const pickerRef = useRef(null);

  // Ambient Pad Synth (Web Audio API)
  const [padKey, setPadKey] = useState('G');
  const [padPlaying, setPadPlaying] = useState(false);
  const [padVolume, setPadVolume] = useState(0.35);
  const padAudioRef = useRef({ ctx: null, masterGain: null, nodes: [] });

  // Projection state
  const [projSlideIdx, setProjSlideIdx] = useState(0);
  const [projTheme, setProjTheme] = useState('space');
  const [projBlackout, setProjBlackout] = useState(false);

  // Close song dropdown on outside click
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

  // Load songs catalog once
  useEffect(() => {
    let cancelled = false;
    fetch(`/songs_api.php?action=list&lang=${encodeURIComponent(language || 'am')}`)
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
    fetch(`/songs_api.php?action=get&id=${encodeURIComponent(selectedSongId)}&lang=${encodeURIComponent(language || 'am')}`)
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

  // Clean Ambient Pad Audio Engine
  const stopPad = useCallback(() => {
    const { ctx, masterGain, nodes } = padAudioRef.current;
    if (ctx && masterGain) {
      const now = ctx.currentTime;
      try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(0.0001, now, 0.2);
      } catch { /* ignore */ }
      setTimeout(() => {
        nodes.forEach((n) => {
          try { n.stop?.(); n.disconnect?.(); } catch { /* ignore */ }
        });
      }, 650);
    }
    padAudioRef.current.nodes = [];
    setPadPlaying(false);
  }, []);

  const startPad = useCallback((keyName) => {
    const entry = PAD_KEYS.find((k) => k.key === keyName) || PAD_KEYS[7];
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    // Stop previous oscillators cleanly
    if (padAudioRef.current.nodes.length > 0) {
      padAudioRef.current.nodes.forEach((n) => {
        try { n.stop?.(); n.disconnect?.(); } catch { /* ignore */ }
      });
      padAudioRef.current.nodes = [];
    }

    let ctx = padAudioRef.current.ctx;
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioCtx();
      padAudioRef.current.ctx = ctx;
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 540;
    filter.Q.value = 0.7;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.gain.setTargetAtTime(Math.max(0.05, padVolume * 0.45), ctx.currentTime, 0.35);

    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Warm root + fifth + octave + subtle detuned shimmer
    const ratios = [1, 1.498, 2, 1.004];
    const types = ['sine', 'triangle', 'sine', 'sine'];
    const nodes = ratios.map((r, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = types[i];
      osc.frequency.value = entry.freq * r;
      g.gain.value = i === 0 ? 0.45 : i === 1 ? 0.26 : 0.16;
      osc.connect(g);
      g.connect(filter);
      osc.start();
      return osc;
    });

    padAudioRef.current = { ctx, masterGain, nodes };
    setPadKey(entry.key);
    setPadPlaying(true);
  }, [padVolume]);

  // Live volume update while playing
  useEffect(() => {
    const { ctx, masterGain } = padAudioRef.current;
    if (padPlaying && ctx && masterGain) {
      try {
        masterGain.gain.setTargetAtTime(Math.max(0.02, padVolume * 0.45), ctx.currentTime, 0.08);
      } catch { /* ignore */ }
    }
  }, [padVolume, padPlaying]);

  // Cleanup pad on unmount
  useEffect(() => () => {
    const { ctx, nodes } = padAudioRef.current;
    nodes.forEach((n) => { try { n.stop?.(); } catch { /* ignore */ } });
    try { ctx?.close?.(); } catch { /* ignore */ }
  }, []);

  const slides = useMemo(
    () => parseProjectionSlides(songDetail?.lyrics || songDetail?.chords || '', loadingDetail),
    [songDetail, loadingDetail],
  );

  const activeSlide = slides[projSlideIdx] || slides[0];

  // Broadcast live slide to Projection window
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

  const tabs = useMemo(() => ([
    { id: 'metronome', flag: 'smart_metronome', label: language === 'ru' ? 'Метроном и Pad' : language === 'en' ? 'Metronome & Pad' : 'Մետրոնոմ և Pad' },
    { id: 'projection', flag: 'lyrics_projection', label: language === 'ru' ? 'Проектор' : language === 'en' ? 'Projector' : 'Պրոյեկտոր' },
    { id: 'live_stage', flag: 'live_stage_follower', label: language === 'ru' ? 'Live Сцена' : language === 'en' ? 'Live Stage' : 'Live Բեմ' },
    { id: 'planner', flag: 'service_planner', label: language === 'ru' ? 'План служения' : language === 'en' ? 'Planner' : 'Պլանավորիչ' },
  ].filter((t) => isVisible(t.flag))), [language, isVisible]);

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

  if (!isEnabled('pro_studio') && tabs.length === 0) {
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

  return (
    <div className={`worship-studio-hub-page ${isAppMode ? 'is-app-surface' : 'is-web-surface'}`}>
      {/* Clean Top Header */}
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
            {padPlaying && <span className="wsh-live-pill">Pad · {padKey}</span>}
          </div>
        </div>

        {activeTab !== 'planner' && (
          <div className="wsh-song-picker" ref={pickerRef}>
            <button
              type="button"
              className="wsh-song-trigger"
              onClick={() => setPickerOpen((o) => !o)}
            >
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
                    <div className="wsh-song-empty">Երգ չի գտնվել</div>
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
        )}
      </header>

      {/* Clean 4-Tab Bar */}
      <nav className="wsh-tabs" aria-label="Studio tools">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`wsh-tab-btn ${activeTab === tab.id ? 'is-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Active Tool Workspace */}
      <main className="wsh-body">
        {/* 1. METRONOME & AMBIENT PAD */}
        {activeTab === 'metronome' && (
          <div className="wsh-stack">
            <section className={`wsh-card ${padPlaying ? 'is-pad-on' : ''}`}>
              <div className="wsh-card-head">
                <div>
                  <h2>Ֆոնային Pad</h2>
                  <p>Մեղմ աղոթքի և երգերի անցման ֆոն ({padKey})</p>
                </div>
                <button
                  type="button"
                  className={`wsh-primary-btn ${padPlaying ? 'is-stop' : ''}`}
                  onClick={() => {
                    triggerHaptic('medium');
                    if (padPlaying) stopPad();
                    else startPad(padKey);
                  }}
                >
                  {padPlaying ? '⏹ Կանգնեցնել' : `▶ Միացնել (${padKey})`}
                </button>
              </div>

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
                        if (padPlaying) startPad(k.key);
                      }}
                    >
                      {k.key}
                    </button>
                  );
                })}
              </div>

              <div className="wsh-pad-vol-row">
                <span>Ձայն</span>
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

            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>Մետրոնոմ (BPM)</h2>
                  <p>{songDetail ? `${activeSongTitle} · ${activeBpm} BPM` : 'Ճշգրիտ ռիթմ և Tap Tempo'}</p>
                </div>
              </div>
              <SmartMetronome initialBpm={activeBpm} enableScreenPulse />
            </section>
          </div>
        )}

        {/* 2. PROJECTION CONTROLLER */}
        {activeTab === 'projection' && (
          <div className="wsh-stack">
            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>Էկրանի Պրոյեկտոր</h2>
                  <p>{activeSongTitle} · {projSlideIdx + 1} / {slides.length}</p>
                </div>
                <button
                  type="button"
                  className="wsh-secondary-btn"
                  onClick={() => window.open('/live-projection', '_blank', 'noopener,noreferrer')}
                >
                  Բացել էկրանը ↗
                </button>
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
                  ‹ Նախորդ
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
                  {projBlackout ? 'Ցույց տալ' : 'Սև էկրան'}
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
                  Հաջորդ ›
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
                    {th.label}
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

        {/* 3. LIVE STAGE SYNC */}
        {activeTab === 'live_stage' && (
          <div className="wsh-stack">
            <section className="wsh-card">
              <div className="wsh-card-head">
                <div>
                  <h2>Խմբի Ուղիղ Կապ (Live Բեմ)</h2>
                  <p>Միացրեք թիմի հեռախոսները մեկ սեսիայում՝ սինխրոն անցումների համար</p>
                </div>
              </div>
              <LiveStageBar songId={selectedSongId} songTitle={activeSongTitle} />
            </section>
          </div>
        )}

        {/* 4. SERVICE PLANNER */}
        {activeTab === 'planner' && (
          <div className="wsh-planner-wrap">
            <ServicePlanner embedded />
          </div>
        )}
      </main>
    </div>
  );
}
