// Canvas renderer: camera, terrain, interpolated actors, particles, lights.

import { t } from './i18n.js';
import { T, ITEMS, isCollectible } from './tiles.js';
import {
  buildSprites, makeCanvas, shade, rgba, sparkleStar,
  drawPlayer, drawEmber, drawPrism, drawSlime, drawExit, drawBomb, drawExplosion,
} from './sprites.js';

export const LEVEL_THEMES = {
  earth:   { bg: '#120c08', dirt: '#8a5430', brick: '#9a4430', steel: '#6a7a8a' },
  lava:    { bg: '#1a0604', dirt: '#6e2e16', brick: '#6a1e16', steel: '#6a5a5a' },
  crystal: { bg: '#0a0818', dirt: '#4e3e72', brick: '#5e4c92', steel: '#7a8aa8' },
  metal:   { bg: '#0a0c10', dirt: '#56545c', brick: '#7a5e48', steel: '#8a9aaa' },
  toxic:   { bg: '#060e06', dirt: '#46561e', brick: '#4e5e2a', steel: '#5a6a5a' },
  arcane:  { bg: '#0c0614', dirt: '#56305a', brick: '#6e3a62', steel: '#7a7a9a' },
  deep:    { bg: '#04060a', dirt: '#34404e', brick: '#3e4656', steel: '#5a6a7a' },
  ice:     { bg: '#06101a', dirt: '#5e7ea0', brick: '#4a6a8a', steel: '#a8c0d8' },
};

export const COLOR_PRESETS = {
  classic: { bg: '#100a06', dirt: '#8a5430', brick: '#9a4430', steel: '#6a7a8a' },
  neon:    { bg: '#05010f', dirt: '#3a1a6a', brick: '#ff2a8a', steel: '#2af0ff' },
  pastel:  { bg: '#2a2438', dirt: '#c8a08a', brick: '#e08a9a', steel: '#a8c8e0' },
  mono:    { bg: '#0a0a0a', dirt: '#5a5a5a', brick: '#8a8a8a', steel: '#b0b0b0' },
  forest:  { bg: '#06100a', dirt: '#4a5a2a', brick: '#6a4a2a', steel: '#7a8a7a' },
};

const MAX_PARTICLES = { off: 0, low: 250, high: 1500 };

export class Renderer {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.settings = settings;
    this.particles = [];
    this.shake = 0;
    this.flash = null;
    this.cam = { x: 0, y: 0, init: false };
    this.spriteKey = '';
    this.lastNow = performance.now();
    this.fps = 0; this.fpsAcc = 0; this.fpsN = 0;
    this.lastDig = 0;
    this.light = makeCanvas(1, 1);
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = dpr;
    this.cw = Math.max(1, Math.round(rect.width * dpr));
    this.ch = Math.max(1, Math.round(rect.height * dpr));
    this.canvas.width = this.cw;
    this.canvas.height = this.ch;
    const zoom = this.settings.get('zoom');
    // Aim for roughly 300 visible tiles regardless of aspect ratio, so a
    // portrait phone gets big tiles (scrolling camera) instead of fitting
    // the whole cave width. Never show fewer than ~8 tiles on the short side.
    const w = Math.max(1, rect.width), h = Math.max(1, rect.height);
    let base = Math.min(Math.sqrt((w * h) / 300), Math.min(w, h) / 8);
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) base = Math.max(base, 34);
    base *= zoom;
    this.ts = Math.max(18, Math.round(Math.min(110, base) * dpr));
    this.light.width = this.cw; this.light.height = this.ch;
    this.buildVignette();
    this.spriteKey = '';
  }

  buildVignette() {
    const v = makeCanvas(this.cw, this.ch);
    const c = v.getContext('2d');
    const g = c.createRadialGradient(this.cw / 2, this.ch / 2, Math.min(this.cw, this.ch) * 0.35, this.cw / 2, this.ch / 2, Math.max(this.cw, this.ch) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.65)');
    c.fillStyle = g; c.fillRect(0, 0, this.cw, this.ch);
    this.vignette = v;
  }

  theme(level) {
    const preset = this.settings.get('colorPreset');
    if (preset === 'custom') {
      const c = this.settings.get('colors');
      return { bg: c.background, dirt: c.dirt, brick: c.brick, steel: c.steel };
    }
    if (preset === 'auto') return LEVEL_THEMES[level?.theme] || LEVEL_THEMES.earth;
    return COLOR_PRESETS[preset] || COLOR_PRESETS.classic;
  }

  ensureSprites(level) {
    const th = this.theme(level);
    const key = `${this.ts}|${th.bg}|${th.dirt}|${th.brick}|${th.steel}`;
    if (key === this.spriteKey) return;
    this.spriteKey = key;
    this.th = th;
    this.sp = buildSprites(this.ts, th);
    const s = this.ts;
    // tunnel floor: very dark dirt texture
    const tun = makeCanvas(s);
    const tc = tun.getContext('2d');
    tc.drawImage(this.sp.dirt[0], 0, 0);
    tc.fillStyle = rgba(th.bg, 0.86); tc.fillRect(0, 0, s, s);
    this.tunnel = tun;
    // dirt edge lips: 0 top, 1 right, 2 bottom, 3 left
    this.edges = [0, 1, 2, 3].map((d) => {
      const c = makeCanvas(s); const x = c.getContext('2d');
      const k = Math.max(2, s * 0.14);
      const g = d === 0 ? x.createLinearGradient(0, 0, 0, k) : d === 2 ? x.createLinearGradient(0, s, 0, s - k)
        : d === 1 ? x.createLinearGradient(s, 0, s - k, 0) : x.createLinearGradient(0, 0, k, 0);
      g.addColorStop(0, d === 0 ? 'rgba(255,230,190,0.35)' : 'rgba(0,0,0,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, s, s);
      return c;
    });
    // rounded inner corners where a tunnel meets dirt on two sides
    this.corners = [0, 1, 2, 3].map((k) => {
      const c = makeCanvas(s); const x = c.getContext('2d');
      const r = Math.max(3, s * 0.22);
      x.save();
      x.translate(s / 2, s / 2); x.rotate((k * Math.PI) / 2); x.translate(-s / 2, -s / 2);
      x.beginPath();
      x.moveTo(0, 0); x.lineTo(r, 0); x.arc(r, r, r, -Math.PI / 2, Math.PI, true); x.closePath();
      x.clip();
      x.drawImage(this.sp.dirt[1], 0, 0);
      x.strokeStyle = 'rgba(0,0,0,0.45)'; x.lineWidth = Math.max(1, s / 24);
      x.beginPath(); x.arc(r, r, r, -Math.PI / 2, Math.PI, true); x.stroke();
      x.restore();
      return c;
    });
    // per-item coloured glows
    this.glows = {};
    for (const k in ITEMS) {
      const c = makeCanvas(64); const x = c.getContext('2d');
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, rgba(ITEMS[k].glow, 0.9)); g.addColorStop(1, rgba(ITEMS[k].glow, 0));
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      this.glows[k] = c;
    }
  }

  // ------------------------------------------------------------ particles
  spawn(p) {
    const max = MAX_PARTICLES[this.settings.get('particles')] ?? 1500;
    if (this.particles.length >= max) return;
    this.particles.push(p);
  }

  burst(x, y, n, opts) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (opts.speed || 3) * (0.3 + Math.random());
      this.spawn({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (opts.up || 0),
        life: 0, max: (opts.life || 0.8) * (0.6 + Math.random() * 0.6),
        color: Array.isArray(opts.color) ? opts.color[(Math.random() * opts.color.length) | 0] : opts.color,
        size: (opts.size || 0.08) * (0.5 + Math.random()), type: opts.type || 'spark', grav: opts.grav ?? 0,
      });
    }
  }

  handleEvents(events, game) {
    const th = this.th || LEVEL_THEMES.earth;
    const shakeOn = this.settings.get('screenShake');
    for (const e of events) {
      const cx = (e.x ?? game.px) + 0.5, cy = (e.y ?? game.py) + 0.5;
      switch (e.type) {
        case 'dig':
          this.lastDig = performance.now();
          this.burst(cx, cy, 7, { color: [th.dirt, shade(th.dirt, -0.3), shade(th.dirt, 0.2)], speed: 2.5, life: 0.5, size: 0.07, type: 'chunk', grav: 14, up: 2 });
          break;
        case 'collect': {
          const col = ITEMS[e.item]?.glow || '#fff';
          this.burst(cx, cy, 16, { color: [col, '#ffffff'], speed: 4, life: 0.7, size: 0.06, type: 'spark' });
          this.spawn({ x: cx, y: cy, vx: 0, vy: 0, life: 0, max: 0.45, color: col, size: 0.5, type: 'ring' });
          break;
        }
        case 'score':
          this.spawn({ x: cx, y: cy - 0.2, vx: 0, vy: -1.6, life: 0, max: 1.0, color: '#fff6c0', text: `+${e.amount}`, type: 'text', size: 0.32 });
          break;
        case 'land':
          if (e.item === T.BOULDER) {
            this.burst(cx, cy + 0.45, 6, { color: 'rgba(190,170,150,0.5)', speed: 1.2, life: 0.6, size: 0.12, type: 'smoke' });
            if (shakeOn) this.shake = Math.max(this.shake, e.hard ? 0.35 : 0.08);
          }
          break;
        case 'push':
          this.burst(cx, cy + 0.45, 3, { color: 'rgba(190,170,150,0.4)', speed: 0.8, life: 0.4, size: 0.1, type: 'smoke' });
          break;
        case 'explode': {
          const cols = e.kind === 'gem' ? ['#ffffff', '#8af0ff', '#b48cff'] : ['#fff3b0', '#ffb030', '#ff5a10', '#ff2a00'];
          this.burst(cx, cy, 45, { color: cols, speed: 7, life: 0.9, size: 0.09, type: 'spark', grav: 3 });
          this.burst(cx, cy, 14, { color: 'rgba(70,60,60,0.55)', speed: 2, life: 1.4, size: 0.35, type: 'smoke', up: 1 });
          if (shakeOn) this.shake = Math.max(this.shake, 0.7);
          this.flash = { color: e.kind === 'gem' ? '#b0e8ff' : '#ffb060', a: 0.25 };
          break;
        }
        case 'hurt':
          this.flash = { color: '#ff2030', a: 0.45 };
          if (shakeOn) this.shake = Math.max(this.shake, 0.5);
          this.spawn({ x: cx, y: cy - 0.3, vx: 0, vy: -1.2, life: 0, max: 1.1, color: '#ff6a6a', text: '-1 ♥', type: 'text', size: 0.36 });
          break;
        case 'shieldBlock':
          this.spawn({ x: cx, y: cy, vx: 0, vy: 0, life: 0, max: 0.5, color: '#b08cff', size: 0.8, type: 'ring' });
          break;
        case 'death':
          this.flash = { color: '#ff3020', a: 0.6 };
          if (shakeOn) this.shake = 1;
          break;
        case 'exitOpen':
          this.flash = { color: '#ffffff', a: 0.35 };
          for (let i = 0; i < game.grid.length; i++) {
            if (game.grid[i] === T.EXIT) {
              const ex = (i % game.w) + 0.5, ey = ((i / game.w) | 0) + 0.5;
              this.burst(ex, ey, 40, { color: ['#8af0ff', '#ffffff', '#b48cff'], speed: 5, life: 1.2, size: 0.08 });
              this.spawn({ x: ex, y: ey, vx: 0, vy: 0, life: 0, max: 0.9, color: '#8af0ff', size: 2.5, type: 'ring' });
            }
          }
          break;
        case 'transmute':
          this.burst(cx, cy, 12, { color: ['#c08cff', '#ffffff'], speed: 3, life: 0.6, size: 0.06 });
          break;
        case 'slimeCrystal':
          this.flash = { color: '#d8f6ff', a: 0.4 };
          break;
        case 'extraLife':
          this.spawn({ x: game.px + 0.5, y: game.py - 0.2, vx: 0, vy: -1.2, life: 0, max: 1.6, color: '#7dffb0', text: t('1 UP!'), type: 'text', size: 0.5 });
          break;
        case 'power':
          this.spawn({ x: game.px + 0.5, y: game.py + 0.5, vx: 0, vy: 0, life: 0, max: 0.7, color: '#ffffff', size: 1.6, type: 'ring' });
          break;
        case 'fuse':
          this.burst(cx + 0.18, cy - 0.44, 2, { color: ['#ffe060', '#ff8020'], speed: 1.5, life: 0.3, size: 0.04, up: 1 });
          break;
        case 'slimeGrow':
          if (Math.random() < 0.4) this.burst(cx, cy, 3, { color: '#7dff6a', speed: 1, life: 0.4, size: 0.05 });
          break;
        default:
          break;
      }
    }
  }

  updateParticles(dt) {
    const ps = this.particles;
    let j = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.life += dt;
      if (p.life >= p.max) continue;
      p.vy += (p.grav || 0) * dt;
      if (p.type === 'smoke') { p.vx *= 0.96; p.vy = p.vy * 0.96 - 0.4 * dt; }
      if (p.type === 'spark') { p.vx *= 0.94; p.vy *= 0.94; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ps[j++] = p;
    }
    ps.length = j;
  }

  drawParticles(ctx, ox, oy) {
    const s = this.ts;
    for (const p of this.particles) {
      const k = p.life / p.max;
      const x = (p.x * s) - ox, y = (p.y * s) - oy;
      switch (p.type) {
        case 'text':
          ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
          ctx.font = `800 ${Math.round(p.size * s)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.lineWidth = Math.max(2, s / 16);
          ctx.strokeStyle = 'rgba(0,0,0,0.7)';
          ctx.strokeText(p.text, x, y);
          ctx.fillStyle = p.color;
          ctx.fillText(p.text, x, y);
          break;
        case 'ring':
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, s * 0.06 * (1 - k));
          ctx.beginPath(); ctx.arc(x, y, p.size * s * (0.3 + k), 0, 7); ctx.stroke();
          break;
        case 'smoke':
          ctx.globalAlpha = (1 - k) * 0.8;
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.arc(x, y, p.size * s * (0.6 + k), 0, 7); ctx.fill();
          break;
        case 'chunk':
          ctx.globalAlpha = 1 - k * k;
          ctx.fillStyle = p.color;
          ctx.fillRect(x - p.size * s / 2, y - p.size * s / 2, p.size * s, p.size * s);
          break;
        default: // spark
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = p.color;
          ctx.globalCompositeOperation = 'lighter';
          ctx.beginPath(); ctx.arc(x, y, Math.max(1, p.size * s * (1 - k * 0.5)), 0, 7); ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
      }
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------ frame
  /**
   * @param {import('./engine.js').Game} g
   * @param {number} alpha interpolation 0..1 between previous and current tick
   * @param {object} [opt] {demoCam:{x,y}} for the attract mode
   */
  render(g, alpha, opt = {}) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastNow) / 1000);
    this.lastNow = now;
    const t = now / 1000;
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc > 0.5) { this.fps = Math.round(this.fpsN / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; }

    this.ensureSprites(g.level);
    const { ctx, ts: s, sp } = this;
    const { w, h, grid, ox, oy, flags } = g;
    const inv = 1 - alpha;

    // camera
    const pi = g.py * w + g.px;
    let tx, ty;
    if (opt.demoCam) { tx = opt.demoCam.x * s; ty = opt.demoCam.y * s; }
    else {
      tx = (g.px + ox[pi] * inv + 0.5) * s;
      ty = (g.py + oy[pi] * inv + 0.5) * s;
    }
    const worldW = w * s, worldH = h * s;
    const clampC = (v, view, world) => (world <= view ? world / 2 : Math.max(view / 2, Math.min(world - view / 2, v)));
    tx = clampC(tx, this.cw, worldW); ty = clampC(ty, this.ch, worldH);
    if (!this.cam.init || opt.snap) { this.cam.x = tx; this.cam.y = ty; this.cam.init = true; }
    const smooth = this.settings.get('smoothCamera') ? 1 - Math.exp(-dt * 7) : 1;
    this.cam.x += (tx - this.cam.x) * smooth;
    this.cam.y += (ty - this.cam.y) * smooth;
    let camX = this.cam.x - this.cw / 2, camY = this.cam.y - this.ch / 2;
    if (this.shake > 0) {
      const m = this.shake * s * 0.25;
      camX += (Math.random() - 0.5) * m; camY += (Math.random() - 0.5) * m;
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    camX = Math.round(camX); camY = Math.round(camY);

    // background
    ctx.fillStyle = this.th.bg;
    ctx.fillRect(0, 0, this.cw, this.ch);

    const x0 = Math.max(0, Math.floor(camX / s) - 1), y0 = Math.max(0, Math.floor(camY / s) - 1);
    const x1 = Math.min(w - 1, Math.ceil((camX + this.cw) / s) + 1), y1 = Math.min(h - 1, Math.ceil((camY + this.ch) / s) + 1);

    // pass 1: terrain
    const trans = g.transmuter;
    const transFrame = trans.state === 'active' ? 1 + (((t * 8) | 0) % 5) : 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        const c = grid[i];
        const px = x * s - camX, py = y * s - camY;
        if (c === T.DIRT) {
          ctx.drawImage(sp.dirt[(x * 7 + y * 13) & 3], px, py);
          if (y > 0 && grid[i - w] !== T.DIRT) ctx.drawImage(this.edges[0], px, py);
          if (x < w - 1 && grid[i + 1] !== T.DIRT) ctx.drawImage(this.edges[1], px, py);
          if (y < h - 1 && grid[i + w] !== T.DIRT) ctx.drawImage(this.edges[2], px, py);
          if (x > 0 && grid[i - 1] !== T.DIRT) ctx.drawImage(this.edges[3], px, py);
        } else if (c === T.BRICK) ctx.drawImage(sp.brick, px, py);
        else if (c === T.STEEL) ctx.drawImage(sp.steel, px, py);
        else if (c === T.TRANSMUTE) ctx.drawImage(sp.transmute[transFrame], px, py);
        else {
          ctx.drawImage(this.tunnel, px, py);
          if (y > 0 && y < h - 1 && x > 0 && x < w - 1) {
            const up = grid[i - w] === T.DIRT, rt = grid[i + 1] === T.DIRT, dn = grid[i + w] === T.DIRT, lf = grid[i - 1] === T.DIRT;
            if (up && lf) ctx.drawImage(this.corners[0], px, py);
            if (up && rt) ctx.drawImage(this.corners[1], px, py);
            if (dn && rt) ctx.drawImage(this.corners[2], px, py);
            if (dn && lf) ctx.drawImage(this.corners[3], px, py);
          }
        }
      }
    }

    // pass 2: actors
    const colors = this.settings.get('colors');
    let playerDrawn = false;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        const c = grid[i];
        if (c <= T.STEEL || c === T.TRANSMUTE) continue;
        const px = (x + ox[i] * inv) * s - camX, py = (y + oy[i] * inv) * s - camY;
        const seed = g.dir[i];
        if (c === T.BOULDER) {
          const ang = ((g.aux[i] & 0xff) / 256) * Math.PI * 2 + ox[i] * inv * (Math.PI / 2);
          ctx.save();
          ctx.translate(px + s / 2, py + s / 2); ctx.rotate(ang);
          ctx.drawImage(sp.boulder[seed % 3], -s / 2, -s / 2);
          ctx.restore();
        } else if (isCollectible(c)) {
          const falling = flags[i] & 1;
          const bob = falling ? 0 : Math.sin(t * 2.4 + seed) * s * 0.035;
          const it = ITEMS[c];
          if (it.kind !== 'gem' || c === T.DIAMOND) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.22 + 0.12 * Math.sin(t * 3 + seed);
            ctx.drawImage(this.glows[c], px - s * 0.2, py - s * 0.2 + bob, s * 1.4, s * 1.4);
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
          }
          if (c === T.QUICKSILVER) {
            const k = 1 + Math.sin(t * 6 + seed) * 0.05;
            ctx.drawImage(sp.item[c], px + s * (1 - k) / 2, py + s * (1 - 1 / k) / 2 + bob, s * k, s / k);
          } else ctx.drawImage(sp.item[c], px, py + bob);
          // twinkle
          const tw = (t * 1.3 + seed * 0.37) % 3;
          if (tw < 0.35 && it.kind === 'gem') {
            const a = Math.sin((tw / 0.35) * Math.PI);
            ctx.globalAlpha = a;
            sparkleStar(ctx, px + s * (0.3 + (seed % 5) * 0.08), py + s * (0.28 + (seed % 3) * 0.1) + bob, s * 0.16 * a, '#ffffff');
            ctx.globalAlpha = 1;
          }
        } else if (c === T.PLAYER) {
          playerDrawn = true;
          this.drawPlayerAt(ctx, g, px, py, t, colors);
        } else if (c === T.EMBER) drawEmber(ctx, px, py, s, t, seed);
        else if (c === T.PRISM) drawPrism(ctx, px, py, s, t, seed);
        else if (c === T.SLIME) {
          const nb = (grid[i - w] === T.SLIME ? 1 : 0) | (grid[i + 1] === T.SLIME ? 2 : 0) | (grid[i + w] === T.SLIME ? 4 : 0) | (grid[i - 1] === T.SLIME ? 8 : 0);
          drawSlime(ctx, px, py, s, g.powers.freeze > 0 ? 0 : t, seed, nb);
        } else if (c === T.EXIT) drawExit(ctx, px, py, s, t, g.exitOpen);
        else if (c === T.BOMB) drawBomb(ctx, px, py, s, t, g.aux[i]);
        else if (c === T.EXPLOSION) drawExplosion(ctx, px, py, s, g.aux[i] & 15, g.aux[i] >> 4);
      }
    }
    void playerDrawn;

    // freeze tint on enemies
    if (g.powers.freeze > 0) {
      ctx.fillStyle = 'rgba(150,200,255,0.08)';
      ctx.fillRect(0, 0, this.cw, this.ch);
    }

    this.updateParticles(dt);
    this.drawParticles(ctx, camX, camY);

    if (g.level.dark && !opt.demoCam) this.drawDarkness(g, camX, camY, x0, y0, x1, y1, inv, t);

    if (this.settings.get('vignette')) ctx.drawImage(this.vignette, 0, 0);

    if (this.flash) {
      ctx.globalAlpha = this.flash.a;
      ctx.fillStyle = this.flash.color;
      ctx.fillRect(0, 0, this.cw, this.ch);
      ctx.globalAlpha = 1;
      this.flash.a -= dt * 1.5;
      if (this.flash.a <= 0) this.flash = null;
    }

    if (this.settings.get('showFps')) {
      ctx.font = `${12 * this.dpr}px monospace`;
      ctx.fillStyle = '#0f0'; ctx.textAlign = 'left';
      ctx.fillText(`${this.fps} fps`, 8 * this.dpr, this.ch - 8 * this.dpr);
    }
  }

  drawPlayerAt(ctx, g, px, py, t, colors) {
    const s = this.ts;
    const hurt = g.invuln > 0;
    if (hurt && ((t * 12) | 0) % 2 === 0) return; // blink while invulnerable
    drawPlayer(ctx, px, py, s, {
      time: t, facing: g.facing, lastHoriz: g.lastHoriz, moving: g.moving && g.state === 'playing',
      digging: performance.now() - this.lastDig < 180, hurt,
    }, colors);
    if (g.powers.shield > 0) {
      const left = g.powers.shield;
      if (left > 15 || ((t * 8) | 0) % 2) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const gr = ctx.createRadialGradient(px + s / 2, py + s / 2, s * 0.3, px + s / 2, py + s / 2, s * 0.62);
        gr.addColorStop(0, 'rgba(160,112,255,0)'); gr.addColorStop(0.8, 'rgba(160,112,255,0.35)'); gr.addColorStop(1, 'rgba(220,200,255,0.7)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, s * 0.62, 0, 7); ctx.fill();
        ctx.restore();
      }
    }
    if (g.powers.speed > 0) {
      ctx.strokeStyle = 'rgba(220,240,255,0.5)'; ctx.lineWidth = Math.max(1, s / 30);
      const d = g.lastHoriz === 1 ? -1 : 1;
      for (let k = 0; k < 3; k++) {
        const yy = py + s * (0.35 + k * 0.15);
        ctx.beginPath(); ctx.moveTo(px + s / 2 + d * s * 0.35, yy); ctx.lineTo(px + s / 2 + d * s * (0.55 + Math.random() * 0.2), yy); ctx.stroke();
      }
    }
    if (g.powers.magnet > 0) {
      ctx.strokeStyle = `rgba(255,90,90,${0.25 + 0.2 * Math.sin(t * 6)})`;
      ctx.lineWidth = Math.max(1, s / 40);
      for (let k = 1; k <= 2; k++) {
        ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, s * (0.7 + k * 0.45 + ((t * 1.5) % 0.45)), 0, 7); ctx.stroke();
      }
    }
  }

  drawDarkness(g, camX, camY, x0, y0, x1, y1, inv, t) {
    const s = this.ts;
    const lc = this.light.getContext('2d');
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, this.cw, this.ch);
    lc.fillStyle = 'rgba(2,3,8,0.96)';
    lc.fillRect(0, 0, this.cw, this.ch);
    lc.globalCompositeOperation = 'destination-out';
    const glow = this.sp.glow;
    const L = (x, y, r, a = 1) => {
      lc.globalAlpha = a;
      lc.drawImage(glow, x - r, y - r, r * 2, r * 2);
    };
    const { w, grid, ox, oy } = g;
    const pi = g.py * w + g.px;
    const ppx = (g.px + ox[pi] * inv + 0.5) * s - camX, ppy = (g.py + oy[pi] * inv + 0.5) * s - camY;
    const flick = 1 + Math.sin(t * 17) * 0.015 + Math.sin(t * 5.3) * 0.02;
    if (g.state === 'playing' || g.state === 'complete') {
      L(ppx, ppy, s * 3.8 * flick, 1);
      L(ppx, ppy, s * 2.2, 1);
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x, c = grid[i];
        const cx = (x + ox[i] * inv + 0.5) * s - camX, cy = (y + oy[i] * inv + 0.5) * s - camY;
        if (c === T.EMBER) L(cx, cy, s * 1.6, 0.9);
        else if (c === T.PRISM) L(cx, cy, s * 1.2, 0.7);
        else if (c === T.EXPLOSION) L(cx, cy, s * 2.4, 1);
        else if (c === T.EXIT && g.exitOpen) L(cx, cy, s * 2.2, 1);
        else if (c === T.SLIME) L(cx, cy, s * 0.8, 0.35);
        else if (c === T.BOMB) L(cx, cy, s * 1.0, 0.6);
        else if (isCollectible(c) && ((t * 1.3 + g.dir[i] * 0.37) % 3) < 0.35) L(cx, cy, s * 0.5, 0.7);
      }
    }
    lc.globalAlpha = 1;
    this.ctx.drawImage(this.light, 0, 0);
  }
}
