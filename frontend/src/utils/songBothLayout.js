// Smart section parser & adaptive layout selector for simultaneous Chords + Lyrics view

const SECTION_PATTERNS = [
  { type: 'prechorus', re: /^(?:pre[\s-]*chorus|նախակրկներգ|предприпев)\s*(\d*)\s*:?$/i },
  { type: 'chorus', re: /^(?:chorus|կրկներգ|կրկ\.?|припев|ch\.?)\s*(\d*)\s*:?$/i },
  { type: 'verse', re: /^(?:verse|տուն|куплет|v\.?|տ\.?)\s*(\d*)\s*:?$/i },
  { type: 'bridge', re: /^(?:bridge|կամուրջ|бридж|br\.?)\s*(\d*)\s*:?$/i },
  { type: 'intro', re: /^(?:intro|մուտք|նախերգանք|интро|вступление)\s*(\d*)\s*:?$/i },
  { type: 'outro', re: /^(?:outro|վերջաբան|ավարտ|аутро|кода|coda)\s*(\d*)\s*:?$/i },
  { type: 'interlude', re: /^(?:interlude|instrumental|solo|միջնանվագ|գործիքային|проигрыш|соло)\s*(\d*)\s*:?$/i },
  { type: 'tag', re: /^(?:tag|ending|թեգ|կրկնություն|тег)\s*(\d*)\s*:?$/i },
  { type: 'verse', re: /^(\d{1,2})\s*[.)։:]\s*$/ },
];

const SECTION_COLORS = {
  verse: '#3b82f6',
  chorus: '#ef4444',
  prechorus: '#f59e0b',
  bridge: '#a855f7',
  intro: '#06b6d4',
  outro: '#64748b',
  interlude: '#10b981',
  tag: '#ec4899',
  other: '#0ea5e9',
};

const stripTags = (html) => String(html || '').replace(/<[^>]*>/g, '').trim();

export function parseSectionHeader(rawLine) {
  const plain = stripTags(rawLine)
    .replace(/^[\[\(\{\s]+|[\]\)\}\s]+$/g, '')
    .trim();

  if (!plain || plain.length > 42) return null;
  // Don't treat a chord progression line like "Cm | Bb | Fm" as a header
  if (plain.includes('|') || plain.includes('—')) return null;

  for (const { type, re } of SECTION_PATTERNS) {
    const m = plain.match(re);
    if (m) {
      const num = (m[1] || '').trim();
      const key = num ? `${type}-${num}` : type;
      return {
        type,
        num,
        key,
        label: plain.replace(/:$/, ''),
        color: SECTION_COLORS[type] || SECTION_COLORS.other,
      };
    }
  }

  // Bracketed header like [Կրկներգ] or [Verse 2]
  if (/^\[[^\]]{2,30}\]$/.test(stripTags(rawLine).trim())) {
    const label = plain.replace(/:$/, '');
    return {
      type: 'other',
      num: '',
      key: `other-${label.toLowerCase()}`,
      label,
      color: SECTION_COLORS.other,
    };
  }

  return null;
}

export function splitIntoSections(content, { isHtml = false } = {}) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const sections = [];
  let current = null;
  let hasExplicitHeaders = false;

  const pushCurrent = () => {
    if (!current) return;
    const joined = current.lines.join('\n').trim();
    if (joined) {
      sections.push({
        type: current.type,
        key: current.key,
        label: current.label,
        color: current.color,
        body: joined,
      });
    }
    current = null;
  };

  for (const line of lines) {
    const header = parseSectionHeader(line);
    if (header) {
      hasExplicitHeaders = true;
      pushCurrent();
      current = { ...header, lines: [] };
      continue;
    }

    // Also detect inline numbered verse start in lyrics like "1. Իմ ապավեն..."
    if (!isHtml && !current) {
      const inlineNum = line.match(/^\s*(\d{1,2})\.\s+(.+)$/);
      if (inlineNum) {
        hasExplicitHeaders = true;
        current = {
          type: 'verse',
          num: inlineNum[1],
          key: `verse-${inlineNum[1]}`,
          label: `${inlineNum[1]}.`,
          color: SECTION_COLORS.verse,
          lines: [inlineNum[2]],
        };
        continue;
      }
    }

    if (!current) {
      if (stripTags(line) === '') continue;
      current = {
        type: 'other',
        key: `block-${sections.length + 1}`,
        label: '',
        color: SECTION_COLORS.other,
        lines: [line],
      };
    } else {
      // If no explicit headers exist, blank line splits paragraphs into clean blocks
      if (!hasExplicitHeaders && stripTags(line) === '') {
        pushCurrent();
      } else {
        current.lines.push(line);
      }
    }
  }

  pushCurrent();

  return { sections, hasExplicitHeaders };
}

export function buildPairedSections(chordsHtml, lyricsRaw) {
  const chordParsed = splitIntoSections(chordsHtml, { isHtml: true });
  const lyricParsed = splitIntoSections(lyricsRaw, { isHtml: false });

  const chordSections = chordParsed.sections;
  const lyricSections = lyricParsed.sections;

  const chordByKey = new Map();
  const chordByType = new Map();
  const usedChordIndexes = new Set();

  chordSections.forEach((sec, idx) => {
    if (!chordByKey.has(sec.key)) chordByKey.set(sec.key, { sec, idx });
    if (!chordByType.has(sec.type)) chordByType.set(sec.type, { sec, idx });
  });

  const paired = [];

  // Prepend intro/instrumental chord sections that appear before the first verse/chorus
  for (let i = 0; i < chordSections.length; i++) {
    const c = chordSections[i];
    if (c.type === 'intro') {
      paired.push({
        id: `intro-${i}`,
        type: c.type,
        label: c.label || 'Intro',
        color: c.color,
        chordsHtml: c.body,
        lyricsRaw: '',
      });
      usedChordIndexes.add(i);
    } else {
      break;
    }
  }

  let matchedCount = 0;

  lyricSections.forEach((lSec, idx) => {
    let match = chordByKey.get(lSec.key);
    if (!match && lSec.type !== 'other') {
      match = chordByType.get(lSec.type);
    }
    if (!match && chordSections[idx] && !usedChordIndexes.has(idx)) {
      match = { sec: chordSections[idx], idx };
    }

    if (match) {
      usedChordIndexes.add(match.idx);
      matchedCount += 1;
    }

    paired.push({
      id: `sec-${idx}-${lSec.key}`,
      type: lSec.type,
      label: lSec.label || match?.sec?.label || '',
      color: lSec.color || match?.sec?.color || SECTION_COLORS.other,
      chordsHtml: match?.sec?.body || '',
      lyricsRaw: lSec.body,
    });
  });

  // Append any remaining unmatched chord sections (e.g. Bridge, Outro, Solo)
  chordSections.forEach((cSec, idx) => {
    if (!usedChordIndexes.has(idx)) {
      paired.push({
        id: `chord-extra-${idx}`,
        type: cSec.type,
        label: cSec.label || '',
        color: cSec.color,
        chordsHtml: cSec.body,
        lyricsRaw: '',
      });
    }
  });

  const hasStructuredSections =
    (chordParsed.hasExplicitHeaders || lyricParsed.hasExplicitHeaders) &&
    matchedCount > 0 &&
    paired.length >= 1;

  return {
    paired,
    chordSections,
    lyricSections,
    hasStructuredSections,
  };
}

export function detectAdaptiveDualMode({ width, height, hasStructuredSections }) {
  // Tablet or Landscape phone -> Side-by-Side 2-Column view (#3)
  if (width >= 768 || (width >= 580 && width > height)) {
    return 'columns';
  }
  // Compact phone screen -> Floating Current-Section Chord Bar (#4)
  if (height <= 680 || width <= 375) {
    return hasStructuredSections ? 'floating' : 'split';
  }
  // Standard portrait phone -> Section-by-Section Cards (#1) or Sticky Split (#2)
  return hasStructuredSections ? 'cards' : 'split';
}
