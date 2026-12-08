// Game simulation: a deterministic, tick-based cellular cave model.
// The renderer interpolates between ticks for smooth movement.

import { T, LEGEND, ITEMS, POWERS, DIFFICULTIES, isCollectible, isFallable, isRounded, isEnemy } from './tiles.js';

export const F_FALLING = 1;
export const F_SCANNED = 2;

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

// small fast seeded PRNG
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EXPLO_FIRE = 1, EXPLO_GEM = 2;
const EXTRA_LIFE_EVERY = 10000;

export class Game {
  /**
   * @param {object[]} levels level definitions from /api/levels
   * @param {string} difficulty key of DIFFICULTIES
   * @param {number} startLevel 0-based index
   */
  constructor(levels, difficulty, startLevel = 0) {
    this.levels = levels;
    this.diffKey = difficulty;
    this.diff = DIFFICULTIES[difficulty] || DIFFICULTIES.normal;
    this.lives = this.diff.lives;
    this.maxHp = this.diff.hp;
    this.score = 0;
    this.totalGems = 0;
    this.nextLifeAt = EXTRA_LIFE_EVERY;
    this.events = [];
    this.loadLevel(startLevel);
  }

  get tickMs() { return this.diff.tickMs; }

  loadLevel(index) {
    const L = this.levels[index];
    this.levelIndex = index;
    this.level = L;
    const w = (this.w = L.width), h = (this.h = L.height);
    const n = w * h;
    this.grid = new Uint8Array(n);
    this.flags = new Uint8Array(n);
    this.dir = new Uint8Array(n);   // enemy direction / visual variant
    this.aux = new Int16Array(n);   // boulder angle, timers, explosion kind
    this.ox = new Int8Array(n);     // animation offsets (cells) of last move
    this.oy = new Int8Array(n);
    this.rng = mulberry32(0x9e3779b9 ^ (index * 7919) ^ this.diffKey.length);
    for (let y = 0; y < h; y++) {
      const row = L.map[y];
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const t = LEGEND[row[x]] ?? T.DIRT;
        this.grid[i] = t;
        this.dir[i] = ((x * 73856093) ^ (y * 19349663)) & 0xff;
        if (t === T.PLAYER) { this.px = x; this.py = y; }
        if (isEnemy(t)) this.dir[i] = t === T.EMBER ? 3 : 1;
      }
    }
    this.hp = this.maxHp;
    this.bombs = 0;
    const base = L.required;
    let req = Math.max(1, Math.round(base * this.diff.quota));
    if (!L.unbounded && L.available > 0) req = Math.min(req, L.available);
    this.required = req;
    this.collected = 0;
    this.exitOpen = false;
    this.timeLeft = Math.round(L.time * this.diff.time);
    this.tickCount = 0;
    this.state = 'playing'; // playing | dying | complete | over | won
    this.stateTimer = 0;
    this.facing = 1;
    this.lastHoriz = 1;
    this.moving = false;
    this.pushCount = 0;
    this.invuln = 0;
    this.powers = { double: 0, shield: 0, magnet: 0, speed: 0, freeze: 0, gravity: 0 };
    this.transmuter = { state: 'dormant', ticks: 0 };
    this.slimeRate = (L.slimeRate || 0.04) * this.diff.slime;
    this.slimeMax = L.slimeMax || 160;
    this.levelScoreStart = this.score;
    this.lastWarnSecond = -1;
    this.events.push({ type: 'levelStart' });
  }

  secondsToTicks(s) { return Math.round((s * 1000) / this.tickMs); }
  idx(x, y) { return y * this.w + x; }
  emit(e) { this.events.push(e); }

  // ---------------------------------------------------------- moving
  move(from, to) {
    const w = this.w;
    const fx = from % w, fy = (from / w) | 0, tx = to % w, ty = (to / w) | 0;
    this.grid[to] = this.grid[from];
    this.aux[to] = this.aux[from];
    this.dir[to] = this.dir[from];
    this.flags[to] = (this.flags[from] & F_FALLING) | F_SCANNED;
    this.ox[to] = this.ox[from] + (fx - tx);
    this.oy[to] = this.oy[from] + (fy - ty);
    this.grid[from] = T.EMPTY;
    this.flags[from] = 0;
    this.aux[from] = 0;
    this.ox[from] = 0;
    this.oy[from] = 0;
  }

  addScore(base, x, y) {
    let s = Math.round(base * this.diff.score * (this.powers.double > 0 ? 2 : 1));
    if (s <= 0) return 0;
    this.score += s;
    while (this.score >= this.nextLifeAt) {
      this.nextLifeAt += EXTRA_LIFE_EVERY;
      this.lives++;
      this.emit({ type: 'extraLife', reason: 'score' });
    }
    if (x !== undefined) this.emit({ type: 'score', x, y, amount: s });
    return s;
  }

  // ---------------------------------------------------------- input-driven
  /**
   * Advance the simulation by one tick.
   * @param {{dir:number, grab:boolean, bomb:boolean}} input
   */
  tick(input) {
    this.ox.fill(0);
    this.oy.fill(0);
    this.tickCount++;
    for (let i = 0; i < this.flags.length; i++) this.flags[i] &= ~F_SCANNED;

    if (this.state === 'dying') {
      this.updateWorld();
      if (--this.stateTimer <= 0) this.afterDeath();
      return;
    }
    if (this.state === 'over' || this.state === 'won') { this.updateWorld(); return; }
    if (this.state !== 'playing') return;

    // timers
    const dt = this.tickMs / 1000;
    this.timeLeft -= dt;
    const sec = Math.ceil(this.timeLeft);
    if (sec <= 10 && sec !== this.lastWarnSecond && sec > 0) {
      this.lastWarnSecond = sec;
      this.emit({ type: 'timeWarn', seconds: sec });
    }
    for (const k in this.powers) {
      if (this.powers[k] > 0 && --this.powers[k] === 0) this.emit({ type: 'powerEnd', power: k });
    }
    if (this.invuln > 0) this.invuln--;

    this.updatePlayer(input);
    if (this.state === 'playing' && this.powers.speed > 0) {
      this.updatePlayer({ dir: input.dir, grab: input.grab, bomb: false });
    }
    this.updateWorld();

    if (this.state === 'playing' && this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.emit({ type: 'timeUp' });
      this.kill('time');
    }
  }

  updatePlayer(input) {
    if (this.state !== 'playing') return;
    const w = this.w;
    const pi = this.idx(this.px, this.py);
    if (this.grid[pi] !== T.PLAYER) return; // safety
    this.moving = false;

    if (input.bomb) this.placeBomb();

    const d = input.dir;
    if (d < 0) { this.pushCount = 0; return; }
    this.facing = d;
    if (d === 1 || d === 3) this.lastHoriz = d;
    const tx = this.px + DX[d], ty = this.py + DY[d];
    const ti = this.idx(tx, ty);
    const t = this.grid[ti];
    const grab = input.grab;

    const step = () => {
      this.move(pi, ti);
      this.px = tx; this.py = ty;
      this.moving = true;
    };

    if (t === T.EMPTY || t === T.DIRT) {
      if (t === T.DIRT) {
        this.emit({ type: 'dig', x: tx, y: ty });
        if (grab) { this.grid[ti] = T.EMPTY; return; }
      }
      if (!grab) step();
      this.pushCount = 0;
      return;
    }
    if (isCollectible(t)) {
      if ((this.flags[ti] & F_FALLING) && d === 0) return; // can't grab a falling item from below
      this.collect(ti, tx, ty);
      this.grid[ti] = T.EMPTY;
      this.flags[ti] = 0;
      if (!grab) step();
      return;
    }
    if (t === T.EXIT && this.exitOpen && !grab) {
      step();
      this.completeLevel();
      return;
    }
    if (t === T.BOULDER && (d === 1 || d === 3) && !grab) {
      const bi = this.idx(tx + DX[d], ty);
      if (this.grid[bi] === T.EMPTY && !(this.flags[ti] & F_FALLING)) {
        if (++this.pushCount >= 2) {
          this.move(ti, bi);
          this.aux[bi] = (this.aux[bi] + (d === 1 ? 64 : -64)) & 0xff;
          step();
          this.pushCount = 0;
          this.emit({ type: 'push', x: tx, y: ty });
        }
        return;
      }
    }
    this.pushCount = 0;
  }

  placeBomb() {
    if (this.bombs <= 0) return;
    const d = this.facing;
    const tx = this.px + DX[d], ty = this.py + DY[d];
    const ti = this.idx(tx, ty);
    const t = this.grid[ti];
    if (t !== T.EMPTY && t !== T.DIRT) { this.emit({ type: 'denied' }); return; }
    this.bombs--;
    this.grid[ti] = T.BOMB;
    this.aux[ti] = this.secondsToTicks(2.2);
    this.flags[ti] = F_SCANNED;
    this.emit({ type: 'bombPlaced', x: tx, y: ty });
  }

  collect(i, x, y) {
    const t = this.grid[i];
    const it = ITEMS[t];
    if (!it) return;
    this.totalGems++;
    if (it.quota) {
      this.collected++;
      if (!this.exitOpen && this.collected >= this.required) {
        this.exitOpen = true;
        this.emit({ type: 'exitOpen' });
      }
    }
    const pts = this.addScore(it.score, x, y);
    // Gems collected after the quota is reached are worth a bonus.
    if (it.quota && this.collected > this.required) this.addScore(it.score / 2);
    this.emit({ type: 'collect', x, y, item: t, points: pts });
    switch (it.power) {
      case 'heal':
        if (this.hp < this.maxHp + 3) this.hp++;
        break;
      case 'life':
        this.lives++;
        this.emit({ type: 'extraLife', reason: 'opal' });
        break;
      case 'time':
        this.timeLeft += 20;
        break;
      case 'bomb':
        this.bombs = Math.min(9, this.bombs + 1);
        break;
      case undefined:
        break;
      default: {
        const p = POWERS[it.power];
        this.powers[it.power] = this.secondsToTicks(p.seconds);
        this.emit({ type: 'power', power: it.power });
      }
    }
  }

  // ---------------------------------------------------------- damage
  hurt(cause) {
    if (this.state !== 'playing') return;
    if (this.powers.shield > 0) { this.emit({ type: 'shieldBlock', x: this.px, y: this.py }); return; }
    if (this.invuln > 0) return;
    this.hp--;
    this.emit({ type: 'hurt', cause, x: this.px, y: this.py });
    if (this.hp <= 0) {
      this.kill(cause);
    } else {
      this.invuln = this.secondsToTicks(this.diff.invuln);
    }
  }

  kill(cause) {
    if (this.state !== 'playing') return;
    this.hp = 0;
    this.state = 'dying';
    this.stateTimer = this.secondsToTicks(2.0);
    this.deathCause = cause;
    this.emit({ type: 'death', cause, x: this.px, y: this.py });
    const pi = this.idx(this.px, this.py);
    if (this.grid[pi] === T.PLAYER) this.grid[pi] = T.EMPTY;
    this.explode(this.px, this.py, EXPLO_FIRE, true);
  }

  afterDeath() {
    this.lives--;
    if (this.lives <= 0) {
      this.lives = 0;
      this.state = 'over';
      this.emit({ type: 'gameOver' });
      return;
    }
    // the score is kept, the cave is restarted from scratch
    this.loadLevel(this.levelIndex);
    this.emit({ type: 'retry' });
  }

  completeLevel() {
    this.state = 'complete';
    const timeBonus = Math.floor(this.timeLeft) * 5;
    const hpBonus = this.hp * 50;
    this.bonus = { time: timeBonus, hp: hpBonus };
    this.addScore(timeBonus + hpBonus);
    this.emit({ type: 'complete' });
  }

  /** Called by the UI to continue after the level-complete screen. */
  nextLevel() {
    if (this.levelIndex + 1 >= this.levels.length) {
      this.state = 'won';
      this.emit({ type: 'won' });
      return false;
    }
    this.loadLevel(this.levelIndex + 1);
    return true;
  }

  // ---------------------------------------------------------- world
  updateWorld() {
    const { w, h, grid, flags } = this;
    const frozen = this.powers.freeze > 0;
    const enemyTurn = this.tickCount % this.diff.enemyEvery === 0;
    let slimeCount = 0, slimeCanGrow = false;

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (flags[i] & F_SCANNED) continue;
        const t = grid[i];
        if (t === T.EMPTY || t === T.DIRT || t === T.STEEL || t === T.BRICK) continue;
        if (isFallable(t)) this.updateFalling(i);
        else if (isEnemy(t)) { if (!frozen) this.updateEnemy(i, enemyTurn); }
        else if (t === T.SLIME) {
          slimeCount++;
          if (this.slimeCanGrowAt(i)) slimeCanGrow = true;
          if (!frozen) this.updateSlime(i);
        } else if (t === T.EXPLOSION) this.updateExplosion(i);
        else if (t === T.BOMB) {
          if (--this.aux[i] <= 0) this.explode(x, y, EXPLO_FIRE, false, true);
          else if (this.aux[i] % 4 === 0) this.emit({ type: 'fuse', x, y });
        }
      }
    }

    if (slimeCount > 0) {
      if (slimeCount > this.slimeMax) this.transformSlime(T.BOULDER);
      else if (!slimeCanGrow) this.transformSlime(T.DIAMOND);
    }

    if (this.transmuter.state === 'active' && --this.transmuter.ticks <= 0) {
      this.transmuter.state = 'expired';
      this.emit({ type: 'transmuterOff' });
    }

    if (this.state === 'playing' && this.powers.magnet > 0 && this.tickCount % 2 === 0) this.magnetPull();
  }

  updateFalling(i) {
    const { w, grid, flags } = this;
    const t = grid[i];
    if (this.powers.gravity > 0) { flags[i] &= ~F_FALLING; return; }
    const below = i + w;
    const bt = grid[below];
    const falling = flags[i] & F_FALLING;

    if (bt === T.EMPTY) {
      flags[i] |= F_FALLING;
      this.move(i, below);
      return;
    }
    if (falling) {
      if (bt === T.PLAYER) {
        if (isCollectible(t)) {
          const x = below % w, y = (below / w) | 0;
          this.collect(i, x, y);
          grid[i] = T.EMPTY; flags[i] = 0;
        } else {
          flags[i] &= ~F_FALLING;
          this.emit({ type: 'land', x: i % w, y: (i / w) | 0, item: t, hard: true });
          this.hurt('boulder');
        }
        return;
      }
      if (isEnemy(bt)) {
        this.explode(below % w, (below / w) | 0, bt === T.PRISM ? EXPLO_GEM : EXPLO_FIRE);
        return;
      }
      if (bt === T.TRANSMUTE && this.transmuter.state !== 'expired') {
        if (this.transmuter.state === 'dormant') {
          this.transmuter.state = 'active';
          this.transmuter.ticks = this.secondsToTicks(this.level.transmuteTime || 20);
          this.emit({ type: 'transmuterOn' });
        }
        const out = below + w;
        if (grid[out] === T.EMPTY) {
          grid[out] = this.transmute(t);
          flags[out] = F_FALLING | F_SCANNED;
          this.oy[out] = -2;
          this.dir[out] = this.dir[i];
          this.emit({ type: 'transmute', x: out % w, y: (out / w) | 0 });
        }
        grid[i] = T.EMPTY; flags[i] = 0;
        return;
      }
    }
    // roll off rounded things
    if (isRounded(bt) && !(flags[below] & F_FALLING)) {
      if (grid[i - 1] === T.EMPTY && grid[below - 1] === T.EMPTY) {
        flags[i] |= F_FALLING;
        if (t === T.BOULDER) this.aux[i] = (this.aux[i] - 64) & 0xff;
        this.move(i, i - 1);
        return;
      }
      if (grid[i + 1] === T.EMPTY && grid[below + 1] === T.EMPTY) {
        flags[i] |= F_FALLING;
        if (t === T.BOULDER) this.aux[i] = (this.aux[i] + 64) & 0xff;
        this.move(i, i + 1);
        return;
      }
    }
    if (falling) {
      flags[i] &= ~F_FALLING;
      this.emit({ type: 'land', x: i % w, y: (i / w) | 0, item: t });
    }
  }

  transmute(t) {
    if (t === T.BOULDER) {
      const r = this.rng();
      return r < 0.55 ? T.EMERALD : r < 0.8 ? T.RUBY : r < 0.95 ? T.SAPPHIRE : T.DIAMOND;
    }
    return T.BOULDER;
  }

  isFree(i) { return this.grid[i] === T.EMPTY; }

  updateEnemy(i, canMove) {
    const { w, grid } = this;
    const t = grid[i];
    // touching the player or slime makes it explode
    for (let d = 0; d < 4; d++) {
      const n = i + DX[d] + DY[d] * w;
      if ((grid[n] === T.PLAYER && this.state === 'playing') || grid[n] === T.SLIME) {
        this.explode(i % w, (i / w) | 0, t === T.PRISM ? EXPLO_GEM : EXPLO_FIRE);
        return;
      }
    }
    if (!canMove) return;
    const d = this.dir[i];
    const pref = t === T.EMBER ? (d + 3) & 3 : (d + 1) & 3;   // ember: left wall, prism: right wall
    const other = t === T.EMBER ? (d + 1) & 3 : (d + 3) & 3;
    const np = i + DX[pref] + DY[pref] * w;
    if (this.isFree(np)) { this.dir[i] = pref; this.move(i, np); return; }
    const nf = i + DX[d] + DY[d] * w;
    if (this.isFree(nf)) { this.move(i, nf); return; }
    this.dir[i] = other;
  }

  slimeCanGrowAt(i) {
    const { w, grid } = this;
    for (let d = 0; d < 4; d++) {
      const t = grid[i + DX[d] + DY[d] * w];
      if (t === T.EMPTY || t === T.DIRT) return true;
    }
    return false;
  }

  updateSlime(i) {
    if (this.rng() >= this.slimeRate) return;
    const { w, grid, flags } = this;
    const d = (this.rng() * 4) | 0;
    const n = i + DX[d] + DY[d] * w;
    if (grid[n] === T.EMPTY || grid[n] === T.DIRT) {
      grid[n] = T.SLIME;
      flags[n] = F_SCANNED;
      this.emit({ type: 'slimeGrow', x: n % w, y: (n / w) | 0 });
    }
  }

  transformSlime(into) {
    const { grid, flags } = this;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === T.SLIME) { grid[i] = into; flags[i] = F_SCANNED; }
    }
    this.emit({ type: into === T.DIAMOND ? 'slimeCrystal' : 'slimeStone' });
  }

  explode(cx, cy, kind, silentPlayer = false, isBomb = false) {
    const { w, grid, flags, aux } = this;
    const chain = [];
    let hitPlayer = false;
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - 1; x <= cx + 1; x++) {
        if (x < 0 || y < 0 || x >= w || y >= this.h) continue;
        const i = y * w + x;
        const t = grid[i];
        if (t === T.STEEL || t === T.EXIT) continue;
        if (t === T.PLAYER) { hitPlayer = true; continue; }
        if ((x !== cx || y !== cy) && (isEnemy(t) || t === T.BOMB)) {
          chain.push([x, y, t === T.PRISM ? EXPLO_GEM : EXPLO_FIRE]);
        }
        grid[i] = T.EXPLOSION;
        flags[i] = F_SCANNED;
        aux[i] = kind * 16 + 5; // 5 animation steps
      }
    }
    this.emit({ type: 'explode', x: cx, y: cy, kind: kind === EXPLO_GEM ? 'gem' : 'fire', bomb: isBomb });
    if (hitPlayer && !silentPlayer) this.hurt('explosion');
    for (const [x, y, k] of chain) {
      const i = y * w + x;
      grid[i] = T.EMPTY; // the cell already burns; ensure re-explosion works
      this.explode(x, y, k);
    }
  }

  updateExplosion(i) {
    const a = --this.aux[i];
    if ((a & 15) <= 0) {
      const kind = a >> 4;
      this.grid[i] = kind === EXPLO_GEM ? T.DIAMOND : T.EMPTY;
      this.aux[i] = 0;
      this.flags[i] = F_SCANNED;
    }
  }

  magnetPull() {
    const { w, h, grid, flags } = this;
    const R = 4;
    const cand = [];
    for (let y = Math.max(1, this.py - R); y <= Math.min(h - 2, this.py + R); y++) {
      for (let x = Math.max(1, this.px - R); x <= Math.min(w - 2, this.px + R); x++) {
        const i = y * w + x;
        if (isCollectible(grid[i]) && !(flags[i] & F_FALLING)) {
          cand.push([Math.abs(x - this.px) + Math.abs(y - this.py), x, y]);
        }
      }
    }
    cand.sort((a, b) => a[0] - b[0]);
    for (const [dist, x, y] of cand) {
      const i = y * w + x;
      if (dist === 1) {
        this.collect(i, x, y);
        grid[i] = T.EMPTY; flags[i] = 0;
        this.emit({ type: 'magnetGrab', x, y });
        continue;
      }
      const sx = Math.sign(this.px - x), sy = Math.sign(this.py - y);
      const opts = Math.abs(this.px - x) >= Math.abs(this.py - y) ? [[sx, 0], [0, sy]] : [[0, sy], [sx, 0]];
      for (const [dx, dy] of opts) {
        if (dx === 0 && dy === 0) continue;
        const n = (y + dy) * w + (x + dx);
        if (grid[n] === T.EMPTY) { this.move(i, n); break; }
      }
    }
  }

  // ---------------------------------------------------------- helpers
  /** Drain and return pending events. */
  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  levelNumber() { return this.levelIndex + 1; }
}

export { DX, DY };
