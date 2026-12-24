// Persistent user settings (localStorage).

import { N_, t } from './i18n.js';

const KEY = 'dashing-boulders.settings.v1';

export const ACTIONS = [
  { id: 'up', label: N_('Move up') },
  { id: 'down', label: N_('Move down') },
  { id: 'left', label: N_('Move left') },
  { id: 'right', label: N_('Move right') },
  { id: 'grab', label: N_('Grab / dig without moving (hold)') },
  { id: 'bomb', label: N_('Place bomb') },
  { id: 'pause', label: N_('Pause / menu') },
  { id: 'restart', label: N_('Give up this life (restart cave)') },
  { id: 'mute', label: N_('Toggle sound') },
];

export const DEFAULT_KEYS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  grab: ['ShiftLeft', 'ShiftRight'],
  bomb: ['Space', 'KeyB'],
  pause: ['Escape', 'KeyP'],
  restart: ['KeyR', ''],
  mute: ['KeyM', ''],
};

export const DEFAULTS = {
  playerName: '',
  difficulty: '',
  lang: '', // en | sv | '' = as the browser
  keys: DEFAULT_KEYS,
  colorPreset: 'auto',
  colors: {
    background: '#100a06', dirt: '#8a5430', brick: '#9a4430', steel: '#6a7a8a',
    suit: '#2f7de1', helmet: '#ffcc22', accent: '#ffb347',
  },
  uiScale: 1,
  zoom: 1,
  particles: 'high',
  screenShake: true,
  smoothCamera: true,
  vignette: true,
  showFps: false,
  volume: 0.7,
  sfx: true,
  music: true,
  touchControls: 'auto',
  vibration: true,
  reducedMotion: false,
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

export class Settings {
  constructor() {
    this.data = clone(DEFAULTS);
    this.listeners = [];
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        for (const k in DEFAULTS) {
          if (saved[k] === undefined) continue;
          if (typeof DEFAULTS[k] === 'object' && !Array.isArray(DEFAULTS[k])) {
            this.data[k] = { ...clone(DEFAULTS[k]), ...saved[k] };
          } else this.data[k] = saved[k];
        }
      }
    } catch { /* corrupted storage: defaults */ }
  }
  get(k) { return this.data[k]; }
  set(k, v) {
    this.data[k] = v;
    this.save();
    for (const fn of this.listeners) fn(k, v);
  }
  onChange(fn) { this.listeners.push(fn); }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* quota / private mode */ }
  }
  reset(section) {
    if (section === 'keys') this.set('keys', clone(DEFAULT_KEYS));
    else if (section === 'colors') { this.set('colors', clone(DEFAULTS.colors)); this.set('colorPreset', 'auto'); }
    else { this.data = { ...clone(DEFAULTS), lang: this.data.lang }; this.save(); for (const fn of this.listeners) fn('*'); }
  }
  setKey(action, slot, code) {
    const keys = clone(this.data.keys);
    // a key can only be bound once
    for (const a in keys) keys[a] = keys[a].map((c) => (c === code ? '' : c));
    keys[action][slot] = code;
    this.set('keys', keys);
  }
}

// Unlocked levels and personal bests (per difficulty)
const PROGRESS = 'dashing-boulders.progress.v1';
export const progress = {
  load() {
    try { return JSON.parse(localStorage.getItem(PROGRESS)) || {}; } catch { return {}; }
  },
  unlocked(diff) { return this.load()[diff]?.unlocked || 1; },
  unlock(diff, n) {
    const p = this.load();
    p[diff] = p[diff] || {};
    p[diff].unlocked = Math.max(p[diff].unlocked || 1, n);
    try { localStorage.setItem(PROGRESS, JSON.stringify(p)); } catch { /* ignore */ }
  },
};

export function keyLabel(code) {
  if (!code) return '—';
  const map = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: t('Space'),
    ShiftLeft: t('L-Shift'), ShiftRight: t('R-Shift'), ControlLeft: t('L-Ctrl'), ControlRight: t('R-Ctrl'),
    AltLeft: t('L-Alt'), AltRight: t('R-Alt'), Escape: 'Esc', Enter: 'Enter', Backspace: t('Bksp'), Tab: 'Tab',
  };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
