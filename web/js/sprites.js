// Procedurally painted, resolution independent sprites. Every static
// sprite is rendered once per tile size into an offscreen canvas.

import { T } from './tiles.js';

// ---------- colour helpers ----------
export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function shade(hex, amt) {
  // amt -1..1 : darken / lighten
  const [r, g, b] = hexToRgb(hex);
  const f = (c) => Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
export function rgba(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h || w));
  return c;
}

function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function sparkleStar(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}
export { sparkleStar, roundRect };

// ---------- terrain ----------
function drawDirt(ctx, s, col, seed) {
  const r = rand(seed);
  ctx.fillStyle = shade(col, -0.04);
  ctx.fillRect(0, 0, s, s);
  // grains and pebbles
  for (let i = 0; i < s * 0.9; i++) {
    const x = r() * s, y = r() * s, rad = (0.4 + r() * 1.2) * s / 48;
    ctx.fillStyle = r() < 0.5 ? shade(col, -0.35 - r() * 0.2) : shade(col, 0.15 + r() * 0.2);
    ctx.globalAlpha = 0.35 + r() * 0.5;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
  }
  for (let i = 0; i < 3; i++) {
    const x = r() * s, y = r() * s, rad = (1.5 + r() * 2.5) * s / 48;
    ctx.globalAlpha = 0.8;
    const pg = ctx.createRadialGradient(x - rad / 3, y - rad / 3, 0, x, y, rad);
    pg.addColorStop(0, shade(col, 0.25));
    pg.addColorStop(1, shade(col, -0.45));
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.ellipse(x, y, rad, rad * 0.75, r() * 3, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBrick(ctx, s, col, mortar) {
  ctx.fillStyle = mortar;
  ctx.fillRect(0, 0, s, s);
  const rows = 3, bh = s / rows, gap = Math.max(1, s / 32);
  for (let ry = 0; ry < rows; ry++) {
    const off = ry % 2 ? -s / 4 : 0;
    for (let bx = off; bx < s; bx += s / 2) {
      const x = bx + gap / 2, y = ry * bh + gap / 2, w = s / 2 - gap, h = bh - gap;
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      const v = ((ry * 7 + Math.round(bx)) % 5) / 25;
      g.addColorStop(0, shade(col, 0.2 + v));
      g.addColorStop(0.5, shade(col, v - 0.05));
      g.addColorStop(1, shade(col, -0.35));
      ctx.fillStyle = g;
      roundRect(ctx, x, y, w, h, s / 24);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x + 1, y + 1, w - 2, Math.max(1, s / 40));
    }
  }
}

function drawSteel(ctx, s, col) {
  const g = ctx.createLinearGradient(0, 0, s, s);
  g.addColorStop(0, shade(col, 0.45));
  g.addColorStop(0.45, shade(col, 0.05));
  g.addColorStop(0.55, shade(col, -0.1));
  g.addColorStop(1, shade(col, -0.45));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const b = s * 0.08;
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = Math.max(1, s / 30);
  ctx.beginPath(); ctx.moveTo(b, s - b); ctx.lineTo(b, b); ctx.lineTo(s - b, b); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath(); ctx.moveTo(s - b, b); ctx.lineTo(s - b, s - b); ctx.lineTo(b, s - b); ctx.stroke();
  // brushed lines
  ctx.globalAlpha = 0.08;
  ctx.strokeStyle = '#fff';
  for (let i = 0; i < s; i += Math.max(2, s / 16)) {
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(s, i + s * 0.1); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (const [x, y] of [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]) {
    const rg = ctx.createRadialGradient(x * s - s * 0.02, y * s - s * 0.02, 0, x * s, y * s, s * 0.06);
    rg.addColorStop(0, '#fff');
    rg.addColorStop(0.4, shade(col, 0.2));
    rg.addColorStop(1, shade(col, -0.6));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x * s, y * s, s * 0.055, 0, 7); ctx.fill();
  }
}

function drawTransmute(ctx, s, active, phase) {
  drawBrick(ctx, s, active ? '#6a3cc0' : '#4a3a6a', '#1a1028');
  ctx.save();
  ctx.globalAlpha = active ? 0.9 : 0.35;
  ctx.strokeStyle = active ? `hsl(${(280 + phase * 40) % 360},100%,75%)` : '#a98be0';
  ctx.lineWidth = Math.max(1, s / 22);
  ctx.shadowColor = '#c08cff';
  ctx.shadowBlur = active ? s / 5 : 0;
  const c = s / 2;
  ctx.beginPath();
  ctx.arc(c, c, s * 0.22, 0, 7);
  ctx.moveTo(c, c - s * 0.32); ctx.lineTo(c, c + s * 0.32);
  ctx.moveTo(c - s * 0.28, c + s * 0.16); ctx.lineTo(c + s * 0.28, c - s * 0.16);
  ctx.stroke();
  ctx.restore();
}

// ---------- boulder ----------
function drawBoulder(ctx, s, seed) {
  const r = rand(seed * 977 + 13);
  const c = s / 2, R = s * 0.44;
  const pts = [];
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = R * (0.86 + r() * 0.14);
    pts.push([c + Math.cos(a) * rr, c + Math.sin(a) * rr * 0.97]);
  }
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(c + s * 0.04, c + s * 0.36, R * 0.8, R * 0.22, 0, 0, 7); ctx.fill();
  // body: smooth closed curve through points
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const p0 = pts[i % n], p1 = pts[(i + 1) % n];
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    if (i === 0) ctx.moveTo(mx, my);
    else ctx.quadraticCurveTo(p0[0], p0[1], mx, my);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(c - R * 0.4, c - R * 0.45, R * 0.1, c, c, R * 1.1);
  const hue = 25 + seed * 7 % 20;
  g.addColorStop(0, `hsl(${hue},14%,74%)`);
  g.addColorStop(0.45, `hsl(${hue},12%,48%)`);
  g.addColorStop(1, `hsl(${hue},16%,20%)`);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  ctx.clip();
  // speckles
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.12)';
    ctx.beginPath(); ctx.arc(r() * s, r() * s, s * (0.008 + r() * 0.02), 0, 7); ctx.fill();
  }
  // cracks
  ctx.strokeStyle = 'rgba(30,20,15,0.55)';
  ctx.lineWidth = Math.max(1, s / 40);
  for (let k = 0; k < 2; k++) {
    let x = c + (r() - 0.5) * R, y = c + (r() - 0.5) * R;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let j = 0; j < 3; j++) { x += (r() - 0.5) * R * 0.6; y += (r() - 0.5) * R * 0.6; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // moss
  if (seed % 3 === 0) {
    ctx.fillStyle = 'rgba(90,140,60,0.45)';
    for (let i = 0; i < 8; i++) { ctx.beginPath(); ctx.arc(c + (r() - 0.5) * R, c - R * 0.7 + r() * R * 0.3, s * 0.04, 0, 7); ctx.fill(); }
  }
  ctx.restore();
  // rim light
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = Math.max(1, s / 32);
  ctx.beginPath(); ctx.arc(c, c, R * 0.82, Math.PI * 1.05, Math.PI * 1.45); ctx.stroke();
}

// ---------- gems ----------
function facetGem(ctx, outer, inner, base, light, dark) {
  // outer polygon fill
  const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const g = ctx.createLinearGradient(minX, minY, maxX, maxY);
  g.addColorStop(0, light); g.addColorStop(0.5, base); g.addColorStop(1, dark);
  poly(ctx, outer); ctx.fillStyle = g; ctx.fill();
  // facets between outer and inner
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const a = outer[i], b = outer[(i + 1) % n], c = inner[(i + 1) % inner.length], d = inner[i % inner.length];
    const lum = Math.sin(i * 1.7 + 0.6);
    ctx.fillStyle = lum > 0 ? `rgba(255,255,255,${0.08 + lum * 0.22})` : `rgba(0,0,0,${-lum * 0.3})`;
    poly(ctx, [a, b, c, d]); ctx.fill();
  }
  // table
  const tg = ctx.createLinearGradient(minX, minY, maxX, maxY);
  tg.addColorStop(0, 'rgba(255,255,255,0.65)'); tg.addColorStop(0.6, light); tg.addColorStop(1, base);
  poly(ctx, inner); ctx.fillStyle = tg; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  poly(ctx, outer); ctx.stroke();
}

function ring(cx, cy, rx, ry, n, rot = 0) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

function drawEmerald(ctx, s) {
  const c = s / 2, w = s * 0.34, h = s * 0.4, k = s * 0.1;
  const o = [[c - w + k, c - h], [c + w - k, c - h], [c + w, c - h + k], [c + w, c + h - k], [c + w - k, c + h], [c - w + k, c + h], [c - w, c + h - k], [c - w, c - h + k]];
  const iw = w * 0.55, ih = h * 0.6, ik = k * 0.6;
  const i = [[c - iw + ik, c - ih], [c + iw - ik, c - ih], [c + iw, c - ih + ik], [c + iw, c + ih - ik], [c + iw - ik, c + ih], [c - iw + ik, c + ih], [c - iw, c + ih - ik], [c - iw, c - ih + ik]];
  facetGem(ctx, o, i, '#13b35a', '#7dffb0', '#05502a');
}

function drawRuby(ctx, s) {
  const c = s / 2;
  facetGem(ctx, ring(c, c, s * 0.38, s * 0.36, 8, Math.PI / 8), ring(c, c - s * 0.02, s * 0.2, s * 0.18, 8, Math.PI / 8), '#d0123a', '#ff7d95', '#5a0418');
}

function drawSapphire(ctx, s) {
  const c = s / 2;
  facetGem(ctx, ring(c, c, s * 0.3, s * 0.4, 10, -Math.PI / 2), ring(c, c, s * 0.15, s * 0.22, 10, -Math.PI / 2), '#1652d8', '#7fb0ff', '#071c5a');
}

function drawDiamond(ctx, s) {
  const c = s / 2;
  const top = c - s * 0.24, mid = c - s * 0.08, bot = c + s * 0.38;
  const L = c - s * 0.4, R = c + s * 0.4, tl = c - s * 0.22, tr = c + s * 0.22;
  // crown
  const g = ctx.createLinearGradient(L, top, R, bot);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#bdf3ff'); g.addColorStop(0.6, '#7fd6ff'); g.addColorStop(1, '#3a7fb8');
  poly(ctx, [[tl, top], [tr, top], [R, mid], [c, bot], [L, mid]]);
  ctx.fillStyle = g; ctx.fill();
  const facets = [
    [[tl, top], [c, top], [c - s * 0.1, mid], 0.5], [[c, top], [tr, top], [c + s * 0.1, mid], 0.2],
    [[L, mid], [tl, top], [c - s * 0.1, mid], 0.35], [[tr, top], [R, mid], [c + s * 0.1, mid], -0.2],
    [[L, mid], [c - s * 0.1, mid], [c, bot], 0.15], [[c - s * 0.1, mid], [c + s * 0.1, mid], [c, bot], 0.45],
    [[c + s * 0.1, mid], [R, mid], [c, bot], -0.3],
  ];
  for (const [a, b, d, l] of facets) {
    ctx.fillStyle = l > 0 ? `rgba(255,255,255,${l})` : `rgba(0,40,80,${-l})`;
    poly(ctx, [a, b, d]); ctx.fill();
  }
  // rainbow fire
  ctx.globalCompositeOperation = 'overlay';
  const rg = ctx.createLinearGradient(L, bot, R, top);
  ['#ff6b6b', '#ffd36b', '#7bff8a', '#6bd5ff', '#b06bff'].forEach((col, i) => rg.addColorStop(i / 4, col));
  ctx.fillStyle = rg; ctx.globalAlpha = 0.45;
  poly(ctx, [[tl, top], [tr, top], [R, mid], [c, bot], [L, mid]]); ctx.fill();
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(1, s / 48);
  poly(ctx, [[tl, top], [tr, top], [R, mid], [c, bot], [L, mid]]); ctx.stroke();
}

function drawAmethyst(ctx, s) {
  const crystal = (x, y, w, h, tilt) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
    const pts = [[-w / 2, 0], [-w / 2, -h], [0, -h - w * 0.8], [w / 2, -h], [w / 2, 0]];
    const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    g.addColorStop(0, '#5a1a9a'); g.addColorStop(0.45, '#c68cff'); g.addColorStop(0.55, '#9a4ee8'); g.addColorStop(1, '#3a0d6a');
    poly(ctx, pts); ctx.fillStyle = g; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    poly(ctx, [[-w / 2, -h], [0, -h - w * 0.8], [0, -h]]); ctx.fill();
    ctx.strokeStyle = 'rgba(240,210,255,0.6)'; ctx.lineWidth = 1;
    poly(ctx, pts); ctx.stroke();
    ctx.restore();
  };
  // rock base
  ctx.fillStyle = '#3b3140';
  ctx.beginPath(); ctx.ellipse(s / 2, s * 0.8, s * 0.36, s * 0.12, 0, 0, 7); ctx.fill();
  crystal(s * 0.32, s * 0.82, s * 0.16, s * 0.3, -0.45);
  crystal(s * 0.68, s * 0.82, s * 0.16, s * 0.28, 0.45);
  crystal(s * 0.5, s * 0.84, s * 0.2, s * 0.46, 0);
}

function nugget(ctx, s, seed, cols) {
  const r = rand(seed);
  const c = s / 2;
  const pts = ring(c, c + s * 0.03, s * 0.34, s * 0.28, 9).map(([x, y]) => [c + (x - c) * (0.75 + r() * 0.35), c + (y - c) * (0.75 + r() * 0.35)]);
  ctx.beginPath();
  for (let i = 0; i <= pts.length; i++) {
    const p0 = pts[i % pts.length], p1 = pts[(i + 1) % pts.length];
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    if (i === 0) ctx.moveTo(mx, my); else ctx.quadraticCurveTo(p0[0], p0[1], mx, my);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(c - s * 0.12, c - s * 0.12, s * 0.02, c, c, s * 0.4);
  g.addColorStop(0, cols[0]); g.addColorStop(0.35, cols[1]); g.addColorStop(0.8, cols[2]); g.addColorStop(1, cols[3]);
  ctx.fillStyle = g; ctx.fill();
  ctx.save(); ctx.clip();
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath(); ctx.arc(c + (r() - 0.5) * s * 0.5, c + (r() - 0.5) * s * 0.4, s * 0.04, 0, 7); ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.ellipse(c - s * 0.1, c - s * 0.1, s * 0.07, s * 0.035, -0.6, 0, 7); ctx.fill();
}

function drawPlatinum(ctx, s) {
  const c = s / 2;
  const top = [[c - s * 0.26, c - s * 0.16], [c + s * 0.3, c - s * 0.16], [c + s * 0.2, c - s * 0.02], [c - s * 0.36, c - s * 0.02]];
  const front = [[c - s * 0.36, c - s * 0.02], [c + s * 0.2, c - s * 0.02], [c + s * 0.24, c + s * 0.22], [c - s * 0.4, c + s * 0.22]];
  const side = [[c + s * 0.2, c - s * 0.02], [c + s * 0.3, c - s * 0.16], [c + s * 0.36, c + s * 0.06], [c + s * 0.24, c + s * 0.22]];
  let g = ctx.createLinearGradient(0, c - s * 0.16, 0, c);
  g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#b8c8dc');
  poly(ctx, top); ctx.fillStyle = g; ctx.fill();
  g = ctx.createLinearGradient(0, c, 0, c + s * 0.22);
  g.addColorStop(0, '#d8e4f2'); g.addColorStop(1, '#7088a8');
  poly(ctx, front); ctx.fillStyle = g; ctx.fill();
  poly(ctx, side); ctx.fillStyle = '#8ea2bc'; ctx.fill();
  ctx.fillStyle = 'rgba(40,60,90,0.7)';
  ctx.font = `bold ${Math.round(s * 0.17)}px sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('Pt', c - s * 0.08, c + s * 0.11);
}

function drawHeart(ctx, s) {
  const c = s / 2;
  ctx.save(); ctx.translate(c, c + s * 0.04); ctx.scale(s / 100, s / 100);
  ctx.beginPath();
  ctx.moveTo(0, 30);
  ctx.bezierCurveTo(-45, 0, -40, -38, -18, -38);
  ctx.bezierCurveTo(-6, -38, 0, -28, 0, -20);
  ctx.bezierCurveTo(0, -28, 6, -38, 18, -38);
  ctx.bezierCurveTo(40, -38, 45, 0, 0, 30);
  ctx.closePath();
  const g = ctx.createRadialGradient(-12, -20, 2, 0, -5, 45);
  g.addColorStop(0, '#ffe3ee'); g.addColorStop(0.4, '#ff8fb8'); g.addColorStop(1, '#a0204e');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.beginPath(); ctx.ellipse(-18, -22, 7, 4, -0.7, 0, 7); ctx.fill();
  ctx.restore();
}

function drawOpal(ctx, s) {
  const c = s / 2, r = rand(77);
  ctx.save();
  ctx.beginPath(); ctx.ellipse(c, c, s * 0.3, s * 0.38, 0, 0, 7);
  const g = ctx.createRadialGradient(c - s * 0.1, c - s * 0.12, 1, c, c, s * 0.4);
  g.addColorStop(0, '#fff4e0'); g.addColorStop(0.5, '#ffb070'); g.addColorStop(1, '#b8401a');
  ctx.fillStyle = g; ctx.fill(); ctx.clip();
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `hsla(${r() * 360},100%,65%,0.6)`;
    ctx.beginPath(); ctx.ellipse(c + (r() - 0.5) * s * 0.55, c + (r() - 0.5) * s * 0.7, s * 0.06, s * 0.03, r() * 3, 0, 7); ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,240,220,0.7)'; ctx.lineWidth = Math.max(1, s / 36);
  ctx.beginPath(); ctx.ellipse(c, c, s * 0.3, s * 0.38, 0, 0, 7); ctx.stroke();
  // little "+" life glyph
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(c - s * 0.02, c - s * 0.1, s * 0.04, s * 0.2);
  ctx.fillRect(c - s * 0.1, c - s * 0.02, s * 0.2, s * 0.04);
}

function drawTopaz(ctx, s) {
  const c = s / 2;
  facetGem(ctx, ring(c, c, s * 0.38, s * 0.38, 6, Math.PI / 6), ring(c, c, s * 0.2, s * 0.2, 6, Math.PI / 6), '#f08a10', '#ffe08a', '#7a3a00');
  ctx.strokeStyle = 'rgba(80,30,0,0.85)'; ctx.lineWidth = Math.max(1.5, s / 22); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(c, c, s * 0.13, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(c, c - s * 0.09); ctx.moveTo(c, c); ctx.lineTo(c + s * 0.07, c + s * 0.02); ctx.stroke();
}

function drawObsidian(ctx, s) {
  const c = s / 2;
  const pts = [[c - s * 0.05, c - s * 0.42], [c + s * 0.3, c - s * 0.12], [c + s * 0.2, c + s * 0.38], [c - s * 0.25, c + s * 0.3], [c - s * 0.34, c - s * 0.05]];
  const g = ctx.createLinearGradient(c - s * 0.3, c - s * 0.4, c + s * 0.3, c + s * 0.4);
  g.addColorStop(0, '#5a4a7a'); g.addColorStop(0.35, '#120c1c'); g.addColorStop(0.7, '#2a1a40'); g.addColorStop(1, '#05030a');
  poly(ctx, pts); ctx.fillStyle = g; ctx.fill();
  ctx.fillStyle = 'rgba(190,150,255,0.35)';
  poly(ctx, [pts[0], pts[1], [c, c]]); ctx.fill();
  ctx.strokeStyle = 'rgba(200,170,255,0.8)'; ctx.lineWidth = Math.max(1, s / 40);
  poly(ctx, pts); ctx.stroke();
  // shield glyph
  ctx.strokeStyle = 'rgba(210,180,255,0.9)'; ctx.lineWidth = Math.max(1.2, s / 30);
  ctx.beginPath();
  ctx.moveTo(c, c - s * 0.12); ctx.lineTo(c + s * 0.1, c - s * 0.07); ctx.lineTo(c + s * 0.08, c + s * 0.06);
  ctx.lineTo(c, c + s * 0.13); ctx.lineTo(c - s * 0.08, c + s * 0.06); ctx.lineTo(c - s * 0.1, c - s * 0.07); ctx.closePath();
  ctx.stroke();
}

function drawMagnetite(ctx, s) {
  const c = s / 2;
  ctx.save();
  ctx.translate(c, c + s * 0.04);
  ctx.rotate(-0.4);
  ctx.lineWidth = s * 0.16;
  ctx.lineCap = 'butt';
  const g = ctx.createLinearGradient(-s * 0.3, 0, s * 0.3, 0);
  g.addColorStop(0, '#2a2a30'); g.addColorStop(0.5, '#8a8a96'); g.addColorStop(1, '#2a2a30');
  ctx.strokeStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, s * 0.2, Math.PI, 0); ctx.lineTo(s * 0.2, s * 0.18); ctx.moveTo(-s * 0.2, 0); ctx.lineTo(-s * 0.2, s * 0.18); ctx.stroke();
  ctx.fillStyle = '#e0343a'; ctx.fillRect(-s * 0.28, s * 0.12, s * 0.16, s * 0.12);
  ctx.fillStyle = '#d8dde6'; ctx.fillRect(s * 0.12, s * 0.12, s * 0.16, s * 0.12);
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  ctx.fillRect(-s * 0.27, s * 0.13, s * 0.05, s * 0.1);
  ctx.restore();
}

function drawQuicksilver(ctx, s) {
  const c = s / 2;
  ctx.beginPath();
  ctx.moveTo(c, c - s * 0.4);
  ctx.bezierCurveTo(c + s * 0.12, c - s * 0.15, c + s * 0.32, c + s * 0.02, c + s * 0.3, c + s * 0.16);
  ctx.bezierCurveTo(c + s * 0.28, c + s * 0.38, c - s * 0.28, c + s * 0.38, c - s * 0.3, c + s * 0.16);
  ctx.bezierCurveTo(c - s * 0.32, c + s * 0.02, c - s * 0.12, c - s * 0.15, c, c - s * 0.4);
  const g = ctx.createRadialGradient(c - s * 0.1, c, s * 0.02, c, c + s * 0.1, s * 0.38);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#c8d2dc'); g.addColorStop(0.7, '#6c7884'); g.addColorStop(1, '#2a323a');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = Math.max(1, s / 40); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.ellipse(c - s * 0.1, c + s * 0.04, s * 0.05, s * 0.09, 0.3, 0, 7); ctx.fill();
  // speed lines
  ctx.strokeStyle = 'rgba(200,230,255,0.7)'; ctx.lineWidth = Math.max(1, s / 30); ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(c - s * 0.46, c + s * (0.02 + i * 0.1)); ctx.lineTo(c - s * 0.36, c + s * (0.02 + i * 0.1)); ctx.stroke(); }
}

function drawMoonstone(ctx, s) {
  const c = s / 2;
  const g = ctx.createRadialGradient(c - s * 0.08, c - s * 0.1, 1, c, c, s * 0.4);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#cfe6ff'); g.addColorStop(1, '#5a86c0');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(c, c, s * 0.36, 0, 7); ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.arc(c + s * 0.16, c - s * 0.1, s * 0.3, 0, 7); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(190,225,255,0.9)';
  sparkleStar(ctx, c + s * 0.2, c + s * 0.18, s * 0.09, '#eaf6ff');
  sparkleStar(ctx, c + s * 0.3, c - s * 0.25, s * 0.06, '#eaf6ff');
}

function drawJade(ctx, s) {
  const c = s / 2;
  const g = ctx.createRadialGradient(c - s * 0.12, c - s * 0.12, 1, c, c, s * 0.4);
  g.addColorStop(0, '#b8ffd8'); g.addColorStop(0.5, '#2fb870'); g.addColorStop(1, '#0a5a32');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(c, c, s * 0.38, 0, 7); ctx.arc(c, c, s * 0.13, 0, 7, true); ctx.fill('evenodd');
  ctx.strokeStyle = 'rgba(220,255,235,0.6)'; ctx.lineWidth = Math.max(1, s / 36);
  ctx.beginPath(); ctx.arc(c, c, s * 0.26, 0, 7); ctx.stroke();
  // down arrow crossed: gravity lock
  ctx.strokeStyle = 'rgba(10,60,30,0.8)'; ctx.lineWidth = Math.max(1.2, s / 28);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * s * 0.29, c + Math.sin(a) * s * 0.29); ctx.lineTo(c + Math.cos(a) * s * 0.35, c + Math.sin(a) * s * 0.35); ctx.stroke();
  }
}

function drawPyrite(ctx, s) {
  const cube = (x, y, k) => {
    const t = [[x, y - k], [x + k, y - k * 0.5], [x, y], [x - k, y - k * 0.5]];
    const l = [[x - k, y - k * 0.5], [x, y], [x, y + k], [x - k, y + k * 0.5]];
    const r = [[x, y], [x + k, y - k * 0.5], [x + k, y + k * 0.5], [x, y + k]];
    poly(ctx, t); ctx.fillStyle = '#fff2a0'; ctx.fill();
    poly(ctx, l); ctx.fillStyle = '#c89a1a'; ctx.fill();
    poly(ctx, r); ctx.fillStyle = '#e8c53a'; ctx.fill();
    ctx.strokeStyle = 'rgba(90,60,0,0.6)'; ctx.lineWidth = 1;
    poly(ctx, t); ctx.stroke(); poly(ctx, l); ctx.stroke(); poly(ctx, r); ctx.stroke();
  };
  cube(s * 0.34, s * 0.6, s * 0.16);
  cube(s * 0.66, s * 0.62, s * 0.14);
  cube(s * 0.5, s * 0.42, s * 0.18);
  // fuse spark hint
  ctx.strokeStyle = '#3a2a10'; ctx.lineWidth = Math.max(1, s / 30);
  ctx.beginPath(); ctx.moveTo(s * 0.5, s * 0.24); ctx.quadraticCurveTo(s * 0.56, s * 0.12, s * 0.68, s * 0.14); ctx.stroke();
  sparkleStar(ctx, s * 0.7, s * 0.13, s * 0.07, '#ffdd55');
}

const STATIC_DRAW = {
  [T.EMERALD]: drawEmerald, [T.RUBY]: drawRuby, [T.SAPPHIRE]: drawSapphire, [T.DIAMOND]: drawDiamond,
  [T.AMETHYST]: drawAmethyst,
  [T.COPPER]: (c, s) => nugget(c, s, 11, ['#ffd0a8', '#e8834a', '#a24a1c', '#5a2408']),
  [T.SILVER]: (c, s) => nugget(c, s, 23, ['#ffffff', '#d8e0e8', '#8a96a4', '#46505c']),
  [T.GOLD]: (c, s) => nugget(c, s, 37, ['#fffbe0', '#ffd23b', '#c08a0a', '#6a4400']),
  [T.PLATINUM]: drawPlatinum, [T.HEART]: drawHeart, [T.OPAL]: drawOpal, [T.TOPAZ]: drawTopaz,
  [T.OBSIDIAN]: drawObsidian, [T.MAGNETITE]: drawMagnetite, [T.QUICKSILVER]: drawQuicksilver,
  [T.MOONSTONE]: drawMoonstone, [T.JADE]: drawJade, [T.PYRITE]: drawPyrite,
};

/** Build the sprite atlas for tile size s (device pixels) and theme colours. */
export function buildSprites(s, theme) {
  const sp = { size: s, dirt: [], boulder: [], item: {} };
  for (let v = 0; v < 4; v++) {
    const c = makeCanvas(s); drawDirt(c.getContext('2d'), s, theme.dirt, 1234 + v * 99); sp.dirt.push(c);
  }
  let c = makeCanvas(s); drawBrick(c.getContext('2d'), s, theme.brick, shade(theme.brick, -0.7)); sp.brick = c;
  c = makeCanvas(s); drawSteel(c.getContext('2d'), s, theme.steel); sp.steel = c;
  sp.transmute = [];
  for (let k = 0; k < 6; k++) {
    c = makeCanvas(s); drawTransmute(c.getContext('2d'), s, k > 0, k); sp.transmute.push(c);
  }
  for (let v = 0; v < 3; v++) {
    c = makeCanvas(s); drawBoulder(c.getContext('2d'), s, v + 1); sp.boulder.push(c);
  }
  for (const k in STATIC_DRAW) {
    c = makeCanvas(s);
    const ctx = c.getContext('2d');
    ctx.save();
    // slight drop shadow for depth
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = s / 14; ctx.shadowOffsetY = s / 28;
    STATIC_DRAW[k](ctx, s);
    ctx.restore();
    sp.item[k] = c;
  }
  // radial glow used for lights
  c = makeCanvas(64);
  const g = c.getContext('2d').createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  const gctx = c.getContext('2d'); gctx.fillStyle = g; gctx.fillRect(0, 0, 64, 64);
  sp.glow = c;
  return sp;
}

/** Render a single item icon (for help pages / HUD) as a data URL. */
export function itemIconURL(t, size = 48) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  if (STATIC_DRAW[t]) STATIC_DRAW[t](ctx, size);
  return c.toDataURL();
}
export function boulderIconURL(size = 48) {
  const c = makeCanvas(size); drawBoulder(c.getContext('2d'), size, 1); return c.toDataURL();
}

// ---------- animated actors (drawn every frame) ----------

/** The digger: a little miner with helmet and head lamp. */
export function drawPlayer(ctx, x, y, s, st, colors) {
  const t = st.time;
  const c = s / 2;
  ctx.save();
  ctx.translate(x + c, y + c);
  const side = st.facing === 1 || st.facing === 3;
  const flip = (side ? st.facing === 3 : st.lastHoriz === 3) ? -1 : 1;
  ctx.scale(flip, 1);
  const walk = st.moving ? Math.sin(t * 18) : 0;
  const bob = st.moving ? Math.abs(Math.sin(t * 18)) * s * 0.03 : Math.sin(t * 2.5) * s * 0.008;
  const k = s / 100;
  ctx.translate(0, -bob);

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(0, 44 * k + bob, 24 * k, 6 * k, 0, 0, 7); ctx.fill();

  // legs
  ctx.lineCap = 'round';
  ctx.strokeStyle = shade(colors.suit, -0.35);
  ctx.lineWidth = 11 * k;
  ctx.beginPath(); ctx.moveTo(-7 * k, 18 * k); ctx.lineTo(-7 * k + walk * 9 * k, 38 * k); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(7 * k, 18 * k); ctx.lineTo(7 * k - walk * 9 * k, 38 * k); ctx.stroke();
  // boots
  ctx.fillStyle = '#3a2416';
  roundRect(ctx, -13 * k + walk * 9 * k, 34 * k, 14 * k, 8 * k, 3 * k); ctx.fill();
  roundRect(ctx, 1 * k - walk * 9 * k, 34 * k, 14 * k, 8 * k, 3 * k); ctx.fill();

  // body
  const bg = ctx.createLinearGradient(-18 * k, -10 * k, 18 * k, 24 * k);
  bg.addColorStop(0, shade(colors.suit, 0.25)); bg.addColorStop(1, shade(colors.suit, -0.3));
  ctx.fillStyle = bg;
  roundRect(ctx, -17 * k, -8 * k, 34 * k, 30 * k, 9 * k); ctx.fill();
  // straps & belt
  ctx.fillStyle = shade(colors.suit, -0.45);
  ctx.fillRect(-17 * k, 12 * k, 34 * k, 5 * k);
  ctx.fillStyle = '#ffd23b';
  ctx.fillRect(-3 * k, 12 * k, 6 * k, 5 * k);
  // reflective stripe
  ctx.fillStyle = 'rgba(255,255,180,0.7)';
  ctx.fillRect(-17 * k, 3 * k, 34 * k, 3 * k);

  // arms + pickaxe
  const swing = st.digging ? Math.sin(t * 30) * 0.8 : walk * 0.4;
  ctx.save();
  ctx.translate(10 * k, -2 * k);
  ctx.rotate(0.5 + swing);
  ctx.strokeStyle = shade(colors.suit, -0.15); ctx.lineWidth = 9 * k;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 18 * k); ctx.stroke();
  ctx.strokeStyle = '#8a5a2a'; ctx.lineWidth = 4 * k;
  ctx.beginPath(); ctx.moveTo(0, 18 * k); ctx.lineTo(0, 36 * k); ctx.stroke();
  ctx.strokeStyle = '#c0c8d0'; ctx.lineWidth = 5 * k;
  ctx.beginPath(); ctx.moveTo(-10 * k, 30 * k); ctx.quadraticCurveTo(0, 26 * k, 12 * k, 34 * k); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = shade(colors.suit, -0.25); ctx.lineWidth = 9 * k;
  ctx.beginPath(); ctx.moveTo(-12 * k, -2 * k); ctx.lineTo(-16 * k - walk * 4 * k, 16 * k); ctx.stroke();

  // head
  const hg = ctx.createRadialGradient(-4 * k, -26 * k, 2 * k, 0, -22 * k, 18 * k);
  hg.addColorStop(0, '#ffe2c4'); hg.addColorStop(1, '#d89a6a');
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.arc(0, -22 * k, 15 * k, 0, 7); ctx.fill();
  // eyes (blink)
  const blink = (Math.sin(t * 1.3) > 0.985) ? 0.15 : 1;
  ctx.fillStyle = '#2a1a10';
  const ex = side ? 5 * k : 0;
  ctx.beginPath(); ctx.ellipse(-5 * k + ex, -21 * k, 2.2 * k, 3 * k * blink, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.ellipse(5 * k + ex, -21 * k, 2.2 * k, 3 * k * blink, 0, 0, 7); ctx.fill();
  // smile / grit
  ctx.strokeStyle = '#7a3a20'; ctx.lineWidth = 1.6 * k;
  ctx.beginPath();
  if (st.hurt) { ctx.moveTo(-4 * k + ex, -12 * k); ctx.lineTo(4 * k + ex, -13 * k); }
  else ctx.arc(ex, -15 * k, 4 * k, 0.2, Math.PI - 0.2);
  ctx.stroke();
  // helmet
  const hel = ctx.createLinearGradient(0, -42 * k, 0, -24 * k);
  hel.addColorStop(0, shade(colors.helmet, 0.35)); hel.addColorStop(1, shade(colors.helmet, -0.2));
  ctx.fillStyle = hel;
  ctx.beginPath(); ctx.arc(0, -26 * k, 17 * k, Math.PI, 0); ctx.fill();
  ctx.fillStyle = shade(colors.helmet, -0.3);
  roundRect(ctx, -21 * k, -28 * k, 42 * k, 5 * k, 2 * k); ctx.fill();
  // lamp
  const lx = side ? 12 * k : 0;
  ctx.fillStyle = '#555';
  ctx.beginPath(); ctx.arc(lx, -34 * k, 6 * k, 0, 7); ctx.fill();
  ctx.fillStyle = '#fffbd0';
  ctx.shadowColor = '#fff6a0'; ctx.shadowBlur = 12 * k;
  ctx.beginPath(); ctx.arc(lx, -34 * k, 4 * k, 0, 7); ctx.fill();
  ctx.shadowBlur = 0;
  if (side) {
    const beam = ctx.createLinearGradient(lx, 0, lx + 45 * k, 0);
    beam.addColorStop(0, 'rgba(255,250,200,0.35)'); beam.addColorStop(1, 'rgba(255,250,200,0)');
    ctx.fillStyle = beam;
    ctx.beginPath(); ctx.moveTo(lx, -36 * k); ctx.lineTo(lx + 45 * k, -46 * k); ctx.lineTo(lx + 45 * k, -20 * k); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

export function drawEmber(ctx, x, y, s, t, seed) {
  const c = s / 2, cx = x + c, cy = y + c;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const R = s * 0.34;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + t * 3 + seed;
    const fl = R * (0.9 + 0.35 * Math.sin(t * 13 + i * 2.1 + seed));
    const g = ctx.createRadialGradient(cx, cy, 0, cx + Math.cos(a) * fl * 0.4, cy + Math.sin(a) * fl * 0.4 - s * 0.05, fl * 0.75);
    g.addColorStop(0, 'rgba(255,200,80,0.5)'); g.addColorStop(1, 'rgba(255,60,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx + Math.cos(a) * fl * 0.4, cy + Math.sin(a) * fl * 0.4 - s * 0.05, fl * 0.75, 0, 7); ctx.fill();
  }
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.75);
  core.addColorStop(0, '#fffbe0'); core.addColorStop(0.4, '#ffcc40'); core.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = core;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, 0, 7); ctx.fill();
  ctx.restore();
  // angry eyes
  ctx.fillStyle = '#3a0a00';
  const ey = cy - s * 0.02;
  ctx.beginPath(); ctx.moveTo(cx - s * 0.13, ey - s * 0.05); ctx.lineTo(cx - s * 0.03, ey); ctx.lineTo(cx - s * 0.12, ey + s * 0.03); ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx + s * 0.13, ey - s * 0.05); ctx.lineTo(cx + s * 0.03, ey); ctx.lineTo(cx + s * 0.12, ey + s * 0.03); ctx.fill();
}

export function drawPrism(ctx, x, y, s, t, seed) {
  const c = s / 2, cx = x + c, cy = y + c;
  const rot = t * 2.2 + seed;
  const sx = Math.cos(rot);
  ctx.save();
  ctx.translate(cx, cy + Math.sin(t * 3 + seed) * s * 0.04);
  // glow
  ctx.globalCompositeOperation = 'lighter';
  const gg = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.5);
  gg.addColorStop(0, 'rgba(180,140,255,0.45)'); gg.addColorStop(1, 'rgba(120,60,255,0)');
  ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(0, 0, s * 0.5, 0, 7); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  // two mirrored triangular blades rotating around the vertical axis
  for (const side of [-1, 1]) {
    const w = s * 0.36 * sx * side;
    const g = ctx.createLinearGradient(0, -s * 0.35, w, s * 0.35);
    const h0 = (t * 90 + (side > 0 ? 0 : 180)) % 360;
    g.addColorStop(0, `hsl(${h0},100%,80%)`);
    g.addColorStop(0.5, `hsl(${(h0 + 60) % 360},100%,60%)`);
    g.addColorStop(1, `hsl(${(h0 + 140) % 360},90%,45%)`);
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.6 + 0.4 * Math.abs(sx);
    ctx.beginPath(); ctx.moveTo(0, -s * 0.38); ctx.lineTo(w, s * 0.1); ctx.lineTo(0, s * 0.38); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = Math.max(1, s / 48); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(0, 0, s * 0.05, 0, 7); ctx.fill();
  ctx.restore();
}

export function drawSlime(ctx, x, y, s, t, seed, nb) {
  const c = s / 2, cx = x + c, cy = y + c;
  const col = '#5cff6a';
  ctx.save();
  const g = ctx.createRadialGradient(cx - s * 0.12, cy - s * 0.15, s * 0.05, cx, cy, s * 0.6);
  g.addColorStop(0, '#d8ffb0'); g.addColorStop(0.4, col); g.addColorStop(1, '#127a2a');
  ctx.fillStyle = g;
  // bridges to neighbouring slime cells make the mass look connected
  const b = s * 0.36;
  if (nb & 1) ctx.fillRect(cx - b, y - 1, b * 2, c + 1);
  if (nb & 2) ctx.fillRect(cx, cy - b, c + 1, b * 2);
  if (nb & 4) ctx.fillRect(cx - b, cy, b * 2, c + 1);
  if (nb & 8) ctx.fillRect(x - 1, cy - b, c + 1, b * 2);
  ctx.beginPath();
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = s * (0.42 + 0.05 * Math.sin(a * 3 + t * 4 + seed) + 0.03 * Math.sin(a * 5 - t * 3));
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.fill();
  // bubbles
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  for (let i = 0; i < 3; i++) {
    const p = (t * 0.6 + i / 3 + seed * 0.01) % 1;
    ctx.beginPath(); ctx.arc(cx + Math.sin(seed + i * 2) * s * 0.18, cy + s * 0.25 - p * s * 0.5, s * 0.04 * (1 - p) + 1, 0, 7); ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.beginPath(); ctx.ellipse(cx - s * 0.15, cy - s * 0.18, s * 0.08, s * 0.04, -0.6, 0, 7); ctx.fill();
  ctx.restore();
}

export function drawExit(ctx, x, y, s, t, open) {
  const c = s / 2, cx = x + c, cy = y + c;
  ctx.save();
  // stone arch
  ctx.fillStyle = '#2a2430';
  roundRect(ctx, x + s * 0.06, y + s * 0.04, s * 0.88, s * 0.92, s * 0.3); ctx.fill();
  ctx.strokeStyle = '#8a7a9a'; ctx.lineWidth = Math.max(1, s / 20);
  ctx.stroke();
  if (!open) {
    ctx.fillStyle = '#4a4050';
    roundRect(ctx, x + s * 0.18, y + s * 0.16, s * 0.64, s * 0.74, s * 0.22); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = Math.max(1, s / 30);
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(x + s * 0.18, y + s * (0.16 + i * 0.18)); ctx.lineTo(x + s * 0.82, y + s * (0.16 + i * 0.18)); ctx.stroke(); }
    // rune lock pulses slowly
    ctx.fillStyle = `rgba(255,180,60,${0.4 + 0.3 * Math.sin(t * 2)})`;
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.09, 0, 7); ctx.fill();
  } else {
    ctx.beginPath();
    roundRect(ctx, x + s * 0.16, y + s * 0.14, s * 0.68, s * 0.78, s * 0.26);
    ctx.clip();
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.5);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#8af0ff'); g.addColorStop(0.7, '#5a3aff'); g.addColorStop(1, '#1a0a40');
    ctx.fillStyle = g; ctx.fillRect(x, y, s, s);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineWidth = Math.max(1.5, s / 22);
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = `hsla(${(t * 60 + i * 120) % 360},100%,70%,0.6)`;
      ctx.beginPath();
      for (let a = 0; a < Math.PI * 4; a += 0.2) {
        const r = (a / (Math.PI * 4)) * s * 0.45;
        const px = cx + Math.cos(a + t * 4 + i * 2.1) * r, py = cy + Math.sin(a + t * 4 + i * 2.1) * r;
        if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawBomb(ctx, x, y, s, t, fuse) {
  const c = s / 2, cx = x + c, cy = y + c + s * 0.06;
  const pulse = fuse < 8 ? (Math.sin(t * 30) > 0 ? 1 : 0) : 0;
  const g = ctx.createRadialGradient(cx - s * 0.1, cy - s * 0.1, 1, cx, cy, s * 0.32);
  g.addColorStop(0, pulse ? '#ff8a6a' : '#6a6a7a'); g.addColorStop(1, '#0a0a12');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, s * 0.3, 0, 7); ctx.fill();
  ctx.fillStyle = '#333';
  ctx.fillRect(cx - s * 0.08, cy - s * 0.36, s * 0.16, s * 0.08);
  ctx.strokeStyle = '#c8a060'; ctx.lineWidth = Math.max(1, s / 30);
  ctx.beginPath(); ctx.moveTo(cx, cy - s * 0.36); ctx.quadraticCurveTo(cx + s * 0.08, cy - s * 0.48, cx + s * 0.18, cy - s * 0.44); ctx.stroke();
  sparkleStar(ctx, cx + s * 0.18, cy - s * 0.44, s * (0.08 + 0.04 * Math.sin(t * 40)), '#ffe060');
}

export function drawExplosion(ctx, x, y, s, stage, kind) {
  const c = s / 2, cx = x + c, cy = y + c;
  const p = 1 - stage / 5; // 0 -> 1 over the explosion
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const R = s * (0.45 + p * 0.35);
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
  if (kind === 2) {
    g.addColorStop(0, `rgba(255,255,255,${1 - p * 0.6})`); g.addColorStop(0.4, `rgba(140,220,255,${0.9 - p * 0.6})`); g.addColorStop(1, 'rgba(120,60,255,0)');
  } else {
    g.addColorStop(0, `rgba(255,255,220,${1 - p * 0.7})`); g.addColorStop(0.35, `rgba(255,170,40,${0.95 - p * 0.6})`); g.addColorStop(1, 'rgba(200,30,0,0)');
  }
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
  ctx.restore();
  if (p > 0.5) {
    ctx.fillStyle = `rgba(60,50,50,${(p - 0.5) * 0.8})`;
    ctx.beginPath(); ctx.arc(cx, cy - p * s * 0.1, s * 0.3 * p, 0, 7); ctx.fill();
  }
}
