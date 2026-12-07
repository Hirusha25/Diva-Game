/**
 * All game audio, synthesised with the Web Audio API (no audio files).
 *  - music, one theme per screen, crossfaded (music(theme)):
 *      menu: a recorded orchestral theme (assets/audio/menu-theme.mp3): plays in from the top, then
 *            loops a 16 s section. Until it has loaded (or if it cannot), the sunny island groove
 *            plays instead (marimba tune, rabana-style hand drum, shaker)
 *      soft: the same tune, gentle (How to Play, results)
 *      run:  the upbeat C-major run loop; tempo follows run speed; muffled while paused
 *  - sfx: tap, whoosh / swish (screen and card changes), footsteps in time with the
 *    runner's feet, jump landing, pickup (rising streak), sparkle (spotless), bubble
 *    (flower), splat (stain), slip (banana), puff + horn (bus), win / thanks jingles
 *  - ambience: birdsong and a breeze on the menu, road wind that rises with speed
 * Browsers only allow sound after a user gesture, so unlock() is called on the
 * first tap. Every sound takes an optional start time so it can also be
 * rendered offline (OfflineAudioContext) for previews.
 */
const MUTE_KEY = 'diva.muted';
const store = {
  get: () => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } },
  set: (v) => { try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* private mode */ } },
};
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

// 4 bars × 8 eighths, MIDI notes (0 = rest). Chords: C, G, Am, F.
const CHORDS = [[48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48]];
const MELODY = [
  [76, 79, 84, 79, 76, 79, 81, 79],
  [74, 79, 83, 79, 74, 79, 81, 83],
  [84, 81, 76, 81, 84, 83, 81, 79],
  [81, 77, 84, 81, 77, 81, 79, 76],
];
// menu theme: I–vi–IV–V (C, Am, F, G) on marimba, C-major pentatonic
const M_CHORDS = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]];
const M_MEL = [
  [72, 0, 76, 79, 0, 76, 74, 72],
  [69, 0, 72, 76, 0, 74, 72, 0],
  [69, 72, 74, 0, 77, 76, 74, 72],
  [74, 0, 79, 0, 76, 74, 71, 74],
];
const M_MEL_B = [
  [79, 76, 79, 81, 0, 79, 76, 0],
  [76, 72, 76, 79, 0, 76, 72, 0],
  [77, 76, 74, 72, 74, 0, 69, 72],
  [74, 76, 79, 0, 83, 0, 79, 0],
];
// Recorded menu theme, 120 bpm. loopStart/loopEnd sit on bar lines; the file carries a little of the
// loop's opening after loopEnd, so a decoder that shifts the audio by a few ms still loops cleanly.
const MENU_TRACK = { url: 'assets/audio/menu-theme.mp3', loopStart: 14.01, loopEnd: 30.01, vol: 0.55 };
const THEME = { menu: { bpm: 100, vol: 0.5 }, soft: { bpm: 92, vol: 0.36 }, run: { bpm: 112, vol: 0.32 } };
const MELODY_B = [
  [79, 0, 79, 81, 84, 0, 81, 79],
  [83, 0, 81, 79, 74, 0, 79, 0],
  [81, 0, 84, 83, 81, 0, 76, 79],
  [77, 79, 81, 84, 83, 81, 79, 0],
];

export class Sound {
  constructor(ctx = null) {
    this.ctx = ctx;
    this.muted = ctx ? false : store.get();
    this.musicOn = false;
    this.bpm = 112;
    this.step = 0;
    this.nextNote = 0;
    this.streak = 0;
    this.lastPickup = -10;
    this.birdTimer = 0;
    this.theme = null;   // theme now playing
    this.want = null;    // theme asked for (kept until audio is unlocked)
    this.paused = false;
    this.lastStep = 0;
    if (ctx) this._graph();
  }

  // ------------------------------------------------------------ setup
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this._graph();
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) this.ctx.suspend(); else if (!this.muted) this.ctx.resume();
      });
    }
    if (this.ctx.state === 'suspended' && !this.muted) this.ctx.resume();
    if (this.want && !this.musicOn) this.music(this.want);
  }

  _graph() {
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(c.destination);
    this._loadTrack();
    // music → low-pass (closes while paused) → master
    this.musicLP = c.createBiquadFilter(); this.musicLP.type = 'lowpass'; this.musicLP.frequency.value = 18000; this.musicLP.connect(this.master);
    this.musicBus = c.createGain(); this.musicBus.gain.value = 0.0001; this.musicBus.connect(this.musicLP);
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = 0.75; this.sfxBus.connect(this.master);
    this.ambBus = c.createGain(); this.ambBus.gain.value = 0.22; this.ambBus.connect(this.master);
    // white-noise buffer shared by noisy sounds
    const len = c.sampleRate;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // wind: looping noise through a band-pass, slowly breathing (breeze on the menu, road wind on the run)
    if (!(c instanceof OfflineAudioContext)) {
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.7;
      this.wind = c.createGain(); this.wind.gain.value = 0;
      const lfo = c.createOscillator(), lfoG = c.createGain(); lfo.frequency.value = 0.13; lfoG.gain.value = 0.35;
      const breath = c.createGain(); breath.gain.value = 0.65; lfo.connect(lfoG).connect(breath.gain);
      src.connect(this.windF).connect(breath).connect(this.wind).connect(this.ambBus);
      src.start(); lfo.start();
    }
  }

  /** wind level 0…1 and pitch (band-pass Hz), eased */
  _wind(level, freq) {
    if (!this.wind) return; const t = this.ctx.currentTime;
    this.wind.gain.setTargetAtTime(level, t, 0.6); this.windF.frequency.setTargetAtTime(freq, t, 0.6);
  }

  setMuted(m) {
    this.muted = m;
    if (!(this.ctx instanceof OfflineAudioContext)) store.set(m);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(m ? 0 : 0.9, t, 0.05);
    if (!m && this.ctx.state === 'suspended') this.ctx.resume();
  }

  get ready() { return !!this.ctx && this.ctx.state !== 'closed'; }
  _t(at) { return at ?? this.ctx.currentTime + 0.01; }

  // ------------------------------------------------------------ building blocks
  _tone(freq, t, dur, { type = 'sine', gain = 0.3, to = null, attack = 0.005, dest = this.sfxBus, pan = 0 } = {}) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
    o.connect(g); out.connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _noise(t, dur, { gain = 0.3, type = 'lowpass', freq = 1200, to = null, q = 1, dest = this.sfxBus } = {}) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(freq, t);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------ sound effects
  tap(at) { if (!this.ready) return; const t = this._t(at); this._tone(880, t, 0.09, { type: 'sine', gain: 0.25, to: 1320 }); }

  start(at) {
    if (!this.ready) return; const t = this._t(at);
    [60, 64, 67, 72, 76].forEach((n, i) => this._tone(midi(n + 12), t + i * 0.07, 0.28, { type: 'triangle', gain: 0.28 }));
    this._noise(t, 0.5, { gain: 0.12, type: 'highpass', freq: 3000, to: 9000 });
  }

  /** Countdown 3-2-1: a round "ding" (a little higher each beat); GO: a bright rising chord with a sparkle. */
  countdown(n, at) {
    if (!this.ready) return; const t = this._t(at);
    const base = { 3: 67, 2: 69, 1: 71 }[n] ?? 67;
    this._tone(midi(base + 12), t, 0.32, { type: 'triangle', gain: 0.34 });
    this._tone(midi(base + 24), t, 0.18, { type: 'sine', gain: 0.1 });
    this._tone(midi(base), t, 0.2, { type: 'sine', gain: 0.18 });
  }
  go(at) {
    if (!this.ready) return; const t = this._t(at);
    [72, 76, 79, 84].forEach((n, i) => this._tone(midi(n + 12), t + i * 0.045, 0.55, { type: 'triangle', gain: 0.26 }));
    this._tone(midi(60), t, 0.5, { type: 'sine', gain: 0.3, to: midi(72) });
    this._noise(t + 0.05, 0.45, { gain: 0.1, type: 'highpass', freq: 4000, to: 10000 });
  }

  /** Diva pack picked up: a bright chime that climbs while you keep collecting. */
  pickup(at) {
    if (!this.ready) return; const t = this._t(at);
    this.streak = t - this.lastPickup < 1.6 ? Math.min(this.streak + 1, 7) : 0;
    this.lastPickup = t;
    const ladder = [0, 2, 4, 7, 9, 12, 14, 16];
    const base = 76 + ladder[this.streak];
    this._tone(midi(base), t, 0.16, { type: 'triangle', gain: 0.3 });
    this._tone(midi(base + 7), t + 0.06, 0.24, { type: 'sine', gain: 0.24 });
    this._tone(midi(base + 19), t + 0.06, 0.18, { type: 'sine', gain: 0.06 });
  }

  /** Ran into a stain: soft splat + thud, music ducks for a moment. */
  hit(at) {
    if (!this.ready) return; const t = this._t(at);
    this._noise(t, 0.32, { gain: 0.5, type: 'lowpass', freq: 1400, to: 180, q: 2 });
    this._tone(150, t, 0.3, { type: 'sine', gain: 0.55, to: 55 });
    this._tone(midi(55), t + 0.05, 0.25, { type: 'square', gain: 0.06, to: midi(50) });
    if (!(this.ctx instanceof OfflineAudioContext)) {
      const g = this.musicBus.gain; g.cancelScheduledValues(t);
      const v = this._vol(); g.setValueAtTime(v * 0.3, t); g.linearRampToValueAtTime(v, t + 0.9);
    }
  }

  jump(at) {
    if (!this.ready) return; const t = this._t(at);
    this._noise(t, 0.28, { gain: 0.22, type: 'bandpass', freq: 600, to: 3200, q: 3 });
    this._tone(330, t, 0.22, { type: 'sine', gain: 0.18, to: 660 });
  }

  lane(dir = 1, at) {
    if (!this.ready) return; const t = this._t(at);
    this._noise(t, 0.12, { gain: 0.16, type: 'bandpass', freq: dir > 0 ? 1800 : 1400, to: dir > 0 ? 3200 : 900, q: 4 });
  }

  gameOver(at) {
    if (!this.ready) return; const t = this._t(at);
    [79, 76, 72, 67].forEach((n, i) => this._tone(midi(n), t + i * 0.16, 0.35, { type: 'triangle', gain: 0.26 }));
    this._tone(midi(48), t + 0.64, 0.8, { type: 'sine', gain: 0.3 });
  }

  /** One footstep, in time with the runner's foot strike (side: -1 left, 1 right). */
  footstep(side = 1, at) {
    if (!this.ready) return; const t = this._t(at);
    if (t - this.lastStep < 0.12) return; this.lastStep = t;
    const v = 0.85 + Math.random() * 0.3;
    this._tone(88 + Math.random() * 14, t, 0.09, { type: 'sine', gain: 0.32 * v, to: 50, pan: side * 0.18 });   // the thud
    this._noise(t, 0.06, { gain: 0.13 * v, type: 'bandpass', freq: 1500 + Math.random() * 500, to: 700, q: 1.2 });   // shoe on asphalt
  }
  /** Back on the road after a jump: a heavier double footfall. */
  land(at) {
    if (!this.ready) return; const t = this._t(at);
    this._tone(110, t, 0.16, { type: 'sine', gain: 0.5, to: 45 });
    this._noise(t, 0.12, { gain: 0.22, type: 'lowpass', freq: 1800, to: 300 });
    this._tone(95, t + 0.07, 0.1, { type: 'sine', gain: 0.25, to: 50, pan: 0.15 });
    this.lastStep = t + 0.07;
  }

  /** Screen change: an airy sweep. */
  whoosh(at) {
    if (!this.ready) return; const t = this._t(at);
    this._noise(t, 0.38, { gain: 0.2, type: 'bandpass', freq: 380, to: 2600, q: 1.4 });
    this._tone(midi(84), t + 0.16, 0.22, { type: 'sine', gain: 0.05 });
  }
  /** Card change in How to Play: a short paper swish. */
  swish(at) {
    if (!this.ready) return; const t = this._t(at);
    this._noise(t, 0.16, { gain: 0.12, type: 'bandpass', freq: 2400, to: 5200, q: 2 });
  }

  /** Spotless shirt: a rising twinkle. */
  sparkle(at) {
    if (!this.ready) return; const t = this._t(at);
    [84, 88, 91, 96, 100, 103].forEach((n, i) => this._tone(midi(n), t + i * 0.055, 0.3, { type: 'sine', gain: 0.13, pan: (i % 2 ? 0.4 : -0.4) }));
    this._noise(t, 0.6, { gain: 0.06, type: 'highpass', freq: 6000, to: 12000 });
  }
  /** Flower bubble: soapy pops and a chime. */
  bubble(at) {
    if (!this.ready) return; const t = this._t(at);
    [0, 0.07, 0.15, 0.21].forEach((d, i) => this._tone(380 + i * 140, t + d, 0.07, { type: 'sine', gain: 0.3, to: 1100 + i * 260, pan: i % 2 ? 0.3 : -0.3 }));
    [79, 84, 88].forEach((n, i) => this._tone(midi(n), t + 0.24 + i * 0.06, 0.4, { type: 'triangle', gain: 0.16 }));
  }
  /** Banana peel: a squeak and a slide. */
  slip(at) {
    if (!this.ready) return; const t = this._t(at);
    this._tone(700, t, 0.1, { type: 'sine', gain: 0.25, to: 1700 });
    this._tone(1700, t + 0.1, 0.32, { type: 'sine', gain: 0.2, to: 420 });
    this._noise(t + 0.05, 0.45, { gain: 0.16, type: 'bandpass', freq: 1600, to: 500, q: 2 });
  }
  /** Bus smoke: a dusty puff. */
  puff(at) {
    if (!this.ready) return; const t = this._t(at);
    this._noise(t, 0.5, { gain: 0.32, type: 'lowpass', freq: 900, to: 160, q: 0.7 });
    this._noise(t + 0.18, 0.12, { gain: 0.12, type: 'bandpass', freq: 700, to: 400, q: 3 });
  }
  /** Bus horn: two notes, a little out of tune. */
  horn(at) {
    if (!this.ready) return; const t = this._t(at);
    for (const [f, d] of [[311, 0], [370, 0], [311, 0.3], [370, 0.3]]) this._tone(f, t + d, 0.26, { type: 'square', gain: 0.05, attack: 0.02 });
  }

  /** New best / prize: a bright fanfare. */
  win(at) {
    if (!this.ready) return; const t = this._t(at);
    [72, 76, 79].forEach((n, i) => this._tone(midi(n), t + i * 0.12, 0.2, { type: 'triangle', gain: 0.26 }));
    [72, 76, 79, 84].forEach((n) => this._tone(midi(n), t + 0.38, 0.9, { type: 'triangle', gain: 0.15 }));
    this._tone(midi(48), t + 0.38, 0.9, { type: 'sine', gain: 0.3 });
    this.sparkle(t + 0.5);
  }
  /** Thanks for playing: warm and friendly (no sad trombone). */
  thanks(at) {
    if (!this.ready) return; const t = this._t(at);
    [76, 74, 72, 79].forEach((n, i) => this._mallet(midi(n), t + i * 0.16, 0.22, this.sfxBus));
    [60, 64, 67].forEach((n) => this._tone(midi(n), t + 0.5, 0.9, { type: 'sine', gain: 0.09 }));
  }

  /** a marimba-like note: a soft fundamental with a quick high overtone */
  _mallet(f, t, gain = 0.2, dest = this.musicBus, pan = 0) {
    this._tone(f, t, 0.32, { type: 'sine', gain, dest, pan, attack: 0.003 });
    this._tone(f * 4, t, 0.06, { type: 'sine', gain: gain * 0.25, dest, pan, attack: 0.002 });
  }

  // ------------------------------------------------------------ music
  /** menu / soft themes: island groove, 8 eighths per bar */
  _menuStep(t, s, e, soft) {
    const bar = Math.floor(s / 8) % 4, beat = s % 8, section = Math.floor(s / 32) % 2;
    const chord = M_CHORDS[bar], B = this.musicBus;
    // warm pad, once a bar
    if (beat === 0) chord.forEach((n) => this._tone(midi(n + 12), t, e * 8, { type: 'triangle', gain: soft ? 0.03 : 0.035, attack: 0.25, dest: B }));
    // bass on the 3-3-2 feel
    if (beat === 0 || beat === 3 || beat === 6) this._tone(midi(chord[0] - 12), t, e * 1.5, { type: 'triangle', gain: soft ? 0.25 : 0.34, dest: B });
    // marimba tune (sparser when soft)
    const note = (section ? M_MEL_B : M_MEL)[bar][beat];
    if (note && (!soft || beat % 2 === 0)) this._mallet(midi(note), t, soft ? 0.14 : 0.18, B, 0.12);
    // rabana-style hand drum: deep "dum" and a crisp slap
    if (beat === 0 || beat === 3 || (!soft && beat === 6)) this._tone(150, t, 0.2, { type: 'sine', gain: soft ? 0.2 : 0.32, to: 68, dest: B });
    if (!soft && (beat === 2 || beat === 5 || beat === 7)) {
      this._noise(t, 0.05, { gain: 0.1, type: 'bandpass', freq: 2600, q: 1.5, dest: B });
      this._tone(430, t, 0.05, { type: 'sine', gain: 0.07, to: 300, dest: B });
    }
    // shaker
    this._noise(t, 0.035, { gain: (beat % 2 ? 0.05 : 0.025) * (soft ? 0.6 : 1), type: 'highpass', freq: 6500, dest: B });
  }

  /** Fetch and decode the recorded menu theme; if the menu is already up, switch to it. */
  _loadTrack() {
    if (this.trackBuf || this._trackLoading || typeof fetch !== 'function') return;
    this._trackLoading = true;
    fetch(MENU_TRACK.url)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
      .then((ab) => new Promise((ok, no) => { const p = this.ctx.decodeAudioData(ab, ok, no); if (p && p.then) p.then(ok, no); }))
      .then((buf) => { this.trackBuf = buf; if (this.theme === 'menu' && this.musicOn) this._startTrack(); })
      .catch(() => {});   // no file or no decoder: the synthesized menu groove stays
  }

  _startTrack() {
    this._stopTrack();
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain();
    src.buffer = this.trackBuf; src.loop = true; src.loopStart = MENU_TRACK.loopStart; src.loopEnd = MENU_TRACK.loopEnd;
    g.gain.value = MENU_TRACK.vol / THEME.menu.vol;   // the bus already carries the theme volume
    src.connect(g).connect(this.musicBus); src.start();
    this.trackSrc = src;
  }

  _stopTrack() {
    if (!this.trackSrc) return;
    try { this.trackSrc.stop(); } catch (e) { /* already stopped */ }
    this.trackSrc.disconnect(); this.trackSrc = null;
  }

  /** Schedules music steps (eighth notes) whose time falls before `until`. */
  scheduleMusic(until) {
    const eighth = () => 60 / (this.theme === 'run' ? this.bpm : THEME[this.theme]?.bpm || 100) / 2;
    while (this.nextNote < until) {
      const t = this.nextNote, s = this.step;
      if (this.theme !== 'run') { const e = eighth(); if (!this.trackSrc) this._menuStep(t, s, e, this.theme === 'soft'); this.nextNote += e; this.step++; continue; }
      const bar = Math.floor(s / 8) % 4, beat = s % 8, section = Math.floor(s / 32) % 2;
      const chord = CHORDS[bar];
      const e = eighth();
      // bass on beats, octave hop on the 'and' of 4
      if (beat % 2 === 0) this._tone(midi(chord[0] - 12 + (beat === 6 ? 12 : 0)), t, e * 1.7, { type: 'triangle', gain: 0.42, dest: this.musicBus });
      // soft chord stabs on 2 and 4
      if (beat === 2 || beat === 6) chord.forEach((n) => this._tone(midi(n + 12), t, e * 1.4, { type: 'sine', gain: 0.07, dest: this.musicBus }));
      // melody
      const note = (section ? MELODY_B : MELODY)[bar][beat];
      if (note) this._tone(midi(note), t, e * 0.9, { type: 'triangle', gain: 0.16, dest: this.musicBus, pan: 0.15 });
      // light kick + hats
      if (beat === 0 || beat === 4) this._tone(110, t, 0.12, { type: 'sine', gain: 0.4, to: 45, dest: this.musicBus });
      if (beat % 2 === 1) this._noise(t, 0.04, { gain: 0.08, type: 'highpass', freq: 7000, dest: this.musicBus });
      this.nextNote += e;
      this.step++;
    }
  }

  _vol() { return (THEME[this.theme]?.vol ?? 0.3) * (this.paused ? 0.5 : 1); }

  /**
   * Play a theme ('menu' | 'soft' | 'run'), or null for silence: the old one fades out,
   * the new one fades in from its first beat. Asked before the first tap, it starts on unlock.
   */
  music(theme) {
    this.want = theme;
    if (!this.ready) return;
    const c = this.ctx, g = this.musicBus.gain;
    if (theme === this.theme && this.musicOn) { clearTimeout(this._swap); g.cancelScheduledValues(c.currentTime); g.setTargetAtTime(this._vol(), c.currentTime, 0.2); return; }
    clearTimeout(this._swap);
    const t = c.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(Math.max(0.0001, g.value), t); g.linearRampToValueAtTime(0.0001, t + 0.35);
    const begin = () => {
      this.theme = theme; this._stopTrack();
      if (!theme) { this.musicOn = false; clearInterval(this._timer); this._timer = null; this._wind(0, 500); return; }
      this.musicOn = true; this.step = 0; this.nextNote = c.currentTime + 0.05;
      g.cancelScheduledValues(c.currentTime); g.setValueAtTime(0.0001, c.currentTime); g.linearRampToValueAtTime(this._vol(), c.currentTime + 0.5);
      if (theme === 'run') this._wind(0.12, 700); else this._wind(theme === 'menu' ? 0.22 : 0.12, 420);
      if (theme === 'menu' && this.trackBuf) this._startTrack();
      if (!this._timer) this._timer = setInterval(() => { this.scheduleMusic(this.ctx.currentTime + 0.15); this._birds(); }, 25);
    };
    if (this.musicOn) this._swap = setTimeout(begin, 380); else begin();
  }
  startMusic() { this.paused = false; this.music('run'); }
  stopMusic() { this.paused = false; this.music(null); }

  /** Paused: the run music goes soft and muffled (as if behind a door); resumes clear. */
  pause(p) {
    this.paused = p;
    if (!this.ready) return; const t = this.ctx.currentTime;
    this.musicLP.frequency.setTargetAtTime(p ? 520 : 18000, t, 0.12);
    this.musicBus.gain.setTargetAtTime(this._vol(), t, 0.12);
    if (this.theme === 'run') this._wind(p ? 0 : 0.12, 700);
  }

  /** Tempo follows the runner: 0 = start speed, 1 = top speed. */
  setIntensity(x) {
    x = Math.max(0, Math.min(1, x)); this.bpm = 112 + 20 * x;
    if (this.wind && this.theme === 'run' && !this.paused && Math.abs(x - (this._ix ?? -1)) > 0.05) { this._ix = x; this._wind(0.12 + 0.16 * x, 700 + 700 * x); }
  }

  // ------------------------------------------------------------ ambience
  bird(at, pan = 0) {
    if (!this.ready) return; const t = this._t(at);
    const n = 2 + Math.floor(Math.random() * 3), base = 2600 + Math.random() * 1200;
    for (let i = 0; i < n; i++) this._tone(base, t + i * 0.11, 0.08, { type: 'sine', gain: 0.5, to: base * (1.25 + Math.random() * 0.3), dest: this.ambBus, pan });
  }

  _birds() {
    const now = this.ctx.currentTime;
    if (now < this.birdTimer) return;
    if (this.birdTimer && !this.paused) this.bird(now + 0.05, Math.random() < 0.5 ? -0.7 : 0.7);
    this.birdTimer = now + (this.theme === 'run' ? 3 + Math.random() * 5 : 1.5 + Math.random() * 3);   // more birds on the menu
  }
}
