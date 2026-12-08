// Tile types, item definitions and the map legend.
// The legend must stay in sync with internal/levels/levels.go.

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
  [T.EMERALD]:  { name: 'Emerald',     kind: 'gem',     score: 10,  quota: true,  glow: '#3dff8a', desc: 'A common green gem.' },
  [T.RUBY]:     { name: 'Ruby',        kind: 'gem',     score: 25,  quota: true,  glow: '#ff3b5c', desc: 'A fiery red gem.' },
  [T.SAPPHIRE]: { name: 'Sapphire',    kind: 'gem',     score: 50,  quota: true,  glow: '#3b8bff', desc: 'A deep blue gem.' },
  [T.DIAMOND]:  { name: 'Diamond',     kind: 'gem',     score: 100, quota: true,  glow: '#d8f6ff', desc: 'The most valuable gem. Prisms and slime turn into diamonds.' },
  [T.AMETHYST]: { name: 'Amethyst',    kind: 'gem',     score: 35,  quota: true,  glow: '#b46bff', desc: 'A violet crystal cluster.' },
  [T.COPPER]:   { name: 'Copper',      kind: 'metal',   score: 15,  glow: '#e07a3c', desc: 'Copper nugget: a little extra score.' },
  [T.SILVER]:   { name: 'Silver',      kind: 'metal',   score: 40,  glow: '#e6ecf2', desc: 'Silver nugget: extra score.' },
  [T.GOLD]:     { name: 'Gold',        kind: 'metal',   score: 75,  glow: '#ffd23b', desc: 'Gold nugget: lots of extra score.' },
  [T.PLATINUM]: { name: 'Platinum',    kind: 'metal',   score: 150, glow: '#cfe3ff', power: 'double', desc: 'Platinum ingot: big score and double points for a while.' },
  [T.HEART]:    { name: 'Rose Quartz', kind: 'mineral', score: 20,  glow: '#ff7fb0', power: 'heal',    desc: 'Restores one point of health.' },
  [T.OPAL]:     { name: 'Fire Opal',   kind: 'mineral', score: 50,  glow: '#ffb36b', power: 'life',    desc: 'Grants an extra life.' },
  [T.TOPAZ]:    { name: 'Topaz',       kind: 'mineral', score: 20,  glow: '#ffae2b', power: 'time',    desc: 'Adds 20 seconds to the clock.' },
  [T.OBSIDIAN]: { name: 'Obsidian',    kind: 'mineral', score: 20,  glow: '#a070ff', power: 'shield',  desc: 'Shield: immune to rocks, blasts and monsters for a while.' },
  [T.MAGNETITE]:{ name: 'Magnetite',   kind: 'mineral', score: 20,  glow: '#ff5a5a', power: 'magnet',  desc: 'Magnet: nearby loose treasure flies to you.' },
  [T.QUICKSILVER]:{ name: 'Quicksilver', kind: 'mineral', score: 20, glow: '#dfe8f0', power: 'speed', desc: 'Speed: you move twice as fast for a while.' },
  [T.MOONSTONE]:{ name: 'Moonstone',   kind: 'mineral', score: 20,  glow: '#a8d8ff', power: 'freeze',  desc: 'Freezes all monsters and slime for a while.' },
  [T.JADE]:     { name: 'Jade',        kind: 'mineral', score: 20,  glow: '#4fd68a', power: 'gravity', desc: 'Gravity lock: boulders and gems stop falling for a while.' },
  [T.PYRITE]:   { name: 'Pyrite',      kind: 'mineral', score: 10,  glow: '#e8c53a', power: 'bomb',    desc: 'Gives you a bomb. Place it, run, and watch the bricks fly.' },
};

export const POWERS = {
  double:  { label: 'x2',      seconds: 20, color: '#cfe3ff', name: 'Double score' },
  shield:  { label: 'Shield',  seconds: 12, color: '#a070ff', name: 'Shield' },
  magnet:  { label: 'Magnet',  seconds: 15, color: '#ff5a5a', name: 'Magnet' },
  speed:   { label: 'Speed',   seconds: 10, color: '#dfe8f0', name: 'Speed' },
  freeze:  { label: 'Freeze',  seconds: 10, color: '#a8d8ff', name: 'Freeze' },
  gravity: { label: 'Gravity', seconds: 8,  color: '#4fd68a', name: 'Gravity lock' },
};

export const isCollectible = (t) => t >= 20 && t <= 37;
export const isFallable = (t) => t === T.BOULDER || isCollectible(t);
export const isRounded = (t) => t === T.BOULDER || t === T.BRICK || isCollectible(t);
export const isEnemy = (t) => t === T.EMBER || t === T.PRISM;

// Difficulty presets. tickMs: game step length; enemyEvery: monsters move
// every n-th tick; quota/time/score multipliers; hp & lives at start.
export const DIFFICULTIES = {
  'super-easy': { label: 'Super Easy', lives: 9, hp: 6, tickMs: 175, enemyEvery: 2, quota: 0.6,  time: 2.0,  score: 0.5,  slime: 0.5, invuln: 2.5 },
  'easy':       { label: 'Easy',       lives: 5, hp: 5, tickMs: 155, enemyEvery: 2, quota: 0.8,  time: 1.5,  score: 0.75, slime: 0.75, invuln: 2.0 },
  'normal':     { label: 'Normal',     lives: 3, hp: 3, tickMs: 135, enemyEvery: 1, quota: 1.0,  time: 1.0,  score: 1.0,  slime: 1.0, invuln: 1.5 },
  'hard':       { label: 'Hard',       lives: 3, hp: 2, tickMs: 120, enemyEvery: 1, quota: 1.15, time: 0.85, score: 1.5,  slime: 1.25, invuln: 1.2 },
  'super-hard': { label: 'Super Hard', lives: 2, hp: 1, tickMs: 105, enemyEvery: 1, quota: 1.3,  time: 0.7,  score: 2.0,  slime: 1.5, invuln: 1.0 },
  'insane':     { label: 'Insane',     lives: 1, hp: 1, tickMs: 90,  enemyEvery: 1, quota: 1.45, time: 0.55, score: 3.0,  slime: 2.0, invuln: 0.8 },
};

export const DIFF_ORDER = ['super-easy', 'easy', 'normal', 'hard', 'super-hard', 'insane'];
