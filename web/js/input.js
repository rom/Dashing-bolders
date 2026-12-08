// Keyboard and touch input mapped through the configurable key bindings.

const DIRS = { up: 0, right: 1, down: 2, left: 3 };

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.held = new Set();      // actions currently held
    this.order = [];            // direction actions in press order (last wins)
    this.pressed = new Set();   // edge-triggered actions since last poll
    this.capture = null;        // callback while rebinding a key
    this.enabled = true;
    this.touchDir = -1;
    this.touchGrab = false;
    this.buildMap();
    settings.onChange((k) => { if (k === 'keys' || k === '*') this.buildMap(); });

    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.clear());
  }

  buildMap() {
    this.map = new Map();
    const keys = this.settings.get('keys');
    for (const action in keys) for (const code of keys[action]) if (code) this.map.set(code, action);
  }

  clear() {
    this.held.clear();
    this.order = [];
    this.pressed.clear();
  }

  onKey(e, down) {
    if (this.capture && down) {
      e.preventDefault();
      const cb = this.capture;
      this.capture = null;
      cb(e.code === 'Escape' ? null : e.code);
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const action = this.map.get(e.code);
    if (!action) return;
    if (this.enabled || action === 'pause') e.preventDefault();
    if (down) {
      if (!this.held.has(action)) {
        this.pressed.add(action);
        if (action in DIRS) this.order.push(action);
      }
      this.held.add(action);
    } else {
      this.held.delete(action);
      this.order = this.order.filter((a) => a !== action);
    }
  }

  /** Take an edge-triggered press. */
  take(action) {
    const had = this.pressed.has(action);
    this.pressed.delete(action);
    return had;
  }

  /** Current direction: 0 up, 1 right, 2 down, 3 left, -1 none. */
  direction() {
    if (this.touchDir >= 0) return this.touchDir;
    for (let i = this.order.length - 1; i >= 0; i--) {
      if (this.held.has(this.order[i])) return DIRS[this.order[i]];
    }
    // a key tapped and released between two ticks still counts once
    for (const a in DIRS) if (this.pressed.has(a)) { this.pressed.delete(a); return DIRS[a]; }
    return -1;
  }

  /** Snapshot for one game tick. */
  poll() {
    return {
      dir: this.direction(),
      grab: this.held.has('grab') || this.touchGrab,
      bomb: this.take('bomb'),
    };
  }

  captureNext(cb) { this.capture = cb; }

  /** Wire up the on-screen touch pad. */
  attachTouch(root) {
    // D-pad: one handler for the whole pad. The direction comes from the
    // finger's position relative to the pad centre, so sliding the thumb
    // from "left" to "up" changes direction without lifting it.
    const pad = root.querySelector('.dpad');
    const padBtns = pad ? [...pad.querySelectorAll('[data-dir]')] : [];
    let padId = null;
    const mark = (d) => padBtns.forEach((b) => b.classList.toggle('active', DIRS[b.dataset.dir] === d));
    const padDir = (e) => {
      const r = pad.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      if (Math.hypot(dx, dy) < r.width * 0.12) return -1; // dead zone in the middle
      return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
    };
    const padSet = (d) => { this.touchDir = d; mark(d); };
    if (pad) {
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        padId = e.pointerId;
        try { pad.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        padSet(padDir(e));
      });
      pad.addEventListener('pointermove', (e) => { if (e.pointerId === padId) { e.preventDefault(); padSet(padDir(e)); } });
      const end = (e) => { if (e.pointerId === padId) { padId = null; padSet(-1); } };
      pad.addEventListener('pointerup', end);
      pad.addEventListener('pointercancel', end);
      pad.addEventListener('lostpointercapture', end);
      pad.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    const grab = root.querySelector('[data-act="grab"]');
    grab?.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touchGrab = !this.touchGrab; grab.classList.toggle('active', this.touchGrab); });
    const bomb = root.querySelector('[data-act="bomb"]');
    bomb?.addEventListener('pointerdown', (e) => { e.preventDefault(); this.pressed.add('bomb'); });
    const pause = root.querySelector('[data-act="pause"]');
    pause?.addEventListener('pointerdown', (e) => { e.preventDefault(); this.pressed.add('pause'); });
    root.querySelectorAll('button').forEach((b) => b.addEventListener('contextmenu', (e) => e.preventDefault()));
  }

  /** Reset touch state (e.g. when leaving a level). */
  resetTouch(root) {
    this.touchDir = -1;
    this.touchGrab = false;
    this.swipeId = null;
    root?.querySelectorAll('.active').forEach((b) => b.classList.remove('active'));
  }

  /**
   * Drag-to-move on the play field: put a finger anywhere on the canvas and
   * drag in a direction; the player keeps walking while the finger is held.
   * The origin follows the finger once it strays far, so reversing is quick.
   */
  attachSwipe(canvas, isActive) {
    const THRESH = 18, FOLLOW = 60;
    let ox = 0, oy = 0;
    this.swipeId = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !isActive() || this.swipeId !== null) return;
      e.preventDefault();
      this.swipeId = e.pointerId;
      ox = e.clientX; oy = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.swipeId) return;
      e.preventDefault();
      const dx = e.clientX - ox, dy = e.clientY - oy;
      const dist = Math.hypot(dx, dy);
      if (dist < THRESH) { this.touchDir = -1; return; }
      this.touchDir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      if (dist > FOLLOW) { // drag the origin along behind the finger
        const k = (dist - FOLLOW) / dist;
        ox += dx * k; oy += dy * k;
      }
    });
    const end = (e) => { if (e.pointerId === this.swipeId) { this.swipeId = null; this.touchDir = -1; } };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
  }
}
