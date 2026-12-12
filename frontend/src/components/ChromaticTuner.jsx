import { useEffect, useRef, useState, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { triggerHaptic } from '../utils/nativeFeatures';
import './ChromaticTuner.css';

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const GUITAR_STRINGS = [
  { label: 'E2', freq: 82.41 },
  { label: 'A2', freq: 110.0 },
  { label: 'D3', freq: 146.83 },
  { label: 'G3', freq: 196.0 },
  { label: 'B3', freq: 246.94 },
  { label: 'E4', freq: 329.63 },
];

// Autocorrelation pitch detector (accurate 65Hz – 1100Hz for guitar, bass, ukulele, vocals)
function autoCorrelate(buf, sampleRate) {
  let rms = 0;
  for (let i = 0; i < buf.length; i += 1) {
    rms += buf[i] * buf[i];
  }
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.012) return -1;

  let r1 = 0;
  let r2 = buf.length - 1;
  const threshold = 0.2;
  for (let i = 0; i < buf.length / 2; i += 1) {
    if (Math.abs(buf[i]) < threshold) {
      r1 = i;
      break;
    }
  }
  for (let i = 1; i < buf.length / 2; i += 1) {
    if (Math.abs(buf[buf.length - i]) < threshold) {
      r2 = buf.length - i;
      break;
    }
  }

  const trimmed = buf.slice(r1, r2);
  const size = trimmed.length;
  if (size < 32) return -1;

  const c = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    let sum = 0;
    for (let j = 0; j < size - i; j += 1) {
      sum += trimmed[j] * trimmed[j + i];
    }
    c[i] = sum;
  }

  let d = 0;
  while (d + 1 < size && c[d] > c[d + 1]) d += 1;

  let maxVal = -1;
  let maxPos = -1;
  for (let i = d; i < size; i += 1) {
    if (c[i] > maxVal) {
      maxVal = c[i];
      maxPos = i;
    }
  }
  if (maxPos <= 0) return -1;

  let t0 = maxPos;
  if (maxPos > 0 && maxPos + 1 < size) {
    const x1 = c[maxPos - 1];
    const x2 = c[maxPos];
    const x3 = c[maxPos + 1];
    const a = (x1 + x3 - 2 * x2) / 2;
    const b = (x3 - x1) / 2;
    if (a) t0 = maxPos - b / (2 * a);
  }

  const freq = sampleRate / t0;
  if (freq < 65 || freq > 1100) return -1;
  return freq;
}

function frequencyToNote(freq) {
  const midi = 69 + 12 * Math.log2(freq / 440);
  const rounded = Math.round(midi);
  const cents = Math.round((midi - rounded) * 100);
  const noteName = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return { noteName, octave, cents, freq };
}

export default function ChromaticTuner() {
  const { language } = useLanguage();
  const [starting, setStarting] = useState(false);
  const [listening, setListening] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [reading, setReading] = useState(null);
  const [activeTone, setActiveTone] = useState(null);

  const audioRef = useRef({ ctx: null, stream: null, raf: null, analyser: null, buf: null });
  const requestRef = useRef(null);
  const toneRef = useRef({ ctx: null, osc: null, gain: null });

  const stopListening = useCallback(() => {
    requestRef.current = null;
    const st = audioRef.current;
    if (st.raf) window.cancelAnimationFrame(st.raf);
    st.stream?.getTracks?.().forEach((t) => t.stop());
    st.ctx?.close().catch(() => {});
    audioRef.current = { ctx: null, stream: null, raf: null, analyser: null, buf: null };
    setStarting(false);
    setListening(false);
    setReading(null);
  }, []);

  const startListening = useCallback(async () => {
    if (requestRef.current || audioRef.current.stream) return;
    const request = {};
    requestRef.current = request;
    setStarting(true);
    setErrorMsg('');
    let stream;
    let ctx;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg(language === 'ru' ? 'Микрофон недоступен в этом браузере' : language === 'en' ? 'Microphone unavailable' : 'Միկրոֆոնը հասանելի չէ');
        return;
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false },
      });
      if (requestRef.current !== request) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);

      audioRef.current = { ctx, stream, analyser, buf, raf: null };
      setListening(true);

      let lastUi = 0;
      let lastSignal = 0;
      const tick = (ts) => {
        if (!audioRef.current.analyser) return;
        audioRef.current.analyser.getFloatTimeDomainData(audioRef.current.buf);
        if (ts - lastUi > 65) {
          lastUi = ts;
          const freq = autoCorrelate(audioRef.current.buf, ctx.sampleRate);
          if (freq > 0) {
            lastSignal = ts;
            setReading(frequencyToNote(freq));
          } else if (ts - lastSignal > 300) {
            setReading(null);
          }
        }
        audioRef.current.raf = window.requestAnimationFrame(tick);
      };
      audioRef.current.raf = window.requestAnimationFrame(tick);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      ctx?.close().catch(() => {});
      if (requestRef.current !== request) return;
      setErrorMsg(
        language === 'ru'
          ? 'Нет доступа к микрофону'
          : language === 'en'
            ? 'Microphone permission denied'
            : 'Միկրոֆոնի թույլտվությունը մերժված է',
      );
      stopListening();
    } finally {
      if (requestRef.current === request) {
        requestRef.current = null;
        setStarting(false);
      }
    }
  }, [language, stopListening]);

  // Play a clean reference guitar string tone (1.8s smooth decay)
  const playReferenceTone = useCallback((str) => {
    triggerHaptic('light');
    try {
      toneRef.current.osc?.stop?.();
    } catch { /* ignore */ }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    let ctx = toneRef.current.ctx;
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioCtx();
      toneRef.current.ctx = ctx;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(str.freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1.85);
    toneRef.current = { ctx, osc, gain };
    setActiveTone(str.label);
    window.setTimeout(() => {
      setActiveTone((cur) => (cur === str.label ? null : cur));
    }, 1750);
  }, []);

  useEffect(() => () => {
    stopListening();
    try { toneRef.current.osc?.stop?.(); toneRef.current.ctx?.close?.(); } catch { /* ignore */ }
  }, [stopListening]);

  const cents = reading?.cents ?? 0;
  const clampedCents = Math.max(-50, Math.min(50, cents));
  const isInTune = Boolean(reading) && Math.abs(cents) <= 4;
  const needleLeft = `${50 + clampedCents}%`;

  return (
    <div className={`ct-root ${isInTune ? 'is-in-tune' : ''}`}>
      <div className="ct-top">
        <div className="ct-readout">
          <div className="ct-note">
            {reading ? (
              <>
                <span>{reading.noteName}</span>
                <sub>{reading.octave}</sub>
              </>
            ) : (
              <span className="ct-note-idle">—</span>
            )}
          </div>
          <div className="ct-meta">
            <span>{reading ? `${reading.freq.toFixed(1)} Hz` : 'A4 = 440 Hz'}</span>
            {reading && (
              <strong className={isInTune ? 'is-ok' : ''}>
                {isInTune
                  ? (language === 'ru' ? 'Точно' : language === 'en' ? 'In Tune' : 'Ճիշտ է')
                  : `${cents > 0 ? `+${cents}` : cents}¢`}
              </strong>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={starting}
          className={`wsh-primary-btn ${listening ? 'is-stop' : ''}`}
          onClick={() => {
            triggerHaptic('medium');
            if (listening) stopListening();
            else startListening();
          }}
        >
          {listening
            ? (language === 'ru' ? '⏹ Стоп' : language === 'en' ? '⏹ Stop' : '⏹ Կանգնեցնել')
            : (language === 'ru' ? '🎙 Вкл. тюнер' : language === 'en' ? '🎙 Start Tuner' : '🎙 Միացնել')}
        </button>
      </div>

      {/* Cents Needle Gauge */}
      <div className="ct-gauge" aria-hidden="true">
        <div className="ct-gauge-center" />
        <div className={`ct-gauge-needle ${isInTune ? 'is-ok' : ''}`} style={{ left: needleLeft }} />
      </div>
      <div className="ct-gauge-labels">
        <span>−50¢</span>
        <span>0</span>
        <span>+50¢</span>
      </div>

      {errorMsg && <div className="ct-error">{errorMsg}</div>}

      {/* 6 Standard Guitar Reference Pitch Strings */}
      <div className="ct-strings-row">
        {GUITAR_STRINGS.map((str) => (
          <button
            key={str.label}
            type="button"
            className={`ct-string-btn ${activeTone === str.label ? 'is-ringing' : ''}`}
            onClick={() => playReferenceTone(str)}
            title={`${str.label} (${str.freq} Hz)`}
          >
            {str.label}
          </button>
        ))}
      </div>
    </div>
  );
}
