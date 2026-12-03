import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { renderLyricsWithStageNotes } from '../utils/chordTransposer';
import { buildPairedSections, detectAdaptiveDualMode } from '../utils/songBothLayout';
import { triggerHaptic } from '../utils/nativeFeatures';
import { Glass } from 'glisse';
import './DualSongView.css';

const STORAGE_KEY = 'wp_dual_song_layout';
const SPLIT_RATIO_KEY = 'wp_dual_split_ratio';

const MODE_LABELS = {
  am: {
    auto: 'Ավտո',
    cards: 'Բաժիններ',
    split: 'Բաժանված',
    columns: 'Կողք-կողքի',
    floating: 'Լողացող',
    chords: 'Ակորդներ',
    lyrics: 'Բառեր',
    expandChords: 'Բոլոր ակորդները',
    collapseChords: 'Փակել',
    dragHint: 'Քաշեք՝ չափը փոխելու համար',
  },
  ru: {
    auto: 'Авто',
    cards: 'Блоки',
    split: 'Раздельно',
    columns: 'Рядом',
    floating: 'Плавающий',
    chords: 'Аккорды',
    lyrics: 'Текст',
    expandChords: 'Все аккорды',
    collapseChords: 'Скрыть',
    dragHint: 'Потяните для изменения размера',
  },
  en: {
    auto: 'Auto',
    cards: 'Sections',
    split: 'Split',
    columns: 'Side-by-Side',
    floating: 'Floating',
    chords: 'Chords',
    lyrics: 'Lyrics',
    expandChords: 'All Chords',
    collapseChords: 'Collapse',
    dragHint: 'Drag to resize',
  },
};

export default function DualSongView({
  currentChords,
  currentLyrics,
  chordColor,
  language = 'am',
}) {
  const labels = MODE_LABELS[language] || MODE_LABELS.am;

  const [selectedMode, setSelectedMode] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (['auto', 'cards', 'split', 'columns', 'floating'].includes(saved)) {
        return saved;
      }
    } catch (_) {}
    return 'auto';
  });

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? window.innerHeight : 844,
  }));

  const [splitRatio, setSplitRatio] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(SPLIT_RATIO_KEY));
      if (Number.isFinite(saved) && saved >= 22 && saved <= 58) return saved;
    } catch (_) {}
    return 34;
  });

  const [splitCollapsed, setSplitCollapsed] = useState(false);
  const [floatingExpanded, setFloatingExpanded] = useState(false);
  const [activeFloatingIdx, setActiveFloatingIdx] = useState(0);
  const [isFloatingPinned, setIsFloatingPinned] = useState(false);
  const [floatingBarHeight, setFloatingBarHeight] = useState(88);

  const splitWrapRef = useRef(null);
  const dragStateRef = useRef(null);
  const colLeftRef = useRef(null);
  const colRightRef = useRef(null);
  const syncingScrollRef = useRef(null);
  const floatingSectionRefs = useRef([]);
  const floatingAnchorRef = useRef(null);
  const floatingBarRef = useRef(null);

  useEffect(() => {
    const updateViewport = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
    };
  }, []);

  const parsed = useMemo(
    () => buildPairedSections(currentChords, currentLyrics),
    [currentChords, currentLyrics]
  );

  const autoResolvedMode = useMemo(
    () =>
      detectAdaptiveDualMode({
        width: viewport.width,
        height: viewport.height,
        hasStructuredSections: parsed.hasStructuredSections,
      }),
    [viewport.width, viewport.height, parsed.hasStructuredSections]
  );

  const effectiveMode = selectedMode === 'auto' ? autoResolvedMode : selectedMode;

  const handleModeChange = (mode) => {
    triggerHaptic('Light');
    setSelectedMode(mode);
    setFloatingExpanded(false);
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch (_) {}
  };

  // Mode 2 (#2 Sticky Split) — interactive drag resize handle
  const handleDividerPointerDown = (e) => {
    if (!splitWrapRef.current) return;
    e.preventDefault();
    const rect = splitWrapRef.current.getBoundingClientRect();
    dragStateRef.current = {
      top: rect.top,
      height: rect.height,
    };

    const onMove = (ev) => {
      if (!dragStateRef.current) return;
      const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
      const pct = ((clientY - dragStateRef.current.top) / dragStateRef.current.height) * 100;
      const clamped = Math.max(20, Math.min(60, Math.round(pct)));
      setSplitCollapsed(false);
      setSplitRatio(clamped);
    };

    const onUp = () => {
      dragStateRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
      try {
        localStorage.setItem(SPLIT_RATIO_KEY, String(splitRatio));
      } catch (_) {}
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onUp);
  };

  // Mode 3 (#3 Side-by-Side 2-Column) — proportional scroll sync
  const handleSyncedScroll = useCallback((source) => {
    if (syncingScrollRef.current && syncingScrollRef.current !== source) return;
    const fromEl = source === 'left' ? colLeftRef.current : colRightRef.current;
    const toEl = source === 'left' ? colRightRef.current : colLeftRef.current;
    if (!fromEl || !toEl) return;

    const fromMax = fromEl.scrollHeight - fromEl.clientHeight;
    const toMax = toEl.scrollHeight - toEl.clientHeight;
    if (fromMax <= 0 || toMax <= 0) return;

    syncingScrollRef.current = source;
    const ratio = fromEl.scrollTop / fromMax;
    toEl.scrollTop = ratio * toMax;
    window.requestAnimationFrame(() => {
      syncingScrollRef.current = null;
    });
  }, []);

  // Mode 4 (#4 Floating Current-Section Chord Bar) — pin via portal + track visible lyric section
  useEffect(() => {
    if (effectiveMode !== 'floating') {
      setIsFloatingPinned(false);
      return undefined;
    }

    let rafId = 0;

    const getSafeTop = () => {
      try {
        const raw = getComputedStyle(document.documentElement).getPropertyValue('--sat');
        const val = parseFloat(raw);
        return Number.isFinite(val) ? val : 0;
      } catch {
        return 0;
      }
    };

    const syncFloatingState = () => {
      rafId = 0;
      const safeTop = getSafeTop();
      const anchorEl = floatingAnchorRef.current;
      let pinned = false;
      if (anchorEl) {
        const anchorRect = anchorEl.getBoundingClientRect();
        pinned = anchorRect.top < safeTop + 10;
      }
      setIsFloatingPinned((prev) => (prev === pinned ? prev : pinned));

      if (!pinned && !floatingExpanded && floatingBarRef.current) {
        const h = Math.round(floatingBarRef.current.offsetHeight);
        if (h > 36) {
          setFloatingBarHeight((prev) => (Math.abs(prev - h) > 2 ? h : prev));
        }
      }

      const nodes = floatingSectionRefs.current;
      if (!nodes || nodes.length === 0) return;

      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40;
      if (atBottom && parsed.paired.length > 0) {
        setActiveFloatingIdx(parsed.paired.length - 1);
        return;
      }

      const probeY = safeTop + (pinned ? floatingBarHeight + 32 : 150);
      let foundIdx = 0;
      for (let i = 0; i < parsed.paired.length; i += 1) {
        const el = nodes[i];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= probeY) {
          foundIdx = i;
        } else {
          break;
        }
      }
      setActiveFloatingIdx((prev) => (prev === foundIdx ? prev : foundIdx));
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncFloatingState);
    };

    syncFloatingState();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [effectiveMode, parsed.paired, floatingExpanded, floatingBarHeight]);

  const activeFloatingSection = parsed.paired[activeFloatingIdx] || parsed.paired[0] || null;
  const floatingChordsHtml = useMemo(() => {
    if (activeFloatingSection?.chordsHtml) return activeFloatingSection.chordsHtml;
    for (let i = activeFloatingIdx - 1; i >= 0; i -= 1) {
      if (parsed.paired[i]?.chordsHtml) return parsed.paired[i].chordsHtml;
    }
    return currentChords;
  }, [activeFloatingSection, activeFloatingIdx, parsed.paired, currentChords]);
  const chordStyle = chordColor ? { '--song-chord-color': chordColor } : undefined;

  const modeOptions = [
    { id: 'auto', label: `${labels.auto}` },
    { id: 'cards', label: labels.cards },
    { id: 'split', label: labels.split },
    { id: 'columns', label: labels.columns },
    { id: 'floating', label: labels.floating },
  ];

  return (
    <div className={`dual-song-view mode-${effectiveMode}`} data-no-swipe="true">
      {/* Compact Layout Switcher */}
      <div className="dual-mode-toolbar" role="tablist" aria-label="Dual view layout">
        {modeOptions.map((opt) => {
          const isSelected = selectedMode === opt.id;
          const isAutoActive = selectedMode === 'auto' && opt.id === autoResolvedMode;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`dual-mode-chip ${isSelected ? 'is-active' : ''} ${isAutoActive ? 'is-auto-target' : ''}`}
              onClick={() => handleModeChange(opt.id)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* MODE 1: Section-by-Section Cards (#1) */}
      {effectiveMode === 'cards' && (
        <div className="dual-cards-list">
          {parsed.paired.map((sec) => (
            <section key={sec.id} className="dual-sec-card">
              {(sec.label || sec.chordsHtml) && (
                <div className="dual-sec-head">
                  {sec.label && (
                    <span
                      className="dual-sec-badge"
                      style={{ '--sec-accent': sec.color }}
                    >
                      {sec.label}
                    </span>
                  )}
                  {sec.chordsHtml && (
                    <pre
                      className="chords-block dual-sec-chords"
                      style={chordStyle}
                      dangerouslySetInnerHTML={{ __html: sec.chordsHtml }}
                    />
                  )}
                </div>
              )}
              {sec.lyricsRaw && (
                <pre
                  className="lyrics-block dual-sec-lyrics"
                  dangerouslySetInnerHTML={{ __html: renderLyricsWithStageNotes(sec.lyricsRaw) }}
                />
              )}
            </section>
          ))}
        </div>
      )}

      {/* MODE 2: Sticky Split View (#2) */}
      {effectiveMode === 'split' && (
        <div className="dual-split-wrap" ref={splitWrapRef}>
          <div
            className={`dual-split-top ${splitCollapsed ? 'is-collapsed' : ''}`}
            style={{ height: splitCollapsed ? '44px' : `${splitRatio}%` }}
          >
            <div className="dual-pane-header">
              <span className="dual-pane-title">{labels.chords}</span>
              <button
                type="button"
                className="dual-pane-toggle"
                onClick={() => {
                  triggerHaptic('Light');
                  setSplitCollapsed((prev) => !prev);
                }}
              >
                {splitCollapsed ? labels.expandChords : labels.collapseChords}
              </button>
            </div>
            {!splitCollapsed && (
              <div className="dual-split-scroll">
                <pre
                  className="chords-block"
                  style={chordStyle}
                  dangerouslySetInnerHTML={{ __html: currentChords }}
                />
              </div>
            )}
          </div>

          <div
            className="dual-split-handle"
            onPointerDown={handleDividerPointerDown}
            onTouchStart={handleDividerPointerDown}
            role="separator"
            aria-orientation="horizontal"
            aria-label={labels.dragHint}
          >
            <span className="dual-split-grip" />
          </div>

          <div className="dual-split-bottom">
            <div className="dual-pane-header">
              <span className="dual-pane-title">{labels.lyrics}</span>
            </div>
            <div className="dual-split-scroll">
              <pre
                className="lyrics-block"
                dangerouslySetInnerHTML={{ __html: renderLyricsWithStageNotes(currentLyrics) }}
              />
            </div>
          </div>
        </div>
      )}

      {/* MODE 3: 2-Column Side-by-Side View (#3) */}
      {effectiveMode === 'columns' && (
        <div className="dual-columns-grid">
          <div className="dual-col-pane dual-col-lyrics">
            <div className="dual-pane-header">
              <span className="dual-pane-title">{labels.lyrics}</span>
            </div>
            <div
              className="dual-col-scroll"
              ref={colLeftRef}
              onScroll={() => handleSyncedScroll('left')}
            >
              <pre
                className="lyrics-block"
                dangerouslySetInnerHTML={{ __html: renderLyricsWithStageNotes(currentLyrics) }}
              />
            </div>
          </div>

          <div className="dual-col-pane dual-col-chords">
            <div className="dual-pane-header">
              <span className="dual-pane-title">{labels.chords}</span>
            </div>
            <div
              className="dual-col-scroll"
              ref={colRightRef}
              onScroll={() => handleSyncedScroll('right')}
            >
              <pre
                className="chords-block"
                style={chordStyle}
                dangerouslySetInnerHTML={{ __html: currentChords }}
              />
            </div>
          </div>
        </div>
      )}

      {/* MODE 4: Floating Current-Section Chord Bar (#4) */}
      {effectiveMode === 'floating' && (() => {
        const floatingBarNode = (
          <Glass
            variant="regular"
            ref={!isFloatingPinned ? floatingBarRef : undefined}
            className={`dual-floating-bar ${floatingExpanded ? 'is-expanded' : ''} ${isFloatingPinned ? 'is-pinned' : ''}`}
            data-no-swipe="true"
          >
            <button
              type="button"
              className="dual-floating-bar-trigger"
              onClick={() => {
                triggerHaptic('Light');
                setFloatingExpanded((prev) => !prev);
              }}
              aria-expanded={floatingExpanded}
            >
              <div className="dual-floating-bar-meta">
                <span
                  className="dual-sec-badge is-compact"
                  style={{ '--sec-accent': activeFloatingSection?.color }}
                >
                  {activeFloatingSection?.label || labels.chords}
                </span>
                {parsed.paired.length > 1 && (
                  <span className="dual-floating-counter">
                    {activeFloatingIdx + 1}/{parsed.paired.length}
                  </span>
                )}
              </div>
              <span className="dual-floating-toggle-pill">
                <span>{floatingExpanded ? labels.collapseChords : labels.expandChords}</span>
                <span className="dual-floating-chevron" aria-hidden="true">
                  {floatingExpanded ? '▴' : '▾'}
                </span>
              </span>
            </button>

            {!floatingExpanded ? (
              <div className="dual-floating-chords-preview">
                <pre
                  className="chords-block dual-floating-inline-chords"
                  style={chordStyle}
                  dangerouslySetInnerHTML={{ __html: floatingChordsHtml }}
                />
              </div>
            ) : (
              <div className="dual-floating-drawer">
                <pre
                  className="chords-block"
                  style={chordStyle}
                  dangerouslySetInnerHTML={{ __html: currentChords }}
                />
              </div>
            )}
          </Glass>
        );

        return (
          <div className="dual-floating-wrap">
            <div ref={floatingAnchorRef} className="dual-floating-anchor" aria-hidden="true" />
            {isFloatingPinned && typeof document !== 'undefined' ? (
              <>
                <div
                  className="dual-floating-spacer"
                  style={{ height: `${floatingBarHeight}px` }}
                  aria-hidden="true"
                />
                {createPortal(floatingBarNode, document.body)}
              </>
            ) : (
              floatingBarNode
            )}

            <div className="dual-floating-lyrics-list">
              {parsed.paired.map((sec, idx) => (
                <div
                  key={sec.id}
                  ref={(el) => {
                    floatingSectionRefs.current[idx] = el;
                  }}
                  data-sec-index={idx}
                  className={`dual-floating-sec ${idx === activeFloatingIdx ? 'is-current' : ''}`}
                >
                  {sec.label && (
                    <div className="dual-floating-sec-label" style={{ '--sec-accent': sec.color }}>
                      {sec.label}
                    </div>
                  )}
                  {sec.lyricsRaw ? (
                    <pre
                      className="lyrics-block"
                      dangerouslySetInnerHTML={{ __html: renderLyricsWithStageNotes(sec.lyricsRaw) }}
                    />
                  ) : sec.chordsHtml ? (
                    <pre
                      className="chords-block dual-floating-only-chords"
                      style={chordStyle}
                      dangerouslySetInnerHTML={{ __html: sec.chordsHtml }}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
