// Brine and Brass — synthesized pinball audio. Web Audio only, no generated assets.
//
// createAudio(feel) builds nothing at import: the AudioContext is created lazily in
// unlock(), which the client calls from the first user gesture. Before that (or where
// Web Audio is missing) every method is a safe no-op, so Node harnesses can import and
// poke this module without a browser.
//
// Signal flow:
//   sfx   -> sfxBus   (-10 dB * feel.sfxVolume) --------------------------+
//   music -> musicBus (-19 dB * feel.musicVolume) -> mood filter -> duck -> gate -> master
//   master (headroom gain) -> DynamicsCompressor -> speakers
//
// All tuning comes from the live CONFIG.feel object passed in (volume changes in the
// F2 panel are read on every call). Sound pitch gets +/-5% random variation so stacked
// hits do not phase-lock; identical names are rate-limited and simultaneous voices capped.

import { CONFIG } from './config.js';

const SOUND_NAMES = [
  'flipUp', 'flipDown', 'flipperHit', 'wall', 'rubber', 'bumper', 'sling',
  'drop', 'dropBank', 'spinner', 'rollover', 'laneSet', 'laneChange',
  'rampEnter', 'rampMade', 'rampFail', 'sinkEnter', 'sinkEject', 'launch',
  'drain', 'ballSave', 'nudge', 'tiltWarn', 'tilt', 'diveStart', 'diveProgress',
  'diveComplete', 'diveFail', 'rankUp', 'harbourMaster', 'gameOver',
  'bonusTick', 'uiMove', 'uiSelect', 'start',
];

const MASTER_GAIN = 0.75;          // pre-compressor headroom (true peak stays below -3 dBFS)
const SFX_DB = -10;                // sfx bus level before feel.sfxVolume
const MUSIC_DB = -19;              // music bus level before feel.musicVolume
const RATE_LIMIT = 0.04;           // same name at most ~25 times per second
const MAX_VOICES = 24;             // simultaneous SFX calls
const MAX_RATE = 2600;             // px/s; normalises hit speeds

const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const dbToGain = (db) => Math.pow(10, db / 20);
const mtof = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

export function createAudio(feel) {
  const F = feel && typeof feel === 'object' ? feel : CONFIG.feel;

  // ---- Web Audio graph (all created in unlock) ------------------------------
  let ctx = null;
  let master = null;
  let compressor = null;
  let sfxBus = null;
  let voiceBus = null;   // default bus for voices; play() points it at a per-call panner
  let musicBus = null;
  let moodFilter = null;
  let duck = null;
  let musicGate = null;
  let noiseBuffer = null;
  let lastSfxVolume = -1;

  let muted = false;
  let mood = 'calm';

  // ---- SFX bookkeeping ------------------------------------------------------
  const lastPlay = new Map();
  const voiceEnds = [];
  let spinnerLevel = 0;
  let spinnerLast = -10;

  // ---- Music scheduler state ------------------------------------------------
  let musicOn = false;
  let musicTimer = null;
  let musicStep = 0;
  let nextNoteTime = 0;
  let chargeVoice = null;

  const MUSIC_BPM = 110;             // dotted-quarter pulse (6/8 feel)
  const STEP_DUR = (60 / MUSIC_BPM) * 2 / 6; // one eighth note of a 6/8 bar
  const LOOKAHEAD = 0.15;            // seconds of notes scheduled ahead
  const TICK_MS = 25;                // look-ahead timer period
  const STEPS_PER_BAR = 6;
  const BARS = 16;
  const TOTAL_STEPS = STEPS_PER_BAR * BARS;

  // 16-bar D-minor sea shanty. bass = [root, fifth, octave pickup];
  // chord = triad MIDI notes (plucked on the off-beats).
  const PROG = [
    { bass: [38, 45, 50], chord: [57, 62, 65] }, // Dm
    { bass: [38, 45, 50], chord: [57, 62, 65] }, // Dm
    { bass: [34, 41, 46], chord: [58, 62, 65] }, // Bb
    { bass: [36, 43, 48], chord: [55, 60, 64] }, // C
    { bass: [38, 45, 50], chord: [57, 62, 65] }, // Dm
    { bass: [41, 48, 53], chord: [57, 60, 65] }, // F
    { bass: [43, 50, 55], chord: [55, 58, 62] }, // Gm
    { bass: [45, 40, 52], chord: [57, 61, 64] }, // A
    { bass: [38, 45, 50], chord: [57, 62, 65] }, // Dm
    { bass: [34, 41, 46], chord: [58, 62, 65] }, // Bb
    { bass: [41, 48, 53], chord: [57, 60, 65] }, // F
    { bass: [36, 43, 48], chord: [55, 60, 64] }, // C
    { bass: [43, 46, 50], chord: [55, 58, 62] }, // Gm
    { bass: [45, 40, 52], chord: [57, 61, 64] }, // A
    { bass: [38, 45, 50], chord: [57, 62, 65] }, // Dm
    { bass: [45, 40, 52], chord: [57, 61, 64] }, // A (turnaround)
  ];

  // ---------------------------------------------------------------------------
  // Context plumbing
  // ---------------------------------------------------------------------------

  function getAudioContextCtor() {
    if (typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) return AC;
    }
    if (typeof globalThis !== 'undefined') {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (AC) return AC;
    }
    return null;
  }

  function makeNoiseBuffer(c) {
    const len = Math.max(1, Math.floor(c.sampleRate * 1.5));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function unlock() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        try {
          const p = ctx.resume();
          if (p && p.catch) p.catch(() => {});
        } catch { /* a resumed context is best effort */ }
      }
      return;
    }

    const AC = getAudioContextCtor();
    if (!AC) return;

    let c = null;
    try {
      c = new AC({ latencyHint: 'interactive' });
    } catch {
      try { c = new AC(); } catch { return; }
    }

    try {
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 10;
      comp.ratio.value = 12;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;

      const m = c.createGain();
      m.gain.value = muted ? 0.0001 : MASTER_GAIN;
      m.connect(comp);
      comp.connect(c.destination);

      const sfx = c.createGain();
      lastSfxVolume = -1;
      sfx.gain.value = dbToGain(SFX_DB) * clamp01(F.sfxVolume == null ? 0.9 : F.sfxVolume);
      sfx.connect(m);

      const mus = c.createGain();
      mus.gain.value = dbToGain(MUSIC_DB) * clamp01(F.musicVolume == null ? 0.5 : F.musicVolume);

      const mf = c.createBiquadFilter();
      mf.type = 'lowpass';
      mf.frequency.value = moodFrequency(mood);
      mf.Q.value = mood === 'danger' ? 1.4 : 0.5;

      const dk = c.createGain();
      dk.gain.value = 1;

      const gate = c.createGain();
      gate.gain.value = 1;

      mus.connect(mf);
      mf.connect(dk);
      dk.connect(gate);
      gate.connect(m);

      ctx = c;
      compressor = comp;
      master = m;
      sfxBus = sfx;
      voiceBus = sfx;
      musicBus = mus;
      moodFilter = mf;
      duck = dk;
      musicGate = gate;
      noiseBuffer = makeNoiseBuffer(c);

      if (c.state === 'suspended') {
        try {
          const p = c.resume();
          if (p && p.catch) p.catch(() => {});
        } catch { /* best effort */ }
      }

      if (musicOn && !muted) beginMusicClock();
    } catch {
      try { if (c && c.close) c.close(); } catch { /* ignore */ }
      ctx = null;
      compressor = null;
      master = null;
      sfxBus = null;
      voiceBus = null;
      musicBus = null;
      moodFilter = null;
      duck = null;
      musicGate = null;
      noiseBuffer = null;
    }
  }

  function setMuted(next) {
    muted = !!next;
    if (muted) stopCharge();
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    holdParam(master.gain, t);
    try {
      master.gain.linearRampToValueAtTime(muted ? 0.0001 : MASTER_GAIN, t + 0.04);
    } catch {
      master.gain.value = muted ? 0.0001 : MASTER_GAIN;
    }
    // Muting parks the music clock: no notes are scheduled while silent.
    if (muted) {
      if (musicTimer != null) {
        clearTimeout(musicTimer);
        musicTimer = null;
      }
    } else if (musicOn) {
      beginMusicClock();
    }
  }

  function holdParam(param, t) {
    try {
      if (param.cancelAndHoldAtTime) {
        param.cancelAndHoldAtTime(t);
      } else {
        param.cancelScheduledValues(t);
        param.setValueAtTime(param.value, t);
      }
    } catch {
      try { param.cancelScheduledValues(t); } catch { /* ignore */ }
    }
  }

  function refreshSfxVolume() {
    if (!sfxBus) return;
    const v = clamp01(F.sfxVolume == null ? 0.9 : F.sfxVolume);
    if (Math.abs(v - lastSfxVolume) < 0.001) return;
    lastSfxVolume = v;
    try { sfxBus.gain.setTargetAtTime(dbToGain(SFX_DB) * v, ctx.currentTime, 0.04); } catch { /* ignore */ }
  }

  function refreshMusicVolume() {
    if (!musicBus) return;
    const v = clamp01(F.musicVolume == null ? 0.5 : F.musicVolume);
    const target = dbToGain(MUSIC_DB) * v;
    try {
      if (Math.abs(musicBus.gain.value - target) > 0.0005) {
        musicBus.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
      }
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // Low-level voices: every sound is filtered noise + resonant oscillator bodies.
  // ---------------------------------------------------------------------------

  function oscVoice(t, spec) {
    if (!ctx || !spec) return null;
    const {
      type = 'sine', freq = 440, freqEnd = null, dur = 0.2, peak = 0.3,
      attack = 0.004, hold = 0, detune = 0, pan = 0, bus = voiceBus,
      filter = null, filterFreq = 1200, filterEnd = null, q = 1, glide = 'exp',
    } = spec;
    if (!bus) return null;

    const d = Math.max(0.02, dur);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(10, freq), t);
    if (freqEnd != null) {
      const endT = t + Math.max(0.02, d * 0.9);
      const fe = Math.max(10, freqEnd);
      if (glide === 'exp') o.frequency.exponentialRampToValueAtTime(fe, endT);
      else o.frequency.linearRampToValueAtTime(fe, endT);
    }
    if (detune) o.detune.setValueAtTime(detune, t);

    let node = o;
    if (filter) {
      const bq = ctx.createBiquadFilter();
      bq.type = filter;
      bq.frequency.setValueAtTime(Math.max(20, filterFreq), t);
      if (filterEnd != null) {
        bq.frequency.exponentialRampToValueAtTime(Math.max(20, filterEnd), t + Math.max(0.02, d * 0.9));
      }
      bq.Q.value = q;
      o.connect(bq);
      node = bq;
    }

    const g = ctx.createGain();
    const pk = Math.max(0.0002, peak);
    const a = Math.min(Math.max(0.001, attack), d * 0.3);
    const end = t + d;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(pk, t + a);
    if (hold > 0) {
      const holdEnd = Math.min(end - 0.02, t + a + hold);
      if (holdEnd > t + a + 0.002) g.gain.setValueAtTime(pk, holdEnd);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, end);

    node.connect(g);
    let tail = g;
    if (pan && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(pn);
      tail = pn;
    }
    tail.connect(bus);
    o.start(t);
    o.stop(end + 0.03);
    o.onended = () => {
      try {
        o.disconnect();
        if (node !== o) node.disconnect();
        g.disconnect();
        if (tail !== g) tail.disconnect();
      } catch { /* already gone */ }
    };
    return { source: o };
  }

  function noiseVoice(t, spec) {
    if (!ctx || !noiseBuffer || !spec) return null;
    const {
      dur = 0.1, peak = 0.4, filter = 'bandpass', freq = 1200, freqEnd = null,
      q = 1, attack = 0.002, hold = 0, pan = 0, bus = voiceBus, rate = 1,
    } = spec;
    if (!bus) return null;

    const d = Math.max(0.02, dur);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    if (rate !== 1) src.playbackRate.value = rate;

    const bq = ctx.createBiquadFilter();
    bq.type = filter;
    bq.frequency.setValueAtTime(Math.max(20, freq), t);
    if (freqEnd != null) {
      bq.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + Math.max(0.02, d * 0.9));
    }
    bq.Q.value = q;

    const g = ctx.createGain();
    const pk = Math.max(0.0002, peak);
    const a = Math.min(Math.max(0.001, attack), d * 0.3);
    const end = t + d;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(pk, t + a);
    if (hold > 0) {
      const holdEnd = Math.min(end - 0.02, t + a + hold);
      if (holdEnd > t + a + 0.002) g.gain.setValueAtTime(pk, holdEnd);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, end);

    src.connect(bq);
    bq.connect(g);
    let tail = g;
    if (pan && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(pn);
      tail = pn;
    }
    tail.connect(bus);

    const maxOffset = Math.max(0, noiseBuffer.duration - d - 0.05);
    src.start(t, Math.random() * maxOffset);
    src.stop(end + 0.02);
    src.onended = () => {
      try {
        src.disconnect();
        bq.disconnect();
        g.disconnect();
        if (tail !== g) tail.disconnect();
      } catch { /* already gone */ }
    };
    return { source: src };
  }

  function bellVoice(t, freq, opts = {}) {
    const { dur = 0.9, peak = 0.22, pan = 0, bus = voiceBus } = opts;
    const partials = [1, 2.01, 2.98];
    for (let i = 0; i < partials.length; i++) {
      oscVoice(t, {
        type: 'sine',
        freq: freq * partials[i],
        dur: dur / (1 + i * 0.55),
        peak: peak / (1 + i * 1.6),
        attack: 0.003,
        pan,
        bus,
      });
    }
  }

  function speedNorm(s) {
    const v = Number.isFinite(s) ? s : 900;
    return Math.sqrt(clamp01(v / MAX_RATE));
  }

  // ---------------------------------------------------------------------------
  // The sound bank. Every entry is scheduled at time t; p is the +/-5% pitch factor.
  // ---------------------------------------------------------------------------

  const SOUNDS = {
    // Solenoid clack: sharp noise edge plus a low coil thump.
    flipUp(t, o, p) {
      noiseVoice(t, { dur: 0.028, peak: 0.5, filter: 'bandpass', freq: 2600 * p, q: 1.2 });
      noiseVoice(t, { dur: 0.018, peak: 0.32, filter: 'highpass', freq: 4200 * p });
      oscVoice(t, { type: 'sine', freq: 96 * p, freqEnd: 48 * p, dur: 0.13, peak: 0.72 });
      oscVoice(t, { type: 'triangle', freq: 1750 * p, dur: 0.035, peak: 0.18, filter: 'bandpass', filterFreq: 1750 * p, q: 3 });
    },

    // Softer return: no high click, just a padded knock.
    flipDown(t, o, p) {
      noiseVoice(t, { dur: 0.035, peak: 0.22, filter: 'lowpass', freq: 950 * p });
      oscVoice(t, { type: 'sine', freq: 78 * p, freqEnd: 42 * p, dur: 0.11, peak: 0.4 });
    },

    // Ball on the flipper rubber: gain and brightness follow the impact speed.
    flipperHit(t, o, p) {
      const v = speedNorm(o && o.speed);
      const peak = 0.1 + 0.55 * v;
      noiseVoice(t, { dur: 0.05, peak: peak * 0.8, filter: 'bandpass', freq: (600 + 900 * v) * p, q: 1.4 });
      oscVoice(t, { type: 'sine', freq: (170 + 60 * v) * p, freqEnd: 70 * p, dur: 0.09 + 0.05 * v, peak });
      oscVoice(t, { type: 'triangle', freq: 320 * p, freqEnd: 240 * p, dur: 0.07, peak: peak * 0.4, filter: 'lowpass', filterFreq: 1200 });
    },

    // Wooden rail knock.
    wall(t, o, p) {
      const v = speedNorm(o && o.speed);
      const peak = 0.05 + 0.5 * v;
      noiseVoice(t, { dur: 0.03, peak: peak * 0.9, filter: 'lowpass', freq: (1300 + 900 * v) * p, q: 0.8 });
      oscVoice(t, { type: 'sine', freq: (220 + 40 * v) * p, freqEnd: 95 * p, dur: 0.075 + 0.03 * v, peak });
    },

    // Rubber post: softer body, a small upward "boing".
    rubber(t, o, p) {
      const v = speedNorm(o && o.speed);
      const peak = 0.06 + 0.5 * v;
      noiseVoice(t, { dur: 0.055, peak: peak * 0.55, filter: 'bandpass', freq: (420 + 260 * v) * p, q: 2.4 });
      oscVoice(t, { type: 'sine', freq: (300 + 40 * v) * p, freqEnd: 150 * p, dur: 0.14, peak: peak * 0.9 });
      oscVoice(t + 0.015, { type: 'triangle', freq: 190 * p, freqEnd: 240 * p, dur: 0.1, peak: peak * 0.25 });
    },

    // Pop bumper: loud low thunk under detuned bell partials.
    bumper(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 120 * p, freqEnd: 58 * p, dur: 0.18, peak: 0.85 });
      noiseVoice(t, { dur: 0.06, peak: 0.3, filter: 'bandpass', freq: 900 * p, q: 0.9 });
      oscVoice(t, { type: 'triangle', freq: 659.25 * p, dur: 0.32, peak: 0.28, detune: -7 });
      oscVoice(t, { type: 'triangle', freq: 659.25 * p, dur: 0.34, peak: 0.24, detune: 8 });
      oscVoice(t, { type: 'sine', freq: 987.77 * p, dur: 0.22, peak: 0.18 });
      oscVoice(t, { type: 'sine', freq: 1318.5 * p, dur: 0.16, peak: 0.12 });
    },

    // Slingshot: a snappy high crack with a short body.
    sling(t, o, p) {
      noiseVoice(t, { dur: 0.018, peak: 0.8, filter: 'highpass', freq: 2200 * p });
      noiseVoice(t, { dur: 0.05, peak: 0.45, filter: 'bandpass', freq: 1200 * p, q: 1.5 });
      oscVoice(t, { type: 'triangle', freq: 260 * p, freqEnd: 90 * p, dur: 0.09, peak: 0.55 });
      oscVoice(t, { type: 'square', freq: 1100 * p, freqEnd: 700 * p, dur: 0.03, peak: 0.12, filter: 'lowpass', filterFreq: 3000 });
    },

    // Drop target: metallic clank, inharmonic partials over a small thud.
    drop(t, o, p) {
      noiseVoice(t, { dur: 0.05, peak: 0.5, filter: 'bandpass', freq: 2400 * p, q: 6 });
      oscVoice(t, { type: 'triangle', freq: 523.25 * p, dur: 0.2, peak: 0.22, detune: -6, filter: 'bandpass', filterFreq: 1200 });
      oscVoice(t, { type: 'triangle', freq: 780 * p, dur: 0.18, peak: 0.18, detune: 9 });
      oscVoice(t, { type: 'sine', freq: 1300 * p, dur: 0.12, peak: 0.12 });
      oscVoice(t, { type: 'sine', freq: 105 * p, freqEnd: 60 * p, dur: 0.14, peak: 0.5 });
    },

    // Whole bank: three rising bells over a low deck thump.
    dropBank(t, o, p) {
      const notes = [783.99, 987.77, 1174.66];
      notes.forEach((f, i) => bellVoice(t + i * 0.075, f * p, { dur: 0.75, peak: 0.2, pan: -0.15 + i * 0.15 }));
      oscVoice(t, { type: 'sine', freq: 110 * p, freqEnd: 65 * p, dur: 0.15, peak: 0.4 });
    },

    // Ratchet click; repeated spins climb slightly in pitch.
    spinner(t, o, p) {
      if (t - spinnerLast > 0.25) spinnerLevel = 0;
      else spinnerLevel = Math.min(spinnerLevel + 1, 10);
      spinnerLast = t;
      const f = (2400 + spinnerLevel * 140) * p;
      noiseVoice(t, { dur: 0.014, peak: 0.45, filter: 'bandpass', freq: f, q: 3.5 });
      oscVoice(t, { type: 'square', freq: f * 0.55, dur: 0.018, peak: 0.1, filter: 'lowpass', filterFreq: 4000 });
    },

    // Soft lane ding.
    rollover(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 1318.5 * p, dur: 0.3, peak: 0.18 });
      oscVoice(t, { type: 'sine', freq: 2637 * p, dur: 0.12, peak: 0.06 });
      noiseVoice(t, { dur: 0.012, peak: 0.12, filter: 'highpass', freq: 5000 });
    },

    // UI-ish lane tick.
    laneChange(t, o, p) {
      noiseVoice(t, { dur: 0.02, peak: 0.16, filter: 'bandpass', freq: 1800 * p, q: 2 });
      oscVoice(t, { type: 'triangle', freq: 700 * p, dur: 0.045, peak: 0.16 });
    },

    // Three lanes complete: rising arpeggio and a final bell.
    laneSet(t, o, p) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        oscVoice(t + i * 0.06, {
          type: 'triangle', freq: f * p, dur: 0.28, peak: 0.18,
          filter: 'lowpass', filterFreq: 4200,
        });
      });
      bellVoice(t + 0.24, 1046.5 * p, { dur: 0.8, peak: 0.16 });
      oscVoice(t, { type: 'sine', freq: 130.81 * p, dur: 0.18, peak: 0.25 });
    },

    // Ramp mouth: airy rising whoosh.
    rampEnter(t, o, p) {
      noiseVoice(t, {
        dur: 0.38, peak: 0.28, filter: 'bandpass', freq: 380 * p,
        freqEnd: 2800 * p, q: 1.1, attack: 0.06,
      });
      oscVoice(t, { type: 'sine', freq: 200 * p, freqEnd: 860 * p, dur: 0.32, peak: 0.14, attack: 0.05 });
    },

    // Ramp completed: bright bell chord plus a deck thump.
    rampMade(t, o, p) {
      const notes = [1046.5, 1318.5, 1568];
      notes.forEach((f, i) => bellVoice(t + i * 0.012, f * p, { dur: 1.0, peak: 0.22, pan: -0.2 + i * 0.2 }));
      oscVoice(t, { type: 'sine', freq: 130.81 * p, freqEnd: 65 * p, dur: 0.2, peak: 0.45 });
      noiseVoice(t, { dur: 0.12, peak: 0.12, filter: 'highpass', freq: 6000 * p });
    },

    // Ramp rejected: descending blip.
    rampFail(t, o, p) {
      oscVoice(t, { type: 'triangle', freq: 520 * p, freqEnd: 210 * p, dur: 0.2, peak: 0.28, filter: 'lowpass', filterFreq: 1800 });
      oscVoice(t + 0.06, { type: 'sine', freq: 300 * p, freqEnd: 140 * p, dur: 0.14, peak: 0.16 });
      noiseVoice(t, { dur: 0.08, peak: 0.1, filter: 'lowpass', freq: 700 * p });
    },

    // Diving Bell: deep gulp with a narrow bubbling sweep.
    sinkEnter(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 190 * p, freqEnd: 52 * p, dur: 0.55, peak: 0.5, attack: 0.01 });
      noiseVoice(t, {
        dur: 0.5, peak: 0.22, filter: 'bandpass', freq: 520 * p,
        freqEnd: 140 * p, q: 6, attack: 0.02,
      });
      [0.12, 0.2, 0.3, 0.4].forEach((dt, i) => {
        oscVoice(t + dt, {
          type: 'sine', freq: (360 + i * 120) * p,
          freqEnd: (520 + i * 140) * p, dur: 0.05, peak: 0.08,
        });
      });
    },

    // Bell fires the ball back out: compressed air.
    sinkEject(t, o, p) {
      noiseVoice(t, {
        dur: 0.3, peak: 0.55, filter: 'bandpass', freq: 500 * p,
        freqEnd: 2600 * p, q: 0.8, attack: 0.008,
      });
      noiseVoice(t, { dur: 0.12, peak: 0.3, filter: 'highpass', freq: 2200 * p, attack: 0.003 });
      oscVoice(t, { type: 'sine', freq: 120 * p, freqEnd: 55 * p, dur: 0.16, peak: 0.45 });
      oscVoice(t, { type: 'triangle', freq: 340 * p, freqEnd: 720 * p, dur: 0.18, peak: 0.14 });
    },

    // Plunger release: spring twang and a whoosh scaled by charge.
    launch(t, o, p) {
      const pw = clamp01(o && Number.isFinite(o.power) ? o.power : 1);
      const peak = 0.35 + 0.55 * pw;
      oscVoice(t, { type: 'triangle', freq: 120 * p, freqEnd: 46 * p, dur: 0.22, peak: 0.55 * peak });
      noiseVoice(t, { dur: 0.05, peak: 0.25 * peak, filter: 'bandpass', freq: 900 * p, q: 1 });
      noiseVoice(t + 0.02, {
        dur: 0.42, peak: 0.28 * peak, filter: 'bandpass', freq: 320 * p,
        freqEnd: 2200 * p, q: 1.2, attack: 0.03,
      });
      oscVoice(t + 0.02, {
        type: 'sine', freq: 160 * p, freqEnd: 900 * p,
        dur: 0.38, peak: 0.12 + 0.12 * pw, attack: 0.03,
      });
      oscVoice(t, {
        type: 'sawtooth', freq: 300 * p, freqEnd: 700 * p, dur: 0.12,
        peak: 0.08 + 0.1 * pw, filter: 'lowpass', filterFreq: 2200,
      });
    },

    // Drain: falling low tone into the trough.
    drain(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 220 * p, freqEnd: 55 * p, dur: 0.75, peak: 0.45, attack: 0.01 });
      oscVoice(t + 0.08, { type: 'triangle', freq: 110 * p, freqEnd: 38 * p, dur: 0.8, peak: 0.22 });
      noiseVoice(t, { dur: 0.6, peak: 0.1, filter: 'lowpass', freq: 500 * p, freqEnd: 160 * p });
    },

    // Two-tone chime for a saved ball.
    ballSave(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 880 * p, dur: 0.22, peak: 0.22 });
      oscVoice(t + 0.12, { type: 'sine', freq: 1174.66 * p, dur: 0.4, peak: 0.22 });
      bellVoice(t + 0.12, 1174.66 * p, { dur: 0.6, peak: 0.12 });
    },

    // Cabinet thud.
    nudge(t, o, p) {
      noiseVoice(t, { dur: 0.09, peak: 0.4, filter: 'lowpass', freq: 260 * p, q: 1.4 });
      oscVoice(t, { type: 'sine', freq: 72 * p, freqEnd: 34 * p, dur: 0.22, peak: 0.7 });
      oscVoice(t + 0.01, { type: 'triangle', freq: 160 * p, freqEnd: 90 * p, dur: 0.1, peak: 0.2 });
    },

    // Warning: two short buzzer pulses.
    tiltWarn(t, o, p) {
      for (const dt of [0, 0.16]) {
        oscVoice(t + dt, {
          type: 'square', freq: 128 * p, dur: 0.1, peak: 0.2,
          filter: 'lowpass', filterFreq: 900, hold: 0.05,
        });
        oscVoice(t + dt, {
          type: 'sawtooth', freq: 132 * p, dur: 0.1, peak: 0.12,
          filter: 'lowpass', filterFreq: 1100, hold: 0.05,
        });
      }
    },

    // Tilt: long pulsed harsh buzzer, music ducks.
    tilt(t, o, p) {
      duckMusic(1.2);
      for (let i = 0; i < 8; i++) {
        oscVoice(t + i * 0.15, {
          type: 'sawtooth', freq: (96 + (i % 2) * 4) * p, dur: 0.13,
          peak: 0.24, filter: 'lowpass', filterFreq: 1500, hold: 0.08,
        });
      }
      oscVoice(t, { type: 'sine', freq: 55 * p, dur: 1.2, peak: 0.18, attack: 0.05 });
    },

    // Dive start: sonar ping, then a rising three-note motif.
    diveStart(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 1180 * p, dur: 0.55, peak: 0.3 });
      oscVoice(t + 0.22, { type: 'sine', freq: 1180 * p, dur: 0.5, peak: 0.12 });
      const notes = [392, 523.25, 659.25];
      notes.forEach((f, i) => {
        oscVoice(t + 0.28 + i * 0.13, {
          type: 'triangle', freq: f * p, dur: 0.32, peak: 0.16,
          filter: 'lowpass', filterFreq: 3000,
        });
      });
      oscVoice(t + 0.54, { type: 'sine', freq: 783.99 * p, dur: 0.5, peak: 0.14 });
      oscVoice(t, { type: 'sine', freq: 65 * p, dur: 0.3, peak: 0.2 });
    },

    // One clean sonar ping as the dive goal ticks.
    diveProgress(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 1480 * p, dur: 0.3, peak: 0.16 });
      oscVoice(t, { type: 'sine', freq: 2960 * p, dur: 0.08, peak: 0.05 });
    },

    // Dive complete: short fanfare resolving onto a bell chord.
    diveComplete(t, o, p) {
      duckMusic(1.2);
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        oscVoice(t + i * 0.11, {
          type: 'triangle', freq: f * p, dur: 0.5, peak: 0.18,
          filter: 'lowpass', filterFreq: 4200,
        });
        oscVoice(t + i * 0.11, { type: 'sine', freq: f * 0.5 * p, dur: 0.35, peak: 0.1 });
      });
      [1046.5, 1318.5, 1568].forEach((f, i) => {
        bellVoice(t + 0.46, f * p, { dur: 1.0, peak: 0.16, pan: -0.2 + i * 0.2 });
      });
      oscVoice(t, { type: 'sine', freq: 65.4 * p, dur: 1.0, peak: 0.2 });
    },

    // Dive timeout: minor descending figure.
    diveFail(t, o, p) {
      const notes = [440, 415.3, 349.23];
      notes.forEach((f, i) => {
        oscVoice(t + i * 0.14, {
          type: 'triangle', freq: f * p, dur: 0.4, peak: 0.2,
          filter: 'lowpass', filterFreq: 2600,
        });
      });
      oscVoice(t + 0.3, { type: 'sine', freq: 174.61 * p, freqEnd: 130 * p, dur: 0.6, peak: 0.2 });
    },

    // Rank up: ship's horn (detuned saws, slow attack) then bells.
    rankUp(t, o, p) {
      duckMusic(1.2);
      const dur = 1.25;
      oscVoice(t, {
        type: 'sawtooth', freq: 116.54 * p, dur, peak: 0.26, attack: 0.16,
        filter: 'lowpass', filterFreq: 420, filterEnd: 900, q: 2.2, hold: 0.7,
      });
      oscVoice(t, {
        type: 'sawtooth', freq: 117.8 * p, dur, peak: 0.22, attack: 0.16, detune: 9,
        filter: 'lowpass', filterFreq: 500, filterEnd: 1000, q: 1.8, hold: 0.7,
      });
      oscVoice(t, {
        type: 'square', freq: 233.08 * p, dur, peak: 0.1, attack: 0.2,
        filter: 'lowpass', filterFreq: 700, hold: 0.6,
      });
      bellVoice(t + 0.72, 523.25 * p, { dur: 1.0, peak: 0.22 });
      bellVoice(t + 0.78, 783.99 * p, { dur: 0.9, peak: 0.16 });
      oscVoice(t, { type: 'sine', freq: 58.27 * p, dur: 1.0, peak: 0.3, attack: 0.05 });
    },

    // Harbour Master: bigger horn plus a four-bell cascade.
    harbourMaster(t, o, p) {
      duckMusic(1.2);
      const dur = 1.8;
      oscVoice(t, {
        type: 'sawtooth', freq: 87.31 * p, dur, peak: 0.25, attack: 0.2,
        filter: 'lowpass', filterFreq: 300, filterEnd: 800, q: 2.5, hold: 1.1,
      });
      oscVoice(t, {
        type: 'sawtooth', freq: 88.4 * p, dur, peak: 0.2, attack: 0.2, detune: 11,
        filter: 'lowpass', filterFreq: 320, filterEnd: 900, q: 2, hold: 1.1,
      });
      oscVoice(t, {
        type: 'square', freq: 174.61 * p, dur, peak: 0.09, attack: 0.25,
        filter: 'lowpass', filterFreq: 600, hold: 0.9,
      });
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        bellVoice(t + 0.55 + i * 0.09, f * p, { dur: 1.3, peak: 0.16, pan: -0.25 + i * 0.16 });
      });
      oscVoice(t, { type: 'sine', freq: 43.65 * p, dur: 1.5, peak: 0.22, attack: 0.05 });
    },

    // Game over: slow descending motif.
    gameOver(t, o, p) {
      const notes = [392, 349.23, 311.13, 261.63];
      notes.forEach((f, i) => {
        oscVoice(t + i * 0.36, {
          type: 'triangle', freq: f * p, dur: 0.7, peak: 0.2,
          filter: 'lowpass', filterFreq: 1800,
        });
        oscVoice(t + i * 0.36, { type: 'sine', freq: f * 0.5 * p, dur: 0.8, peak: 0.14 });
      });
      oscVoice(t, { type: 'sine', freq: 65.4 * p, dur: 1.8, peak: 0.18, attack: 0.15 });
    },

    // End-of-ball bonus counter tick.
    bonusTick(t, o, p) {
      noiseVoice(t, { dur: 0.016, peak: 0.25, filter: 'bandpass', freq: 3200 * p, q: 2 });
      oscVoice(t, { type: 'square', freq: 1400 * p, dur: 0.025, peak: 0.1, filter: 'lowpass', filterFreq: 6000 });
    },

    // Flat UI blips.
    uiMove(t, o, p) {
      oscVoice(t, { type: 'sine', freq: 660 * p, freqEnd: 620 * p, dur: 0.06, peak: 0.12 });
    },

    uiSelect(t, o, p) {
      oscVoice(t, { type: 'triangle', freq: 880 * p, dur: 0.07, peak: 0.13, filter: 'lowpass', filterFreq: 4000 });
      oscVoice(t + 0.06, { type: 'triangle', freq: 1318.5 * p, dur: 0.16, peak: 0.14, filter: 'lowpass', filterFreq: 5000 });
    },

    // Title screen start jingle.
    start(t, o, p) {
      const notes = [392, 523.25, 659.25, 783.99];
      notes.forEach((f, i) => {
        oscVoice(t + i * 0.09, {
          type: 'triangle', freq: f * p, dur: 0.4, peak: 0.16,
          filter: 'lowpass', filterFreq: 3600,
        });
      });
      bellVoice(t + 0.27, 783.99 * p, { dur: 0.9, peak: 0.16 });
      noiseVoice(t, { dur: 0.5, peak: 0.06, filter: 'highpass', freq: 4000, attack: 0.12 });
    },
  };

  const TAILS = {
    rankUp: 1.7,
    harbourMaster: 2.3,
    tilt: 1.5,
    gameOver: 2.0,
    diveStart: 1.3,
    diveComplete: 1.5,
    diveFail: 1.0,
    sinkEnter: 0.8,
    launch: 0.8,
    drain: 0.9,
    rampMade: 1.2,
    dropBank: 0.9,
    laneSet: 0.9,
    start: 1.2,
  };
  const TAIL_DEFAULT = 0.8;

  function pruneVoices() {
    const t = ctx.currentTime;
    for (let i = voiceEnds.length - 1; i >= 0; i--) {
      if (voiceEnds[i] <= t) voiceEnds.splice(i, 1);
    }
  }

  function play(name, opts) {
    const fn = SOUNDS[name];
    if (!fn || !ctx || muted) return;
    const t = ctx.currentTime;
    if (!Number.isFinite(t) || ctx.state === 'closed') return;

    const last = lastPlay.get(name);
    if (last != null && t - last < RATE_LIMIT) return;

    pruneVoices();
    if (voiceEnds.length >= MAX_VOICES) return;

    lastPlay.set(name, t);
    const tail = TAILS[name] || TAIL_DEFAULT;
    voiceEnds.push(t + tail);
    refreshSfxVolume();

    // Table position: opts.pan (-1 left .. 1 right) routes this call's voices through one
    // stereo panner, so a left-sling hit sounds left of a right-orbit hit.
    let panner = null;
    const pan = opts && Number(opts.pan);
    if (pan && Number.isFinite(pan) && ctx.createStereoPanner && sfxBus) {
      try {
        panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        panner.connect(sfxBus);
        voiceBus = panner;
      } catch { panner = null; }
    }

    const p = 1 + (Math.random() * 2 - 1) * 0.05;
    try {
      fn(t, opts || {}, p);
    } catch {
      // Audio must never break gameplay.
    } finally {
      voiceBus = sfxBus;
    }
    if (panner) setTimeout(() => { try { panner.disconnect(); } catch { /* gone */ } }, (tail + 1.5) * 1000);
  }

  // ---------------------------------------------------------------------------
  // Plunger charge: a continuous rising spring hum while the level is numeric.
  // ---------------------------------------------------------------------------

  function startChargeVoice() {
    if (!ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 280;
    lp.Q.value = 5;
    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 48;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = 82;
    o2.detune.value = 9;
    o1.connect(lp);
    o2.connect(lp);
    lp.connect(g);
    g.connect(sfxBus);
    o1.start(t);
    o2.start(t);
    chargeVoice = { gain: g, lp, osc1: o1, osc2: o2 };
  }

  function stopCharge() {
    const v = chargeVoice;
    if (!v) return;
    chargeVoice = null;
    if (!ctx) return;
    const t = ctx.currentTime;
    try {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(Math.max(0.0001, v.gain.gain.value), t);
      v.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      v.osc1.stop(t + 0.14);
      v.osc2.stop(t + 0.14);
      v.osc1.onended = () => {
        try { v.osc1.disconnect(); v.osc2.disconnect(); v.lp.disconnect(); v.gain.disconnect(); } catch { /* ignore */ }
      };
    } catch {
      try { v.osc1.stop(); v.osc2.stop(); } catch { /* ignore */ }
    }
  }

  function charge(level) {
    if (level == null) {
      stopCharge();
      return;
    }
    if (!ctx || muted || !sfxBus || !Number.isFinite(level)) return;
    if (!chargeVoice) startChargeVoice();
    if (!chargeVoice) return;

    const lv = clamp01(level);
    const t = ctx.currentTime;
    const v = chargeVoice;
    const f = 48 + 140 * lv * lv + 40 * lv;
    try {
      v.osc1.frequency.setTargetAtTime(f, t, 0.035);
      v.osc2.frequency.setTargetAtTime(f * 1.5, t, 0.035);
      v.lp.frequency.setTargetAtTime(260 + 1700 * lv, t, 0.05);
      v.gain.gain.setTargetAtTime(0.02 + 0.16 * lv, t, 0.05);
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // Music: 16-bar 6/8 sea shanty, look-ahead scheduled against ctx.currentTime.
  // ---------------------------------------------------------------------------

  function moodFrequency(m) {
    if (m === 'dive') return 7200;
    if (m === 'danger') return 1450;
    return 4600;
  }

  function setMood(next) {
    if (next !== 'calm' && next !== 'dive' && next !== 'danger') return;
    mood = next;
    if (!ctx || !moodFilter) return;
    const t = ctx.currentTime;
    try {
      moodFilter.frequency.cancelScheduledValues(t);
      moodFilter.frequency.setTargetAtTime(moodFrequency(mood), t, 0.25);
      moodFilter.Q.setTargetAtTime(mood === 'danger' ? 1.4 : 0.5, t, 0.25);
    } catch { /* ignore */ }
  }

  function duckMusic(seconds = 1.2) {
    if (!ctx || !duck) return;
    const t = ctx.currentTime;
    const g = duck.gain;
    try {
      holdParam(g, t);
      g.linearRampToValueAtTime(dbToGain(-6), t + 0.04);
      g.setValueAtTime(dbToGain(-6), t + 0.04 + seconds);
      g.linearRampToValueAtTime(1, t + 0.04 + seconds + 0.3);
    } catch { /* ignore */ }
  }

  function musicBass(when, midi, dur, peak) {
    const f = mtof(midi);
    oscVoice(when, {
      type: 'triangle', freq: f, dur, peak, attack: 0.012,
      filter: 'lowpass', filterFreq: 620, q: 1.1, bus: musicBus,
    });
    oscVoice(when, {
      type: 'sine', freq: f * 0.5, dur: dur * 0.9, peak: peak * 0.35,
      attack: 0.012, bus: musicBus,
    });
  }

  function musicPluck(when, midi, peak, dur) {
    const f = mtof(midi);
    oscVoice(when, {
      type: 'triangle', freq: f, dur, peak, attack: 0.004,
      filter: 'lowpass', filterFreq: 2800, bus: musicBus,
    });
    oscVoice(when + 0.006, {
      type: 'triangle', freq: f * 2.003, dur: dur * 0.5, peak: peak * 0.18,
      attack: 0.003, bus: musicBus,
    });
  }

  function musicDrum(when, peak) {
    oscVoice(when, { type: 'sine', freq: 85, freqEnd: 44, dur: 0.16, peak, attack: 0.003, bus: musicBus });
    noiseVoice(when, { dur: 0.045, peak: peak * 0.35, filter: 'lowpass', freq: 320, bus: musicBus });
  }

  function musicShaker(when, peak) {
    noiseVoice(when, {
      dur: 0.035, peak, filter: 'bandpass', freq: 6800, q: 1.4,
      attack: 0.001, bus: musicBus,
    });
  }

  function musicPulse(when) {
    oscVoice(when, { type: 'sine', freq: 880, dur: 0.32, peak: 0.07, attack: 0.003, bus: musicBus });
  }

  function musicTension(when, rootMidi) {
    const f = mtof(rootMidi);
    oscVoice(when, {
      type: 'sawtooth', freq: f, dur: 0.95, peak: 0.06, attack: 0.12,
      filter: 'lowpass', filterFreq: 520, bus: musicBus,
    });
    oscVoice(when, {
      type: 'sawtooth', freq: f * 1.06, dur: 0.95, peak: 0.045, attack: 0.12,
      filter: 'lowpass', filterFreq: 600, bus: musicBus,
    });
  }

  function scheduleMusicStep(step, when) {
    const bar = Math.floor(step / STEPS_PER_BAR) % BARS;
    const pos = step % STEPS_PER_BAR;
    const prog = PROG[bar];

    if (pos === 0) {
      musicBass(when, prog.bass[0], 0.6, 0.55);
      musicDrum(when, 0.7);
      if (mood === 'dive' && bar % 2 === 0) musicPulse(when);
      if (mood === 'danger') musicTension(when, prog.bass[0]);
    } else if (pos === 3) {
      musicBass(when, prog.bass[1], 0.32, 0.42);
      musicDrum(when, 0.45);
    } else if (pos === 5) {
      musicBass(when, prog.bass[2], 0.22, 0.35);
    }

    if (pos === 2 || pos === 4) {
      const peak = pos === 2 ? 0.22 : 0.17;
      for (let i = 0; i < prog.chord.length; i++) {
        musicPluck(when + i * 0.012, prog.chord[i], peak, 0.24);
      }
    }

    if (pos === 1 || pos === 5) musicShaker(when, 0.07);
    else if (pos === 2 || pos === 4) musicShaker(when, 0.09);
    else if (pos === 3) musicShaker(when, 0.05);
  }

  function musicTick() {
    if (!musicOn || !ctx) {
      musicTimer = null;
      return;
    }
    if (!muted) {
      try {
        refreshMusicVolume();
        if (ctx.state === 'running') {
          // A throttled background tab can leave the clock far behind. Resync instead of
          // dumping every missed step into the present at once.
          if (nextNoteTime < ctx.currentTime - 0.25) nextNoteTime = ctx.currentTime + 0.05;
          const horizon = ctx.currentTime + LOOKAHEAD;
          let guard = 0;
          while (nextNoteTime < horizon && guard < 64) {
            scheduleMusicStep(musicStep, nextNoteTime);
            nextNoteTime += STEP_DUR;
            musicStep = (musicStep + 1) % TOTAL_STEPS;
            guard++;
          }
        } else {
          // Context suspended by the browser: wait for the next unlock/resume.
          nextNoteTime = ctx.currentTime + 0.05;
        }
      } catch {
        // Keep the clock alive even if one note failed to schedule.
      }
    }
    musicTimer = setTimeout(musicTick, TICK_MS);
  }

  function beginMusicClock() {
    if (!ctx || !musicOn || !musicGate) return;
    if (musicTimer != null) {
      clearTimeout(musicTimer);
      musicTimer = null;
    }
    musicStep = 0;
    nextNoteTime = ctx.currentTime + 0.12;
    try {
      holdParam(musicGate.gain, ctx.currentTime);
      musicGate.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.02);
    } catch { /* ignore */ }
    musicTick();
  }

  function startMusic() {
    if (musicOn) return; // never stack loops on repeated calls
    musicOn = true;
    if (!ctx || muted) return; // unlock()/setMuted(false) will start the clock
    beginMusicClock();
  }

  function stopMusic() {
    musicOn = false;
    if (musicTimer != null) {
      clearTimeout(musicTimer);
      musicTimer = null;
    }
    if (!ctx || !musicGate) return;
    const t = ctx.currentTime;
    try {
      holdParam(musicGate.gain, t);
      musicGate.gain.linearRampToValueAtTime(0.0001, t + 0.06);
    } catch { /* ignore */ }
  }

  // The page went out of sight (another app or tab in front): stop the audio device until it is
  // back. The music clock already waits out a suspended context and resyncs on resume.
  function setHidden(hidden) {
    if (!ctx) return;
    try {
      const p = hidden ? ctx.suspend() : ctx.resume();
      if (p && p.catch) p.catch(() => {});
    } catch { /* best effort */ }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  return {
    unlock,
    setHidden,
    setMuted,
    get muted() { return muted; },
    play,
    charge,
    startMusic,
    stopMusic,
    setMood,
  };
}

// createAudio() is the gameplay API. SOUND_NAMES is the authoritative list of names
// play() accepts, for integration checks and self-tests.
export { SOUND_NAMES };
