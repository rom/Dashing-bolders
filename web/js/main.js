// Application controller: screens, game loop, HUD, settings UI.

import { T, ITEMS, POWERS, DIFFICULTIES, DIFF_ORDER, LEGEND } from './tiles.js';
import { Game } from './engine.js';
import { Renderer, LEVEL_THEMES, COLOR_PRESETS } from './renderer.js';
import { Settings, ACTIONS, keyLabel, progress } from './settings.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { api } from './api.js';
import { t, N_, locale, pickLang, setLang, onLang, liveText } from './i18n.js';
import { mountFlags, showFlags } from './flags.js';
import { itemIconURL, boulderIconURL, makeCanvas, drawEmber, drawPrism, drawSlime, drawExit, drawBomb } from './sprites.js';

const $ = (id) => document.getElementById(id);

/** Tiny safe DOM builder (never uses innerHTML). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

const settings = new Settings();
const input = new Input(settings);
const audio = new Audio(settings);
let renderer;

const app = {
  info: { title: 'Dashing Boulders', allowSubmit: true, maxNameLen: 16, defaultDifficulty: 'normal', topN: 10 },
  levels: [],
  difficulty: 'normal',
  mode: 'title',           // title | intro | playing | paused | complete | over
  game: null,
  demo: null,
  acc: 0,
  last: performance.now(),
  token: null,
  screenStack: [],
};

// ------------------------------------------------------------------ screens
const SCREENS = ['title', 'levels', 'scores', 'settings', 'help', 'intro', 'pause', 'complete', 'over'];
function show(name, push = false) {
  if (push) app.screenStack.push(currentScreen());
  for (const s of SCREENS) $(`screen-${s}`).classList.toggle('hidden', s !== name);
  const first = $(`screen-${name}`)?.querySelector('.btn.primary, .btn, button');
  if (first && name !== 'over') setTimeout(() => first.focus({ preventScroll: true }), 30);
}
function currentScreen() {
  return SCREENS.find((s) => !$(`screen-${s}`).classList.contains('hidden')) || null;
}
function back() {
  const prev = app.screenStack.pop();
  if (prev) show(prev); else show('title');
}
function hideScreens() { for (const s of SCREENS) $(`screen-${s}`).classList.add('hidden'); }

let toastTimer;
function toast(msg, ms = 1800) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

// ------------------------------------------------------------------ setup
async function init() {
  setLang(pickLang(settings.get('lang'))); // before the page is filled in
  mountFlags((code) => settings.set('lang', code));
  onLang(langChanged);
  applyUiSettings();
  renderer = new Renderer($('game'), settings);
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', layout);
  window.visualViewport?.addEventListener('resize', layout);
  if (window.ResizeObserver) new ResizeObserver(() => renderer.resize()).observe($('game'));
  // Leaving the tab/app (phone call, home button, notification) pauses the game.
  document.addEventListener('visibilitychange', () => { if (document.hidden && app.mode === 'playing') pause(); });
  document.addEventListener('fullscreenchange', updateFullscreenButtons);
  settings.onChange((k) => {
    if (k === 'zoom' || k === '*') renderer.resize();
    if (['colors', 'colorPreset', 'uiScale', 'touchControls', '*'].includes(k)) applyUiSettings();
    if (k === 'colors' || k === 'colorPreset') renderer.spriteKey = '';
  });
  input.attachTouch($('touch'));
  input.attachSwipe($('game'), () => app.mode === 'playing' && app.touch);

  const unlock = () => { audio.unlock(); audio.startMusic(); };
  window.addEventListener('pointerdown', unlock, { once: false });
  window.addEventListener('keydown', unlock, { once: false });

  wireButtons();
  try {
    const [info, levels] = await Promise.all([api.info(), api.levels()]);
    Object.assign(app.info, info);
    app.levels = levels;
  } catch (e) {
    liveText($('footer-note'), () => t('Could not reach the server: {error}', { error: t(e.message) }));
    return;
  }
  document.title = app.info.title;
  app.difficulty = DIFFICULTIES[settings.get('difficulty')] ? settings.get('difficulty') : (app.info.defaultDifficulty || 'normal');
  $('name-input').maxLength = app.info.maxNameLen;
  liveText($('footer-note'), () => `${t('{n} caves', { n: app.levels.length })} · v${app.info.version || 'dev'}`);
  $('hud-gem-icon').src = itemIconURL(T.EMERALD, 44);
  buildDifficultyPicker();
  startDemo();
  requestAnimationFrame(frame);
  window.addEventListener('keydown', globalKeys);
}

/** Text the code fills in itself; the rest follows by itself (i18n.js). */
function langChanged() {
  updateFullscreenButtons();
  if (app.levels.length) buildDifficultyPicker();
  updateHud(true);
  if (app.mode === 'intro') fillIntro();
  if (app.mode === 'complete') fillComplete();
  if (app.mode === 'over') fillOver();
  const scr = currentScreen();
  if (scr === 'levels') buildLevelSelect();
  if (scr === 'scores') openScores(app.scoreTab);
  if (scr === 'settings') buildSettings(app.settingsTab);
  if (scr === 'help') buildHelp();
  layout();
}

function applyUiSettings() {
  const root = document.documentElement;
  root.style.setProperty('--ui-scale', settings.get('uiScale'));
  root.style.setProperty('--accent', settings.get('colors').accent);
  const tc = settings.get('touchControls');
  const touch = tc === 'on' || (tc === 'auto' && window.matchMedia('(pointer: coarse)').matches);
  app.touch = touch;
  $('touch').classList.toggle('hidden', !(touch && app.mode === 'playing'));
  if (!(touch && app.mode === 'playing')) input.resetTouch($('touch'));
  layout();
}

/**
 * Fit the play field between the HUD bar and (on portrait touch screens) the
 * docked control panel. In landscape the controls float over the sides of
 * the cave instead, where the camera has room to spare.
 */
function layout() {
  // The flags go away while playing; on the other screens the HUD bar makes room.
  const playing = ['playing', 'completing', 'ending'].includes(app.mode);
  showFlags(!playing);
  $('hud').classList.toggle('with-flags', !playing);
  const root = document.documentElement;
  const touchEl = $('touch');
  const portrait = window.innerHeight > window.innerWidth * 1.05;
  touchEl.classList.toggle('docked', portrait);
  root.classList.toggle('portrait', portrait);
  const hud = $('hud');
  const top = hud.classList.contains('hidden') ? 0 : hud.getBoundingClientRect().height;
  const bottom = portrait && !touchEl.classList.contains('hidden') ? touchEl.getBoundingClientRect().height : 0;
  root.style.setProperty('--top', `${Math.round(top)}px`);
  root.style.setProperty('--bottom', `${Math.round(bottom)}px`);
  if (renderer) renderer.resize();
}

function fullscreenSupported() {
  return !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
}

function updateFullscreenButtons() {
  const on = !!document.fullscreenElement;
  for (const id of ['btn-fullscreen', 'btn-pause-fullscreen']) {
    const b = $(id);
    b.classList.toggle('hidden', !fullscreenSupported());
    b.textContent = '⛶ ' + (on ? t('Exit full screen') : t('Full screen'));
  }
  setTimeout(layout, 50);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => toast(t('Full screen is not available')));
}

function buzz(pattern) {
  if (settings.get('vibration') && navigator.vibrate) {
    try { navigator.vibrate(pattern); } catch { /* ignore */ }
  }
}

function wireButtons() {
  $('btn-play').onclick = () => newGame(0);
  $('btn-levels').onclick = () => { buildLevelSelect(); show('levels', true); };
  $('btn-scores').onclick = () => { openScores(app.difficulty); show('scores', true); };
  $('btn-settings').onclick = () => { buildSettings('controls'); show('settings', true); };
  $('btn-help').onclick = () => { buildHelp(); show('help', true); };
  document.querySelectorAll('[data-back]').forEach((b) => (b.onclick = back));
  $('btn-intro-go').onclick = beginPlay;
  $('btn-resume').onclick = resume;
  $('btn-restart').onclick = () => { resume(); app.game.kill('gave up'); };
  $('btn-pause-settings').onclick = () => { buildSettings('controls'); show('settings', true); };
  $('btn-pause-help').onclick = () => { buildHelp(); show('help', true); };
  $('btn-quit').onclick = quitToTitle;
  $('btn-fullscreen').onclick = toggleFullscreen;
  $('btn-pause-fullscreen').onclick = toggleFullscreen;
  updateFullscreenButtons();
  $('btn-next').onclick = nextLevel;
  $('btn-again').onclick = () => newGame(app.startLevel || 0);
  $('btn-over-title').onclick = quitToTitle;
  $('name-form').addEventListener('submit', submitScore);
}

function globalKeys(e) {
  if (input.capture) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT') return;
  const keys = settings.get('keys');
  const is = (a) => keys[a].includes(e.code);
  if (is('mute')) { const on = audio.toggleMute(); toast(on ? t('Sound on') : t('Sound off')); return; }
  if (app.mode === 'intro' && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); beginPlay(); return; }
  if (app.mode === 'complete' && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); nextLevel(); return; }
  if (is('pause')) {
    if (app.mode === 'playing') pause();
    else if (app.mode === 'paused' && currentScreen() === 'pause') resume();
    else if (['levels', 'scores', 'settings', 'help'].includes(currentScreen())) back();
  }
}

// ------------------------------------------------------------------ difficulty
const DIFF_DESCS = {
  'super-easy': N_('Relaxed: 9 lives, 6 health, double time, slow monsters, fewer gems needed.'),
  'easy': N_('Gentle: 5 lives, 5 health, extra time and slower monsters.'),
  'normal': N_('The intended challenge: 3 lives, 3 health.'),
  'hard': N_('Faster caves, less time, more gems required. Score x1.5.'),
  'super-hard': N_('One hit and you are out. Score x2.'),
  'insane': N_('One life. One hit. Blistering speed. Score x3. Good luck.'),
};

function buildDifficultyPicker() {
  const box = $('diff-picker');
  box.replaceChildren();
  for (const d of DIFF_ORDER) {
    const b = h('button', {
      class: `pill d-${d}`, role: 'radio', 'aria-checked': String(d === app.difficulty), text: t(DIFFICULTIES[d].label),
      onclick: () => {
        app.difficulty = d; settings.set('difficulty', d);
        box.querySelectorAll('.pill').forEach((p) => p.setAttribute('aria-checked', String(p === b)));
        $('diff-desc').textContent = t(DIFF_DESCS[d]);
      },
    });
    box.append(b);
  }
  $('diff-desc').textContent = t(DIFF_DESCS[app.difficulty]);
}

// ------------------------------------------------------------------ game flow
async function newGame(startLevel) {
  audio.unlock();
  app.startLevel = startLevel;
  app.game = new Game(app.levels, app.difficulty, startLevel);
  app.game.takeEvents();
  app.token = null;
  api.session().then((t) => { app.token = t; }).catch(() => { app.token = null; });
  app.screenStack = [];
  renderer.cam.init = false;
  renderer.particles = [];
  showIntro();
}

function fillIntro() {
  const g = app.game;
  $('intro-num').textContent = t('Cave {n} of {total}', { n: g.levelNumber(), total: app.levels.length });
  $('intro-name').textContent = t(g.level.name);
  $('intro-hint').textContent = t(g.level.hint || '');
  $('intro-req').textContent = g.required;
  $('intro-time').textContent = Math.round(g.timeLeft);
  $('intro-diff').textContent = t(DIFFICULTIES[app.difficulty].label);
}

function showIntro() {
  app.mode = 'intro';
  fillIntro();
  $('hud').classList.remove('hidden');
  updateHud(true);
  layout();
  show('intro');
}

function beginPlay() {
  if (app.mode !== 'intro') return;
  hideScreens();
  app.mode = 'playing';
  input.clear();
  app.acc = 0;
  applyUiSettings();
}

function pause() {
  app.mode = 'paused';
  input.clear();
  show('pause');
  applyUiSettings();
}

function resume() {
  hideScreens();
  app.mode = 'playing';
  app.last = performance.now();
  input.clear();
  applyUiSettings();
}

function quitToTitle() {
  app.mode = 'title';
  app.game = null;
  $('hud').classList.add('hidden');
  app.screenStack = [];
  applyUiSettings();
  buildDifficultyPicker();
  startDemo();
  show('title');
}

function nextLevel() {
  if (app.mode !== 'complete') return;
  const g = app.game;
  if (g.nextLevel()) {
    renderer.cam.init = false;
    showIntro();
  } else {
    gameOver(true);
  }
}

function onGameEvents(events) {
  const g = app.game;
  for (const e of events) {
    switch (e.type) {
      case 'complete':
        progress.unlock(app.difficulty, Math.min(app.levels.length, g.levelNumber() + 1));
        setTimeout(() => showComplete(), 900);
        app.mode = 'completing';
        break;
      case 'gameOver':
        setTimeout(() => gameOver(false), 600);
        app.mode = 'ending';
        break;
      case 'retry':
        toast(g.lives === 1 ? t('Ouch! 1 life left') : t('Ouch! {n} lives left', { n: g.lives }));
        renderer.cam.init = false;
        showIntro();
        break;
      case 'exitOpen': toast(t('The portal is open!')); buzz(30); break;
      case 'hurt': buzz(60); break;
      case 'death': buzz([90, 60, 160]); break;
      case 'explode': buzz(40); break;
      case 'power': toast(`${t(POWERS[e.power].name)}!`, 1200); break;
      case 'extraLife': toast(t('Extra life!'), 1200); break;
      case 'timeUp': toast(t('Out of time!')); break;
      case 'slimeCrystal': toast(t('The slime crystallised into diamonds!')); break;
      case 'slimeStone': toast(t('The slime grew too big and turned to stone!')); break;
      case 'transmuterOn': toast(t('The transmuter wall awakens…'), 1400); break;
      default: break;
    }
  }
}

function showComplete() {
  app.mode = 'complete';
  fillComplete();
  show('complete');
  layout();
}

function fillComplete() {
  const g = app.game;
  $('tally-gems').textContent = `${g.collected} / ${g.required}`;
  $('tally-time').textContent = `+${g.bonus.time}`;
  $('tally-hp').textContent = `+${g.bonus.hp}`;
  $('tally-score').textContent = g.score.toLocaleString(locale());
  $('btn-next').firstChild.textContent = g.levelIndex + 1 >= app.levels.length ? t('Finish') + ' ' : t('Next cave') + ' ';
}

function fillOver() {
  const g = app.game, { won, entries, rank, error } = app.over;
  $('over-title').textContent = won ? t('You conquered the mountain!') : t('Game over');
  $('over-title').className = won ? 'glow' : '';
  $('over-sub').textContent = t('{difficulty} · reached cave {cave} · {n} treasures', { difficulty: t(DIFFICULTIES[app.difficulty].label), cave: g.levelNumber(), n: g.totalGems });
  $('over-score').textContent = g.score.toLocaleString(locale());
  const box = $('over-table');
  box.replaceChildren();
  if (error) box.textContent = t('High scores unavailable: {error}', { error: t(error) });
  else if (entries) renderTable(box, entries, rank);
}

async function gameOver(won) {
  const g = app.game;
  app.mode = 'over';
  app.over = { won };
  $('touch').classList.add('hidden');
  input.resetTouch($('touch'));
  layout();
  liveText($('submit-msg'), null);
  fillOver();
  const form = $('name-form');
  form.classList.add('hidden');
  show('over');
  try {
    const d = await api.scores(app.difficulty);
    const entries = d.entries || [];
    app.over = { won, entries };
    fillOver();
    const qualifies = g.score > 0 && app.info.allowSubmit &&
      (entries.length < app.info.topN || g.score > entries[entries.length - 1].score);
    if (qualifies) {
      form.classList.remove('hidden');
      $('name-input').value = settings.get('playerName') || '';
      setTimeout(() => $('name-input').focus(), 50);
    }
  } catch (e) {
    app.over = { won, error: e.message };
    fillOver();
  }
}

async function submitScore(ev) {
  ev.preventDefault();
  const g = app.game;
  const name = $('name-input').value.trim();
  if (!name) return;
  settings.set('playerName', name);
  const btn = ev.submitter || $('name-form').querySelector('button');
  btn.disabled = true;
  try {
    if (!app.token) app.token = await api.session();
    const res = await api.submit({
      token: app.token, name, score: g.score, level: g.levelNumber(), gems: g.totalGems, difficulty: app.difficulty,
    });
    app.token = null;
    $('name-form').classList.add('hidden');
    Object.assign(app.over, { entries: res.entries, rank: res.rank });
    fillOver();
    toast(res.rank ? t('You placed #{rank}!', { rank: res.rank }) : t('Score saved'));
  } catch (e) {
    liveText($('submit-msg'), () => t('Could not save: {error}', { error: t(e.message) }));
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------------ loop
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(250, now - app.last);
  app.last = now;

  if (app.game && app.mode !== 'title') {
    const g = app.game;
    const running = app.mode === 'playing' || app.mode === 'completing' || app.mode === 'ending' || app.mode === 'over' ||
      (g.state === 'dying' && app.mode !== 'paused');
    if (running && app.mode !== 'paused') {
      app.acc += dt;
      let steps = 0;
      while (app.acc >= g.tickMs && steps++ < 5) {
        app.acc -= g.tickMs;
        if (input.take('pause') && app.mode === 'playing') { pause(); break; }
        if (input.take('restart') && app.mode === 'playing' && g.state === 'playing') g.kill('gave up');
        g.tick(app.mode === 'playing' ? input.poll() : { dir: -1, grab: false, bomb: false });
        const ev = g.takeEvents();
        renderer.handleEvents(ev, g);
        audio.handleEvents(ev);
        onGameEvents(ev);
        if (app.mode === 'intro') break;
      }
    }
    const alpha = app.mode === 'paused' || app.mode === 'intro' ? 1 : Math.min(1, app.acc / g.tickMs);
    renderer.render(g, alpha, { snap: !renderer.cam.init });
    updateHud(false);
  } else if (app.demo) {
    const d = app.demo;
    app.acc += dt;
    while (app.acc >= d.game.tickMs) {
      app.acc -= d.game.tickMs;
      d.game.tick({ dir: -1, grab: false, bomb: false });
      d.game.takeEvents();
    }
    d.t += dt / 1000;
    const g = d.game;
    const cx = g.w / 2 + Math.sin(d.t * 0.07) * (g.w / 2 - 8);
    const cy = g.h / 2 + Math.sin(d.t * 0.11) * (g.h / 2 - 5);
    renderer.render(g, app.acc / g.tickMs, { demoCam: { x: cx, y: cy } });
  }
}

function startDemo() {
  if (!app.levels.length) return;
  const i = Math.floor(Math.random() * app.levels.length);
  const game = new Game(app.levels, 'normal', i);
  game.timeLeft = 1e9;
  game.takeEvents();
  app.demo = { game, t: Math.random() * 100 };
  renderer.cam.init = false;
}

// ------------------------------------------------------------------ HUD
const hudCache = {};
function setText(id, v) {
  if (hudCache[id] === v) return;
  hudCache[id] = v;
  $(id).textContent = v;
}
function updateHud(force) {
  const g = app.game;
  if (!g) return;
  if (force) for (const k in hudCache) delete hudCache[k];
  setText('hud-level', String(g.levelNumber()));
  setText('hud-name', t(g.level.name));
  setText('hud-gems', String(g.collected));
  setText('hud-required', String(g.required));
  $('hud-gems').parentElement.classList.toggle('done', g.exitOpen);
  const sec = Math.max(0, Math.ceil(g.timeLeft));
  setText('hud-time', String(sec));
  $('hud-time').parentElement.classList.toggle('low', sec <= 10 && g.state === 'playing');
  setText('hud-score', g.score.toLocaleString(locale()));
  setText('hud-lives', String(g.lives));
  setText('hud-bombs', String(g.bombs));
  const heartKey = `${g.hp}/${g.maxHp}`;
  if (hudCache.hearts !== heartKey) {
    hudCache.hearts = heartKey;
    const box = $('hud-hearts');
    box.replaceChildren();
    const n = Math.max(g.maxHp, g.hp);
    for (let i = 0; i < n; i++) box.append(h('span', { class: `heart${i >= g.hp ? ' empty' : ''}${i >= g.maxHp ? ' bonus' : ''}`, text: '♥' }));
  }
  const pbox = $('hud-powers');
  const active = Object.keys(g.powers).filter((k) => g.powers[k] > 0);
  const pKey = active.join(',');
  if (hudCache.powers !== pKey) {
    hudCache.powers = pKey;
    pbox.replaceChildren(...active.map((k) => {
      const el = h('span', { class: 'power', 'data-power': k }, t(POWERS[k].label), h('span', { class: 'bar' }));
      el.style.color = POWERS[k].color;
      return el;
    }));
  }
  for (const el of pbox.children) {
    const k = el.dataset.power;
    const total = g.secondsToTicks(POWERS[k].seconds);
    el.lastChild.style.width = `${Math.max(0, (g.powers[k] / total) * 100)}%`;
  }
}

// ------------------------------------------------------------------ level select
function levelThumb(L) {
  const scale = 4;
  const c = makeCanvas(L.width * scale, L.height * scale);
  const x = c.getContext('2d');
  const th = LEVEL_THEMES[L.theme] || LEVEL_THEMES.earth;
  const col = {
    [T.EMPTY]: th.bg, [T.DIRT]: th.dirt, [T.BRICK]: th.brick, [T.STEEL]: th.steel, [T.BOULDER]: '#9a8a7a',
    [T.PLAYER]: '#2f7de1', [T.EXIT]: '#8af0ff', [T.EMBER]: '#ff8a20', [T.PRISM]: '#d08cff', [T.SLIME]: '#5cff6a', [T.TRANSMUTE]: '#8a5ae0',
  };
  for (let y = 0; y < L.height; y++) {
    for (let xx = 0; xx < L.width; xx++) {
      const tile = LEGEND[L.map[y][xx]];
      x.fillStyle = col[tile] || ITEMS[tile]?.glow || '#000';
      x.fillRect(xx * scale, y * scale, scale, scale);
    }
  }
  return c.toDataURL();
}

function buildLevelSelect() {
  const grid = $('level-grid');
  grid.replaceChildren();
  const unlocked = progress.unlocked(app.difficulty);
  app.levels.forEach((L, i) => {
    const ok = i < unlocked;
    grid.append(h('button', {
      class: 'level-card', disabled: !ok,
      onclick: () => { if (ok) newGame(i); },
    },
    h('img', { src: levelThumb(L), alt: '' }),
    h('span', { class: 'n', text: t('Cave {n}', { n: i + 1 }) + (ok ? '' : ' 🔒') }),
    h('b', { text: t(L.name) }),
    h('span', { class: 'meta', text: t('{n} gems · {time} s', { n: L.required, time: L.time }) + (L.dark ? ' · ' + t('dark') : '') })));
  });
}

// ------------------------------------------------------------------ scores
async function openScores(diff) {
  app.scoreTab = diff;
  const tabs = $('score-tabs');
  tabs.replaceChildren(...DIFF_ORDER.map((d) => h('button', {
    class: 'tab', role: 'tab', 'aria-selected': String(d === diff), text: t(DIFFICULTIES[d].label),
    onclick: () => openScores(d),
  })));
  const box = $('score-table');
  box.textContent = t('Loading…');
  try {
    const data = await api.scores(diff);
    renderTable(box, data.entries || []);
  } catch (e) {
    box.textContent = t('Could not load scores: {error}', { error: t(e.message) });
  }
}

function renderTable(box, entries, highlightRank) {
  box.replaceChildren();
  if (!entries.length) { box.append(h('div', { class: 'empty', text: t('No scores yet — be the first!') })); return; }
  const tbl = h('table', null,
    h('thead', null, h('tr', null, h('th', { text: '#' }), h('th', { text: t('Name') }), h('th', { class: 'num', text: t('Score') }), h('th', { class: 'num', text: t('Cave') }), h('th', { class: 'date', text: t('Date') }))),
    h('tbody', null, entries.map((e, i) => h('tr', { class: `rank-${i + 1}${highlightRank === i + 1 ? ' me' : ''}` },
      h('td', { text: String(i + 1) }), h('td', { text: e.name }), h('td', { class: 'num', text: e.score.toLocaleString(locale()) }),
      h('td', { class: 'num', text: String(e.level) }), h('td', { class: 'date', text: new Date(e.date).toLocaleDateString(locale()) })))));
  box.append(tbl);
}

// ------------------------------------------------------------------ settings UI
const PRESET_LABELS = {
  classic: N_('Classic'), neon: N_('Neon'), pastel: N_('Pastel'), mono: N_('Mono'), forest: N_('Forest'),
};
function setting(label, help, control) {
  return h('div', { class: 'setting' }, h('label', null, label, help ? h('span', { class: 'help', text: help }) : null), control);
}
function checkbox(key) {
  return h('input', { type: 'checkbox', checked: !!settings.get(key), onchange: (e) => settings.set(key, e.target.checked) });
}
function select(key, options) {
  const s = h('select', { onchange: (e) => settings.set(key, isNaN(+e.target.value) || e.target.value === '' ? e.target.value : +e.target.value) },
    options.map(([v, l]) => h('option', { value: String(v), text: l, selected: String(settings.get(key)) === String(v) })));
  return s;
}
function range(key, min, max, step) {
  return h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(settings.get(key)), oninput: (e) => settings.set(key, +e.target.value) });
}

function buildSettings(tab) {
  app.settingsTab = tab;
  const tabs = [['controls', t('Controls')], ['graphics', t('Graphics')], ['colors', t('Colors')], ['audio', t('Audio')], ['game', t('Game')]];
  $('settings-tabs').replaceChildren(...tabs.map(([id, label]) => h('button', {
    class: 'tab', role: 'tab', 'aria-selected': String(id === tab), text: label, onclick: () => buildSettings(id),
  })));
  const body = $('settings-body');
  body.replaceChildren();
  if (tab === 'controls') {
    const keys = settings.get('keys');
    for (const a of ACTIONS) {
      const btns = [0, 1].map((slot) => {
        const b = h('button', { class: 'keybtn', text: keyLabel(keys[a.id][slot]) });
        b.onclick = () => {
          b.classList.add('listening'); b.textContent = t('Press a key…');
          input.captureNext((code) => {
            if (code) settings.setKey(a.id, slot, code);
            buildSettings('controls');
          });
        };
        return b;
      });
      body.append(setting(t(a.label), null, h('div', null, btns)));
    }
    body.append(h('p', { class: 'dim', text: t('Click a slot and press the new key (Esc cancels). Each key can only be bound once.') }));
    body.append(h('div', { class: 'row end' }, h('button', { class: 'btn small', text: t('Reset controls'), onclick: () => { settings.reset('keys'); buildSettings('controls'); } })));
  } else if (tab === 'graphics') {
    body.append(
      setting(t('Zoom'), t('How close the camera is.'), range('zoom', 0.6, 1.8, 0.1)),
      setting(t('Interface size'), null, range('uiScale', 0.8, 1.4, 0.05)),
      setting(t('Particles'), t('Dust, sparks and debris.'), select('particles', [['high', t('High')], ['low', t('Low')], ['off', t('Off')]])),
      setting(t('Screen shake'), null, checkbox('screenShake')),
      setting(t('Smooth camera'), null, checkbox('smoothCamera')),
      setting(t('Vignette'), t('Darkened screen edges.'), checkbox('vignette')),
      setting(t('Touch controls'), t('On-screen pad, plus drag anywhere on the cave to walk.'), select('touchControls', [['auto', t('Automatic')], ['on', t('Always')], ['off', t('Never')]])),
      setting(t('Vibration'), t('Buzz on hits and explosions (phones that support it).'), checkbox('vibration')),
      setting(t('Show FPS'), null, checkbox('showFps')),
    );
  } else if (tab === 'colors') {
    const presets = [['auto', t('Per cave (default)')], ...Object.keys(COLOR_PRESETS).map((k) => [k, t(PRESET_LABELS[k])]), ['custom', t('Custom')]];
    body.append(setting(t('Cave palette'), t('Colours of dirt, walls and background.'), select('colorPreset', presets)));
    const colors = settings.get('colors');
    const colorInput = (k, label, help) => setting(label, help, h('input', {
      type: 'color', value: colors[k],
      oninput: (e) => {
        const c = { ...settings.get('colors'), [k]: e.target.value };
        settings.set('colors', c);
        if (['background', 'dirt', 'brick', 'steel'].includes(k) && settings.get('colorPreset') !== 'custom') settings.set('colorPreset', 'custom');
      },
    }));
    body.append(
      h('h3', { text: t('Custom cave colours') }),
      colorInput('background', t('Background')), colorInput('dirt', t('Dirt')), colorInput('brick', t('Brick wall')), colorInput('steel', t('Steel wall')),
      h('h3', { text: t('Digger') }),
      colorInput('suit', t('Overalls')), colorInput('helmet', t('Helmet')),
      h('h3', { text: t('Interface') }),
      colorInput('accent', t('Accent colour')),
      h('div', { class: 'row end' }, h('button', { class: 'btn small', text: t('Reset colours'), onclick: () => { settings.reset('colors'); buildSettings('colors'); } })),
    );
  } else if (tab === 'audio') {
    body.append(
      setting(t('Volume'), null, range('volume', 0, 1, 0.05)),
      setting(t('Sound effects'), null, checkbox('sfx')),
      setting(t('Ambient music'), null, checkbox('music')),
    );
  } else if (tab === 'game') {
    const name = h('input', { type: 'text', maxLength: app.info.maxNameLen, value: settings.get('playerName'), onchange: (e) => settings.set('playerName', e.target.value.trim()) });
    body.append(
      setting(t('Player name'), t('Pre-filled when you enter the Top 10.'), name),
      setting(t('Default difficulty'), null, select('difficulty', DIFF_ORDER.map((d) => [d, t(DIFFICULTIES[d].label)]))),
      h('div', { class: 'row end' }, h('button', { class: 'btn small danger', text: t('Reset all settings'), onclick: () => { settings.reset(); buildSettings('game'); } })),
    );
  }
}

// ------------------------------------------------------------------ help
function buildHelp() {
  const body = $('help-body');
  body.replaceChildren();
  const keys = settings.get('keys');
  body.append(
    h('p', { text: t('Dig through the cave, collect enough gems to open the portal, then escape through it before the time runs out. Boulders and gems fall when there is nothing beneath them and roll off round things — don’t stand under them! You have several health points; when they run out you lose a life and the cave restarts.') }),
    h('h3', { text: t('Controls') }),
    h('div', { class: 'controls-list' }, ACTIONS.map((a) => h('div', null, h('b', { text: t(a.label) + ': ' }), keys[a.id].filter(Boolean).map(keyLabel).join(' / ') || '—'))),
    h('p', { class: 'dim', text: t('Change them under Settings → Controls. Hold Grab plus a direction to dig or collect without moving — handy for snatching a gem from under a boulder.') }),
  );
  const legendItem = (src, name, desc, pts) => h('div', { class: 'legend-item' }, h('img', { src, alt: '' }), h('div', null, h('b', { text: t(name) }), h('span', { text: t(desc) }), pts ? h('div', { class: 'pts', text: pts }) : null));
  const group = (title, kind) => [
    h('h3', { text: title }),
    h('div', { class: 'legend' }, Object.keys(ITEMS).map(Number).filter((k) => ITEMS[k].kind === kind).map((k) =>
      legendItem(itemIconURL(k, 88), ITEMS[k].name, ITEMS[k].desc, t('{n} pts', { n: ITEMS[k].score }) + (ITEMS[k].quota ? ' · ' + t('counts for the portal') : '')))),
  ];
  body.append(...group(t('Gems (open the portal)'), 'gem'), ...group(t('Metals (extra score)'), 'metal'), ...group(t('Minerals (special powers)'), 'mineral'));
  const actorIcon = (fn) => {
    const c = makeCanvas(88); fn(c.getContext('2d')); return c.toDataURL();
  };
  body.append(h('h3', { text: t('Dangers & cave features') }), h('div', { class: 'legend' },
    legendItem(boulderIconURL(88), N_('Boulder'), N_('Falls and rolls. Hurts when it lands on you. Push it sideways if there is space behind it.')),
    legendItem(actorIcon((x) => drawEmber(x, 0, 0, 88, 1, 0)), N_('Ember'), N_('Follows walls. Explodes when it touches you. Crush it with a boulder or blast it.')),
    legendItem(actorIcon((x) => drawPrism(x, 0, 0, 88, 1, 0)), N_('Prism'), N_('Explodes into nine diamonds when crushed or blasted.')),
    legendItem(actorIcon((x) => drawSlime(x, 0, 0, 88, 1, 0, 0)), N_('Slime'), N_('Grows through dirt. Trap it and it turns into diamonds; let it grow too big and it turns into boulders.')),
    legendItem(actorIcon((x) => drawExit(x, 0, 0, 88, 1, true)), N_('Portal'), N_('Opens when you have collected enough gems.')),
    legendItem(actorIcon((x) => drawBomb(x, 0, 0, 88, 1, 30)), N_('Bomb'), N_('Collect pyrite to get bombs. Destroys brick, boulders and monsters, but never steel.')),
  ));
  body.append(h('p', { class: 'dim', text: t('Bonuses: remaining seconds and health are converted to points when you clear a cave. Every 10,000 points grants an extra life. Gems collected beyond the quota are worth 50% extra.') }));
}

init();
