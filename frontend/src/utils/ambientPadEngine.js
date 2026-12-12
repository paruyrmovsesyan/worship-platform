/**
 * Shared Singleton Ambient Worship Pad Engine (Web Audio API)
 * Persists across routes so musicians can start a pad in SongView or Worship Studio,
 * smoothly crossfade between keys (0.75s, zero clicks), and auto-follow song transposition.
 */

export const PAD_KEYS = [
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

export const PAD_TEXTURES = [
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

const ENHARMONIC_TO_PAD = {
  Db: 'C#',
  'D#': 'Eb',
  Gb: 'F#',
  'G#': 'Ab',
  'A#': 'Bb',
};

export function normalizePadKey(rawKey) {
  if (!rawKey) return null;
  const root = String(rawKey).trim().replace(/m(aj|in)?\d*$/i, '').replace(/\d+$/, '');
  const mapped = ENHARMONIC_TO_PAD[root] || root;
  return PAD_KEYS.some((k) => k.key === mapped) ? mapped : null;
}

class AmbientPadEngine {
  constructor() {
    this.ctx = null;
    this.activeVoice = null;
    this.state = {
      playing: false,
      key: 'G',
      texture: 'warm',
      volume: 0.4,
    };
    this.listeners = new Set();
  }

  getState() {
    return { ...this.state };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.getState());
    return () => this.listeners.delete(fn);
  }

  emit() {
    const snap = this.getState();
    this.listeners.forEach((fn) => {
      try { fn(snap); } catch { /* ignore */ }
    });
  }

  fadeOutVoice(voice, fadeSeconds = 0.65) {
    if (!this.ctx || !voice) return;
    const now = this.ctx.currentTime;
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
  }

  start(rawKey = this.state.key, textureId = this.state.texture) {
    const key = normalizePadKey(rawKey) || this.state.key || 'G';
    const entry = PAD_KEYS.find((k) => k.key === key) || PAD_KEYS[7];
    const preset = PAD_TEXTURES.find((p) => p.id === textureId) || PAD_TEXTURES[0];
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (this.activeVoice) {
      this.fadeOutVoice(this.activeVoice, 0.75);
    }

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = preset.cutoff;
    filter.Q.value = 0.65;

    const masterGain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(Math.max(0.04, this.state.volume * 0.45), now + 0.8);

    filter.connect(masterGain);
    masterGain.connect(this.ctx.destination);

    const nodes = preset.ratios.map((ratio, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = preset.types[idx] || 'sine';
      osc.frequency.value = entry.freq * ratio;
      gain.gain.value = preset.gains[idx] ?? 0.16;
      osc.connect(gain);
      gain.connect(filter);
      osc.start(now);
      return osc;
    });

    this.activeVoice = { masterGain, filter, nodes };
    this.state = { ...this.state, playing: true, key: entry.key, texture: preset.id };
    this.emit();
  }

  stop() {
    this.fadeOutVoice(this.activeVoice, 0.65);
    this.activeVoice = null;
    this.state = { ...this.state, playing: false };
    this.emit();
  }

  toggle(rawKey) {
    const key = normalizePadKey(rawKey) || this.state.key;
    if (this.state.playing && this.state.key === key) {
      this.stop();
    } else {
      this.start(key, this.state.texture);
    }
  }

  setKey(rawKey) {
    const key = normalizePadKey(rawKey);
    if (!key) return;
    if (this.state.playing) {
      if (this.state.key !== key) this.start(key, this.state.texture);
    } else {
      this.state = { ...this.state, key };
      this.emit();
    }
  }

  setTexture(textureId) {
    if (this.state.playing) {
      this.start(this.state.key, textureId);
    } else {
      this.state = { ...this.state, texture: textureId };
      this.emit();
    }
  }

  setVolume(vol) {
    const clamped = Math.max(0.05, Math.min(1, Number(vol) || 0.4));
    this.state = { ...this.state, volume: clamped };
    if (this.state.playing && this.ctx && this.activeVoice?.masterGain) {
      try {
        this.activeVoice.masterGain.gain.setTargetAtTime(Math.max(0.02, clamped * 0.45), this.ctx.currentTime, 0.08);
      } catch { /* ignore */ }
    }
    this.emit();
  }
}

export const ambientPadEngine = new AmbientPadEngine();
