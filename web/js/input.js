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
    const btns = root.querySelectorAll('[data-dir]');
    const set = (d) => { this.touchDir = d; };
    btns.forEach((b) => {
      const d = DIRS[b.dataset.dir];
      const on = (e) => { e.preventDefault(); set(d); b.classList.add('active'); };
      const off = (e) => { e.preventDefault(); if (this.touchDir === d) set(-1); b.classList.remove('active'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointerleave', off);
      b.addEventListener('pointercancel', off);
    });
    const grab = root.querySelector('[data-act="grab"]');
    grab?.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touchGrab = !this.touchGrab; grab.classList.toggle('active', this.touchGrab); });
    const bomb = root.querySelector('[data-act="bomb"]');
    bomb?.addEventListener('pointerdown', (e) => { e.preventDefault(); this.pressed.add('bomb'); });
    const pause = root.querySelector('[data-act="pause"]');
    pause?.addEventListener('pointerdown', (e) => { e.preventDefault(); this.pressed.add('pause'); });
  }
}
