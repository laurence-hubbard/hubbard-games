// Original, procedurally generated party music (Web Audio, no audio files).
// A happy loop in C major: kick, clap, hi-hats, bouncy bass, marimba chords and a simple tune.
// Tap sounds always use notes from the chord that's playing, so a toddler can't hit a wrong note.

export const BPM = 118;
const SPB = 60 / BPM; // seconds per beat
const STEP = SPB / 4; // 16th note

// I - V - vi - IV, one bar each.
const CHORDS = [
  { root: 48, notes: [60, 64, 67] }, // C
  { root: 43, notes: [59, 62, 67] }, // G
  { root: 45, notes: [57, 60, 64] }, // Am
  { root: 41, notes: [57, 60, 65] }, // F
];
// Melody phrases: one entry per 16th step of a bar (null = rest), as MIDI notes.
const PHRASES = [
  [72, null, null, null, 76, null, 79, null, null, null, 76, null, 72, null, null, null],
  [74, null, null, null, 71, null, 74, null, null, null, 79, null, 74, null, null, null],
  [72, null, 76, null, null, null, 72, null, 69, null, null, null, 72, null, null, null],
  [72, null, null, null, 69, null, 72, null, 77, null, 76, null, 72, null, null, null],
  [79, null, 79, null, 76, null, 79, null, null, null, 84, null, 79, null, null, null],
  [79, null, 74, null, null, null, 74, null, 71, null, 74, null, 79, null, null, null],
  [76, null, 76, null, 72, null, 76, null, null, null, 81, null, 76, null, null, null],
  [77, null, null, null, 72, null, 77, null, 81, null, 79, null, 77, null, 76, null],
];

const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class Music {
  constructor() {
    this.ctx = null;
    this.t0 = 0; // audio time of beat 0
    this.step = 0; // next 16th step to schedule
    this.nextTime = 0;
    this.timer = null;
  }

  get running() { return !!this.ctx && this.ctx.state === 'running'; }

  /** Must be called from a tap (browsers only allow sound after a user gesture). */
  start() {
    if (!this.ctx) {
      // iOS: play even when the ring/silent switch is on silent.
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.55;
      const comp = ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(ctx.destination);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.6;
      this.musicBus.connect(this.master);
      this.noise = this.makeNoise();
      // Unlock trick for iOS: play a silent buffer inside the gesture.
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, 22050);
      src.connect(ctx.destination);
      src.start(0);
      this.t0 = ctx.currentTime + 0.1;
      this.nextTime = this.t0;
      this.step = 0;
      this.timer = setInterval(() => this.schedule(), 25);
    }
    if (this.ctx.state !== 'running') this.ctx.resume?.();
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }

  /** Current position in beats (float). Falls back to the wall clock before sound starts. */
  beat() {
    if (this.ctx && this.ctx.state === 'running') return Math.max(0, (this.ctx.currentTime - this.t0) / SPB);
    return performance.now() / 1000 / SPB;
  }

  chordAt(beat) { return CHORDS[Math.floor(beat / 4) % CHORDS.length]; }

  makeNoise() {
    const ctx = this.ctx, len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  schedule() {
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    // After a long suspend, skip ahead rather than play a burst of old notes.
    if (this.nextTime < ctx.currentTime - 0.2) {
      const behind = Math.ceil((ctx.currentTime - this.nextTime) / STEP);
      this.step += behind;
      this.nextTime += behind * STEP;
    }
    while (this.nextTime < ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime);
      this.step++;
      this.nextTime += STEP;
    }
  }

  playStep(step, t) {
    const s = step % 16, bar = Math.floor(step / 16);
    const chord = CHORDS[bar % CHORDS.length];
    const section = Math.floor(bar / 8) % 2; // tune A for 8 bars, then tune B
    if (s % 4 === 0) this.kick(t);
    if (s === 4 || s === 12) this.clap(t);
    if (s % 4 === 2) this.hat(t, 0.5);
    else if (s % 2 === 1) this.hat(t, 0.18);
    // Bass: root, root, octave bounce on 8ths.
    if (s % 2 === 0) this.bass(t, chord.root + (s % 8 === 6 ? 12 : 0));
    // Marimba chord stabs on the off-beats.
    if (s === 6 || s === 14) for (const n of chord.notes) this.marimba(t, n, 0.07);
    const phrase = PHRASES[(bar % 4) + section * 4];
    if (bar % 16 >= 2 && phrase[s] != null) this.lead(t, phrase[s]); // first 2 bars: just the beat
  }

  env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  osc(type, f, t, dur, peak, out = this.musicBus, attack = 0.005) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    this.env(g, t, peak, attack, dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + attack + dur + 0.05);
    return o;
  }

  kick(t) {
    const o = this.osc('sine', 150, t, 0.28, 0.9);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.16);
  }

  noiseHit(t, type, f, q, peak, dur) {
    const ctx = this.ctx, src = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    this.env(g, t, peak, 0.002, dur);
    src.connect(fl).connect(g).connect(this.musicBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  clap(t) {
    this.noiseHit(t, 'bandpass', 1500, 0.8, 0.5, 0.14);
    this.noiseHit(t + 0.012, 'bandpass', 1200, 0.8, 0.35, 0.12);
  }

  hat(t, peak) { this.noiseHit(t, 'highpass', 8000, 0.5, peak * 0.35, 0.04); }

  bass(t, m) {
    const ctx = this.ctx, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = freq(m);
    f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(250, t + 0.2);
    this.env(g, t, 0.28, 0.005, 0.2);
    o.connect(f).connect(g).connect(this.musicBus);
    o.start(t); o.stop(t + 0.3);
  }

  marimba(t, m, peak) {
    this.osc('sine', freq(m), t, 0.25, peak);
    this.osc('sine', freq(m) * 4, t, 0.05, peak * 0.3);
  }

  lead(t, m) {
    this.osc('square', freq(m), t, 0.22, 0.07);
    this.osc('triangle', freq(m) * 2, t, 0.15, 0.06);
  }

  // ------------------------------------------------------------ tap sounds (play right now)

  now() { return this.ctx ? this.ctx.currentTime + 0.01 : 0; }

  /** A fruit was tapped: a bright "boing" on a note from the current chord, plus a giggle. */
  boing(index = 0) {
    if (!this.running) return;
    const t = this.now(), chord = this.chordAt(this.beat());
    const m = chord.notes[index % 3] + 12;
    const o = this.osc('sine', freq(m) * 0.7, t, 0.35, 0.35, this.master);
    o.frequency.exponentialRampToValueAtTime(freq(m), t + 0.08);
    this.osc('triangle', freq(m + 12), t + 0.02, 0.2, 0.08, this.master);
    for (let i = 0; i < 3; i++) this.osc('sine', freq(chord.notes[i] + 24), t + 0.12 + i * 0.07, 0.08, 0.1, this.master);
  }

  /** A new fruit popped in. */
  pop() {
    if (!this.running) return;
    const t = this.now();
    const o = this.osc('sine', 300, t, 0.15, 0.4, this.master);
    o.frequency.exponentialRampToValueAtTime(1100, t + 0.09);
  }

  /** Tiny sparkle for finger trails. */
  twinkle() {
    if (!this.running) return;
    const chord = this.chordAt(this.beat());
    const m = chord.notes[Math.floor(Math.random() * 3)] + 24;
    this.osc('sine', freq(m), this.now(), 0.12, 0.05, this.master);
  }

  /** Everyone swaps for new dancers. */
  whoosh() {
    if (!this.running) return;
    const t = this.now(), ctx = this.ctx, src = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    fl.type = 'bandpass'; fl.Q.value = 2;
    fl.frequency.setValueAtTime(400, t); fl.frequency.exponentialRampToValueAtTime(3000, t + 0.5);
    this.env(g, t, 0.25, 0.2, 0.4);
    src.connect(fl).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.7);
  }
}
