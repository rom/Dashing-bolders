// Synthesised sound effects and ambient music with the Web Audio API.
// No audio files are needed: every sound is generated on the fly.

import { T, ITEMS } from './tiles.js';

export class Audio {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.master = null;
    this.musicNodes = null;
    this.lastPlay = {};
    settings.onChange((k) => {
      if (k === 'volume' || k === 'sfx' || k === 'music' || k === '*') this.apply();
    });
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.master);
      this.musicGain = this.ctx.createGain();
      this.musicGain.connect(this.master);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.apply();
  }

  apply() {
    if (!this.ctx) return;
    const s = this.settings;
    this.master.gain.value = s.get('volume');
    this.sfxGain.gain.value = s.get('sfx') ? 1 : 0;
    this.musicGain.gain.setTargetAtTime(s.get('music') ? 0.18 : 0, this.ctx.currentTime, 0.3);
  }

  toggleMute() {
    const on = !(this.settings.get('sfx') || this.settings.get('music'));
    this.settings.set('sfx', on);
    this.settings.set('music', on);
    return on;
  }

  // ---- primitives
  tone(freq, dur, { type = 'sine', vol = 0.3, slide = 0, attack = 0.005, delay = 0, filter = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = o;
    if (filter) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = filter;
      o.connect(f); node = f;
    }
    node.connect(g); g.connect(this.sfxGain);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  noiseBurst(dur, { vol = 0.3, freq = 1000, q = 1, type = 'lowpass', delay = 0, sweep = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxGain);
    src.start(t0, Math.random() * 0.5); src.stop(t0 + dur + 0.05);
  }

  throttle(name, ms) {
    const now = performance.now();
    if (now - (this.lastPlay[name] || 0) < ms) return false;
    this.lastPlay[name] = now;
    return true;
  }

  // ---- game events
  handleEvents(events) {
    if (!this.ctx) return;
    for (const e of events) {
      switch (e.type) {
        case 'dig': if (this.throttle('dig', 60)) this.noiseBurst(0.09, { vol: 0.18, freq: 900, sweep: 0.4 }); break;
        case 'collect': this.collect(e.item); break;
        case 'land':
          if (e.item === T.BOULDER) { if (this.throttle('land', 40)) { this.noiseBurst(0.18, { vol: 0.35, freq: 300, sweep: 0.3 }); this.tone(70, 0.18, { type: 'sine', vol: 0.35, slide: 0.6 }); } }
          else if (this.throttle('gland', 50)) this.tone(1800 + Math.random() * 400, 0.06, { type: 'triangle', vol: 0.06 });
          break;
        case 'push': this.noiseBurst(0.2, { vol: 0.2, freq: 400, sweep: 0.6 }); break;
        case 'explode':
          this.noiseBurst(0.9, { vol: 0.7, freq: 1600, sweep: 0.05 });
          this.tone(60, 0.6, { type: 'sawtooth', vol: 0.3, slide: 0.4, filter: 300 });
          if (e.kind === 'gem') [880, 1320, 1760, 2640].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', vol: 0.12, delay: 0.15 + i * 0.06 }));
          break;
        case 'hurt': this.tone(300, 0.25, { type: 'square', vol: 0.15, slide: 0.4, filter: 1500 }); break;
        case 'shieldBlock': this.tone(600, 0.2, { type: 'triangle', vol: 0.15, slide: 1.5 }); break;
        case 'death': [440, 330, 247, 165].forEach((f, i) => this.tone(f, 0.35, { type: 'square', vol: 0.12, delay: i * 0.14, filter: 1800 })); break;
        case 'exitOpen': [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.5, { type: 'triangle', vol: 0.16, delay: i * 0.07 })); break;
        case 'complete': [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.35, { type: 'square', vol: 0.09, delay: i * 0.1, filter: 3000 })); break;
        case 'timeWarn': this.tone(e.seconds <= 3 ? 1400 : 1000, 0.08, { type: 'square', vol: 0.08 }); break;
        case 'extraLife': [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.25, { type: 'square', vol: 0.1, delay: i * 0.08, filter: 4000 })); break;
        case 'power': [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.22, { type: 'sawtooth', vol: 0.07, delay: i * 0.05, filter: 2500 })); break;
        case 'powerEnd': this.tone(600, 0.25, { type: 'triangle', vol: 0.08, slide: 0.5 }); break;
        case 'bombPlaced': this.tone(220, 0.1, { type: 'square', vol: 0.1 }); break;
        case 'fuse': if (this.throttle('fuse', 100)) this.noiseBurst(0.05, { vol: 0.08, freq: 4000, type: 'highpass' }); break;
        case 'transmute': this.tone(1200, 0.25, { type: 'sine', vol: 0.12, slide: 1.8 }); break;
        case 'transmuterOn': this.tone(200, 0.8, { type: 'sawtooth', vol: 0.08, slide: 3, filter: 1200 }); break;
        case 'slimeCrystal': [1047, 1319, 1568, 2093].forEach((f, i) => this.tone(f, 0.6, { type: 'sine', vol: 0.12, delay: i * 0.05 })); break;
        case 'slimeStone': this.noiseBurst(0.6, { vol: 0.4, freq: 250 }); break;
        case 'slimeGrow': if (this.throttle('slime', 300)) this.tone(90 + Math.random() * 40, 0.15, { type: 'sine', vol: 0.06, slide: 1.4 }); break;
        case 'denied': this.tone(120, 0.12, { type: 'square', vol: 0.08 }); break;
        case 'magnetGrab': break;
        default: break;
      }
    }
  }

  collect(item) {
    const it = ITEMS[item];
    if (!it) return;
    const base = { gem: 880, metal: 660, mineral: 520 }[it.kind] || 880;
    const notes = item === T.DIAMOND ? [1, 1.26, 1.5, 2] : it.kind === 'gem' ? [1, 1.5] : it.kind === 'metal' ? [1, 1.26] : [1, 1.33, 1.5];
    notes.forEach((m, i) => this.tone(base * m, 0.18, { type: it.kind === 'metal' ? 'square' : 'triangle', vol: it.kind === 'metal' ? 0.06 : 0.14, delay: i * 0.045, filter: 5000 }));
  }

  // ---- ambient music: slow evolving pad + sparse plucks
  startMusic() {
    if (!this.ctx || this.musicNodes) return;
    const ctx = this.ctx;
    const out = this.musicGain;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 700; filter.Q.value = 2;
    filter.connect(out);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05;
    const lfoG = ctx.createGain(); lfoG.gain.value = 350;
    lfo.connect(lfoG); lfoG.connect(filter.frequency); lfo.start();
    const chords = [[110, 164.8, 220, 261.6], [98, 146.8, 196, 246.9], [87.3, 130.8, 174.6, 220], [82.4, 123.5, 164.8, 207.7]];
    const voices = chords[0].map((f) => {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = f * 1.004;
      const g = ctx.createGain(); g.gain.value = 0.05;
      o.connect(g); o2.connect(g); g.connect(filter); o.start(); o2.start();
      return [o, o2];
    });
    let step = 0;
    const timer = setInterval(() => {
      step = (step + 1) % chords.length;
      const t = ctx.currentTime;
      voices.forEach(([o, o2], i) => {
        o.frequency.setTargetAtTime(chords[step][i], t, 1.5);
        o2.frequency.setTargetAtTime(chords[step][i] * 1.004, t, 1.5);
      });
      // a few pentatonic plucks
      if (this.settings.get('music')) {
        const scale = [440, 523, 587, 659, 784, 880];
        for (let k = 0; k < 3; k++) {
          if (Math.random() < 0.6) {
            const f = scale[(Math.random() * scale.length) | 0];
            const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
            const g = ctx.createGain();
            const t0 = t + k * 0.9 + Math.random() * 0.3;
            g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
            o.connect(g); g.connect(out); o.start(t0); o.stop(t0 + 1.7);
          }
        }
      }
    }, 6000);
    this.musicNodes = { voices, lfo, timer, filter };
  }
}
