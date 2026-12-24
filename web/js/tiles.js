// Tile types, item definitions and the map legend.
// The legend must stay in sync with internal/levels/levels.go.

import { N_ } from './i18n.js';

export const T = {
  EMPTY: 0, DIRT: 1, BRICK: 2, STEEL: 3, BOULDER: 4, PLAYER: 5, EXIT: 6,
  EMBER: 7, PRISM: 8, SLIME: 9, TRANSMUTE: 10, EXPLOSION: 11, BOMB: 12,
  // collectibles
  EMERALD: 20, RUBY: 21, SAPPHIRE: 22, DIAMOND: 23, AMETHYST: 24,
  COPPER: 25, SILVER: 26, GOLD: 27, PLATINUM: 28,
  HEART: 29, OPAL: 30, TOPAZ: 31, OBSIDIAN: 32, MAGNETITE: 33,
  QUICKSILVER: 34, MOONSTONE: 35, JADE: 36, PYRITE: 37,
};

export const LEGEND = {
  'S': T.STEEL, '#': T.BRICK, '.': T.DIRT, ' ': T.EMPTY, 'O': T.BOULDER,
  'P': T.PLAYER, 'X': T.EXIT, 'F': T.EMBER, 'B': T.PRISM, 'Z': T.SLIME,
  'M': T.TRANSMUTE,
  'e': T.EMERALD, 'r': T.RUBY, 's': T.SAPPHIRE, 'd': T.DIAMOND, 'a': T.AMETHYST,
  'c': T.COPPER, 'v': T.SILVER, 'g': T.GOLD, 'p': T.PLATINUM,
  'h': T.HEART, 'l': T.OPAL, 't': T.TOPAZ, 'b': T.OBSIDIAN, 'm': T.MAGNETITE,
  'q': T.QUICKSILVER, 'f': T.MOONSTONE, 'j': T.JADE, 'y': T.PYRITE,
};

// Item catalogue. kind: gem (counts towards the exit quota), metal (score),
// mineral (special power). power names are handled by the engine.
export const ITEMS = {
  [T.EMERALD]:  { name: N_('Emerald'),     kind: 'gem',     score: 10,  quota: true,  glow: '#3dff8a', desc: N_('A common green gem.') },
  [T.RUBY]:     { name: N_('Ruby'),        kind: 'gem',     score: 25,  quota: true,  glow: '#ff3b5c', desc: N_('A fiery red gem.') },
  [T.SAPPHIRE]: { name: N_('Sapphire'),    kind: 'gem',     score: 50,  quota: true,  glow: '#3b8bff', desc: N_('A deep blue gem.') },
  [T.DIAMOND]:  { name: N_('Diamond'),     kind: 'gem',     score: 100, quota: true,  glow: '#d8f6ff', desc: N_('The most valuable gem. Prisms and slime turn into diamonds.') },
  [T.AMETHYST]: { name: N_('Amethyst'),    kind: 'gem',     score: 35,  quota: true,  glow: '#b46bff', desc: N_('A violet crystal cluster.') },
  [T.COPPER]:   { name: N_('Copper'),      kind: 'metal',   score: 15,  glow: '#e07a3c', desc: N_('Copper nugget: a little extra score.') },
  [T.SILVER]:   { name: N_('Silver'),      kind: 'metal',   score: 40,  glow: '#e6ecf2', desc: N_('Silver nugget: extra score.') },
  [T.GOLD]:     { name: N_('Gold'),        kind: 'metal',   score: 75,  glow: '#ffd23b', desc: N_('Gold nugget: lots of extra score.') },
  [T.PLATINUM]: { name: N_('Platinum'),    kind: 'metal',   score: 150, glow: '#cfe3ff', power: 'double', desc: N_('Platinum ingot: big score and double points for a while.') },
  [T.HEART]:    { name: N_('Rose Quartz'), kind: 'mineral', score: 20,  glow: '#ff7fb0', power: 'heal',    desc: N_('Restores one point of health.') },
  [T.OPAL]:     { name: N_('Fire Opal'),   kind: 'mineral', score: 50,  glow: '#ffb36b', power: 'life',    desc: N_('Grants an extra life.') },
  [T.TOPAZ]:    { name: N_('Topaz'),       kind: 'mineral', score: 20,  glow: '#ffae2b', power: 'time',    desc: N_('Adds 20 seconds to the clock.') },
  [T.OBSIDIAN]: { name: N_('Obsidian'),    kind: 'mineral', score: 20,  glow: '#a070ff', power: 'shield',  desc: N_('Shield: immune to rocks, blasts and monsters for a while.') },
  [T.MAGNETITE]:{ name: N_('Magnetite'),   kind: 'mineral', score: 20,  glow: '#ff5a5a', power: 'magnet',  desc: N_('Magnet: nearby loose treasure flies to you.') },
  [T.QUICKSILVER]:{ name: N_('Quicksilver'), kind: 'mineral', score: 20, glow: '#dfe8f0', power: 'speed', desc: N_('Speed: you move twice as fast for a while.') },
  [T.MOONSTONE]:{ name: N_('Moonstone'),   kind: 'mineral', score: 20,  glow: '#a8d8ff', power: 'freeze',  desc: N_('Freezes all monsters and slime for a while.') },
  [T.JADE]:     { name: N_('Jade'),        kind: 'mineral', score: 20,  glow: '#4fd68a', power: 'gravity', desc: N_('Gravity lock: boulders and gems stop falling for a while.') },
  [T.PYRITE]:   { name: N_('Pyrite'),      kind: 'mineral', score: 10,  glow: '#e8c53a', power: 'bomb',    desc: N_('Gives you a bomb. Place it, run, and watch the bricks fly.') },
};

export const POWERS = {
  double:  { label: 'x2',      seconds: 20, color: '#cfe3ff', name: N_('Double score') },
  shield:  { label: N_('Shield'),  seconds: 12, color: '#a070ff', name: N_('Shield') },
  magnet:  { label: N_('Magnet'),  seconds: 15, color: '#ff5a5a', name: N_('Magnet') },
  speed:   { label: N_('Speed'),   seconds: 10, color: '#dfe8f0', name: N_('Speed') },
  freeze:  { label: N_('Freeze'),  seconds: 10, color: '#a8d8ff', name: N_('Freeze') },
  gravity: { label: N_('Gravity'), seconds: 8,  color: '#4fd68a', name: N_('Gravity lock') },
};

export const isCollectible = (t) => t >= 20 && t <= 37;
export const isFallable = (t) => t === T.BOULDER || isCollectible(t);
export const isRounded = (t) => t === T.BOULDER || t === T.BRICK || isCollectible(t);
export const isEnemy = (t) => t === T.EMBER || t === T.PRISM;

// Difficulty presets. tickMs: game step length; enemyEvery: monsters move
// every n-th tick; quota/time/score multipliers; hp & lives at start.
export const DIFFICULTIES = {
  'super-easy': { label: N_('Super Easy'), lives: 9, hp: 6, tickMs: 175, enemyEvery: 2, quota: 0.6,  time: 2.0,  score: 0.5,  slime: 0.5, invuln: 2.5 },
  'easy':       { label: N_('Easy'),       lives: 5, hp: 5, tickMs: 155, enemyEvery: 2, quota: 0.8,  time: 1.5,  score: 0.75, slime: 0.75, invuln: 2.0 },
  'normal':     { label: N_('Normal'),     lives: 3, hp: 3, tickMs: 135, enemyEvery: 1, quota: 1.0,  time: 1.0,  score: 1.0,  slime: 1.0, invuln: 1.5 },
  'hard':       { label: N_('Hard'),       lives: 3, hp: 2, tickMs: 120, enemyEvery: 1, quota: 1.15, time: 0.85, score: 1.5,  slime: 1.25, invuln: 1.2 },
  'super-hard': { label: N_('Super Hard'), lives: 2, hp: 1, tickMs: 105, enemyEvery: 1, quota: 1.3,  time: 0.7,  score: 2.0,  slime: 1.5, invuln: 1.0 },
  'insane':     { label: N_('Insane'),     lives: 1, hp: 1, tickMs: 90,  enemyEvery: 1, quota: 1.45, time: 0.55, score: 3.0,  slime: 2.0, invuln: 0.8 },
};

export const DIFF_ORDER = ['super-easy', 'easy', 'normal', 'hard', 'super-hard', 'insane'];
