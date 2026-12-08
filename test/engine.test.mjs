// Engine unit tests: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../web/js/engine.js';
import { T } from '../web/js/tiles.js';

function level(rows, extra = {}) {
  let available = 0;
  for (const r of rows) for (const c of r) if ('ersda'.includes(c)) available++;
  return { id: 't', name: 'Test', required: 1, time: 100, width: rows[0].length, height: rows.length, map: rows, available, ...extra };
}
const idle = { dir: -1, grab: false, bomb: false };
const go = (dir, extra = {}) => ({ dir, grab: false, bomb: false, ...extra });

test('boulder falls and hurts the player', () => {
  const g = new Game([level([
    'SSSSS',
    'S O S',
    'S   S',
    'S P S',
    'SX.eS',
    'SSSSS',
  ])], 'normal');
  const hp = g.hp;
  g.tick(idle); g.tick(idle);
  assert.equal(g.hp, hp - 1);
});

test('collecting gems opens the exit and completes the level', () => {
  const g = new Game([level([
    'SSSSSS',
    'SPe.XS',
    'S....S',
    'SSSSSS',
  ])], 'normal');
  g.tick(go(1));
  assert.equal(g.collected, 1);
  assert.ok(g.exitOpen);
  g.tick(go(1)); g.tick(go(1));
  assert.equal(g.state, 'complete');
  assert.ok(g.score > 0);
});

test('grab collects without moving', () => {
  const g = new Game([level(['SSSSS', 'SPe.S', 'SX..S', 'SSSSS'])], 'normal');
  g.tick(go(1, { grab: true }));
  assert.equal(g.px, 1);
  assert.equal(g.collected, 1);
});

test('prism crushed by boulder becomes diamonds', () => {
  const g = new Game([level([
    'SSSSSSS',
    'S..O..S',
    'S.....S',
    'S##B##S',
    'S#####S',
    'SP...XS',
    'SSSSSSS',
  ], { available: 9 })], 'normal');
  g.grid[g.idx(3, 2)] = T.EMPTY; // let the boulder drop
  for (let i = 0; i < 12; i++) g.tick(idle);
  let diamonds = 0;
  for (const t of g.grid) if (t === T.DIAMOND) diamonds++;
  assert.ok(diamonds >= 3, `expected diamonds, got ${diamonds}`);
});

test('pushing a boulder needs a free cell behind it', () => {
  const g = new Game([level(['SSSSSS', 'SPO .S', 'S...XS', 'SSSSSS'], { required: 1, available: 0 })], 'normal');
  g.required = 99;
  g.tick(go(1)); g.tick(go(1));
  assert.equal(g.grid[g.idx(3, 1)], T.BOULDER);
  assert.equal(g.px, 2);
});

test('difficulty changes lives and quota', () => {
  const L = level(['SSSSSSSS', 'SPeeeeXS', 'S......S', 'SSSSSSSS'], { required: 4 });
  assert.equal(new Game([L], 'super-easy').lives, 9);
  assert.equal(new Game([L], 'insane').lives, 1);
  assert.ok(new Game([L], 'super-easy').required < new Game([L], 'insane').required + 1);
});

test('time running out costs a life', () => {
  const g = new Game([level(['SSSSS', 'SPeXS', 'S...S', 'SSSSS'], { time: 10 })], 'normal');
  const lives = g.lives;
  for (let i = 0; i < 400 && g.lives === lives; i++) g.tick(idle);
  assert.equal(g.lives, lives - 1);
});

test('explosions burn out while the player is dying', () => {
  const g = new Game([level(['SSSSSS', 'SP..XS', 'S.e..S', 'SSSSSS'])], 'normal');
  g.kill('test');
  for (let i = 0; i < 8; i++) g.tick(idle);
  assert.ok(!g.grid.includes(T.EXPLOSION), 'explosion should have burnt out');
});
