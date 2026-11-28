// Fruit Disco: tap the dancing fruit. Made for very small hands: no words, no menus, nothing to lose.
import { Music, BPM } from './music.js';
import { FRUITS, FRUIT_NAMES, drawFace } from './fruits.js';

const MAX_FRUITS = 6;
const SCENE_SECONDS = 30; // then a new group of dancers takes over
const SPAWN_GAP = 0.25; // seconds between new fruit, however fast the taps come
const INK = '#2a1020';
const CONFETTI = ['#ff4f6d', '#ffd93b', '#4fd1ff', '#7dff6a', '#c78bff', '#ff9a1f', '#ffffff'];
const THEMES = [[330, 200, 50], [280, 170, 20], [190, 300, 60], [20, 260, 140]]; // spotlight hues

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const music = new Music();
let W = 0, H = 0;

const hash = (n) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };
const stars = Array.from({ length: 50 }, (_, i) => ({ x: hash(i + 1), y: hash(i + 101) * 0.7, p: i * 1.7 }));

const disco = {
  MAX_FRUITS, SCENE_SECONDS, FRUIT_NAMES,
  started: false,
  time: 0,
  sceneT: 0,
  theme: 0,
  fruits: [],
  particles: [],
  lastSpawn: -1,
  lastTap: 0,
  nextId: 1,
};
window.disco = disco;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const beatNow = () => (music.running ? music.beat() : disco.time * BPM / 60);
const active = () => disco.fruits.filter((f) => !f.leaving);

// ------------------------------------------------------------------ layout

/** Give every dancer a home spot and size so the whole group fits the screen. */
function layout() {
  const list = active(), n = list.length;
  if (!n) return;
  let cols, rows;
  if (W >= H) { rows = n <= 4 ? 1 : 2; cols = Math.ceil(n / rows); }
  else { cols = n <= 3 ? 1 : 2; rows = Math.ceil(n / cols); }
  const top = H * 0.04, cellW = W / cols, cellH = (H - top) / rows;
  const R = Math.min(cellW / 2.9, cellH / 3.3, 170);
  list.forEach((f, i) => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols), col = i % cols;
    const x0 = (W - inRow * cellW) / 2;
    f.hx = x0 + (col + 0.5) * cellW;
    f.hy = top + (row + 0.5) * cellH - 0.15 * R;
    f.homeR = R;
    f.move = i % 4;
  });
}

function resize() {
  W = innerWidth;
  H = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  layout();
}
addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------ fruit

function spawn(kind, x, y) {
  const f = {
    id: disco.nextId++, kind, x, y, hx: x, hy: y, R: 0, homeR: 60, born: disco.time,
    jumpT: 0, spin: false, happyT: 0, blinkAt: disco.time + rand(1, 4), leaving: false, vx: 0, vy: 0, move: 0,
  };
  disco.fruits.push(f);
  const crowd = active();
  if (crowd.length > MAX_FRUITS) leave(crowd[0]); // the oldest dancer hops away
  layout();
  f.R = f.homeR * 0.2;
  return f;
}
disco.spawn = spawn;

function leave(f) {
  f.leaving = true;
  f.vx = (f.x < W / 2 ? -1 : 1) * rand(150, 400);
  f.vy = -rand(900, 1200);
}

function newScene(first = false) {
  if (!first) music.whoosh();
  for (const f of active()) leave(f);
  disco.theme = (disco.theme + 1) % THEMES.length;
  const kinds = [...FRUIT_NAMES].sort(() => Math.random() - 0.5).slice(0, 3 + Math.floor(Math.random() * 2));
  kinds.forEach((k, i) => {
    const f = spawn(k, W * (i + 1) / (kinds.length + 1), -100 - i * 60); // drop in from above
    f.born = disco.time + i * 0.15;
  });
  disco.sceneT = 0;
}

function poke(f, i) {
  f.jumpT = 0.8;
  f.spin = Math.random() < 0.5;
  f.happyT = 1.4;
  burst(f.x, f.y, FRUITS[f.kind].color, 22);
  music.boing(i);
}

// ------------------------------------------------------------------ particles

function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2), s = rand(150, 520);
    disco.particles.push({
      kind: i % 7 === 0 ? 'star' : 'confetti', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 250,
      rot: rand(0, 6), vr: rand(-10, 10), size: rand(6, 12), life: rand(1, 1.8), color: i % 3 ? pick(CONFETTI) : color,
    });
  }
  disco.particles.push({ kind: 'note', x, y, vx: rand(-40, 40), vy: -120, rot: 0, vr: 0, size: 30, life: 1.6, color: '#fff' });
}

function sparkle(x, y) {
  disco.particles.push({ kind: 'sparkle', x, y, vx: rand(-30, 30), vy: rand(-60, 0), rot: 0, vr: 0, size: rand(4, 9), life: 0.7, color: pick(CONFETTI) });
}

// ------------------------------------------------------------------ input

function tap(x, y) {
  music.start(); // every tap: (re)start the sound if the phone paused it
  disco.lastTap = disco.time;
  if (!disco.started) {
    disco.started = true;
    keepAwake();
    newScene(true);
    return;
  }
  const crowd = active();
  for (let i = crowd.length - 1; i >= 0; i--) {
    const f = crowd[i];
    if (Math.hypot(x - f.x, y - f.y) < f.R * 1.3) return poke(f, i);
  }
  if (disco.time - disco.lastSpawn >= SPAWN_GAP) {
    disco.lastSpawn = disco.time;
    const have = new Set(crowd.map((f) => f.kind));
    const fresh = FRUIT_NAMES.filter((k) => !have.has(k));
    spawn(pick(fresh.length ? fresh : FRUIT_NAMES), x, y);
    burst(x, y, '#fff', 12);
    music.pop();
  }
}
disco.tap = tap;

const down = new Map(); // pointerId -> last trail time
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  down.set(e.pointerId, 0);
  tap(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (!down.has(e.pointerId)) return;
  const now = disco.time;
  if (now - down.get(e.pointerId) < 0.04) return;
  if (Math.floor(now / 0.15) !== Math.floor(down.get(e.pointerId) / 0.15)) music.twinkle();
  down.set(e.pointerId, now);
  sparkle(e.clientX, e.clientY);
});
const up = (e) => { down.delete(e.pointerId); music.start(); }; // iOS only unlocks sound on finger-up
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
// No zooming, scrolling, text selection or "save image" menus for curious fingers.
for (const ev of ['touchstart', 'touchmove', 'gesturestart', 'gesturechange', 'dblclick', 'contextmenu']) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('touchend', (e) => { e.preventDefault(); music.start(); }, { passive: false });

// Keep the screen on while dancing; pause the music when the app is put away.
let wakeLock = null;
function keepAwake() {
  if (!navigator.wakeLock || wakeLock) return;
  navigator.wakeLock.request('screen').then((l) => { wakeLock = l; l.addEventListener('release', () => { wakeLock = null; }); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) music.suspend();
  else if (disco.started) keepAwake();
});

// ------------------------------------------------------------------ simulation

function step(dt) {
  disco.time += dt;
  const t = disco.time;
  if (disco.started) {
    disco.sceneT += dt;
    if (disco.sceneT > SCENE_SECONDS) newScene();
  }
  const k = 1 - Math.exp(-5 * dt);
  for (let i = disco.fruits.length - 1; i >= 0; i--) {
    const f = disco.fruits[i];
    if (f.leaving) {
      f.vy += 1800 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.y > H + f.R * 3 || f.x < -f.R * 3 || f.x > W + f.R * 3) disco.fruits.splice(i, 1);
      continue;
    }
    if (t < f.born) continue;
    f.x += (f.hx - f.x) * k;
    f.y += (f.hy - f.y) * (f.y < f.hy - f.homeR * 2 ? 1 - Math.exp(-7 * dt) : k);
    f.R += (f.homeR - f.R) * (1 - Math.exp(-8 * dt));
    f.jumpT = Math.max(0, f.jumpT - dt);
    f.happyT = Math.max(0, f.happyT - dt);
    if (t > f.blinkAt + 0.15) f.blinkAt = t + rand(2, 5);
  }
  for (let i = disco.particles.length - 1; i >= 0; i--) {
    const p = disco.particles[i];
    p.life -= dt;
    if (p.life <= 0) { disco.particles.splice(i, 1); continue; }
    if (p.kind === 'confetti' || p.kind === 'star') { p.vy += 700 * dt; p.vx *= 1 - dt; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
  }
  if (disco.particles.length > 400) disco.particles.splice(0, disco.particles.length - 400);
}
disco.step = step;

// ------------------------------------------------------------------ drawing

function drawBackground(b) {
  ctx.fillStyle = '#100620';
  ctx.fillRect(0, 0, W, H);
  const pulse = Math.pow(1 - (b % 1), 3);
  THEMES[disco.theme].forEach((hue, i) => {
    const x = W * (0.5 + 0.42 * Math.sin(disco.time * 0.4 + i * 2.1));
    const r = Math.max(W, H) * 0.55;
    const g = ctx.createRadialGradient(x, -H * 0.1, 0, x, -H * 0.1, r * 1.4);
    g.addColorStop(0, `hsla(${hue}, 90%, 60%, ${0.3 + 0.15 * pulse})`);
    g.addColorStop(1, `hsla(${hue}, 90%, 50%, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  });
  for (const s of stars) {
    const a = 0.25 + 0.6 * Math.max(0, Math.sin(disco.time * 2 + s.p));
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.fillRect(s.x * W, s.y * H, 2, 2);
  }
  const floor = ctx.createLinearGradient(0, H * 0.75, 0, H);
  floor.addColorStop(0, 'rgba(255,255,255,0)');
  floor.addColorStop(1, `hsla(${THEMES[disco.theme][0]}, 80%, 60%, 0.18)`);
  ctx.fillStyle = floor;
  ctx.fillRect(0, H * 0.75, W, H * 0.25);
}

/** Dance pose for a fruit at beat b: offsets, tilt, squash and limb angles. */
function pose(f, b, index, crowdSize) {
  const R = f.R, bounce = Math.abs(Math.sin(Math.PI * b)), sway = Math.sin(Math.PI * b);
  const land = 1 - bounce;
  const move = (f.move + Math.floor(b / 8)) % 4; // switch moves every two bars
  const p = { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1, armL: 0, armR: 0, legL: 0, legR: 0 };
  if (move === 0) { // bounce with hands up
    p.dy = -bounce * 0.3 * R;
    p.sx = 1 + 0.08 * land; p.sy = 1 - 0.08 * land;
    p.armL = p.armR = -0.7 - bounce * 0.8;
    p.legL = -bounce * 0.3; p.legR = bounce * 0.3;
  } else if (move === 1) { // side-to-side sway
    p.dx = sway * 0.25 * R; p.rot = sway * 0.2;
    p.armL = -0.3 + sway * 0.9; p.armR = -0.3 - sway * 0.9;
    p.legL = sway * 0.3; p.legR = sway * 0.3;
  } else if (move === 2) { // step-hop
    p.dx = Math.sin(Math.PI * b / 2) * 0.35 * R; p.dy = -bounce * 0.2 * R;
    p.rot = -Math.sin(Math.PI * b / 2) * 0.1;
    p.armL = p.armR = -bounce * 1.2;
    p.legL = sway * 0.5; p.legR = -sway * 0.5;
  } else { // wiggle
    const w = Math.sin(4 * Math.PI * b);
    p.rot = w * 0.12; p.dy = -bounce * 0.1 * R;
    p.sx = 1 + w * 0.04; p.sy = 1 - w * 0.04;
    p.armL = -1 + w * 0.6; p.armR = -1 - w * 0.6;
    p.legL = w * 0.2; p.legR = -w * 0.2;
  }
  if (f.jumpT > 0) { // tapped: big happy jump (and sometimes a spin)
    const t = 1 - f.jumpT / 0.8;
    p.dy -= Math.sin(Math.PI * t) * 1.3 * R;
    if (f.spin) p.rot += t * Math.PI * 2;
    p.armL = p.armR = -1.6;
  }
  // Nobody has tapped for a while: someone waves hello.
  if (disco.started && disco.time - disco.lastTap > 8 && index === Math.floor(disco.time / 3) % crowdSize && f.jumpT === 0) {
    p.armR = -1.9 + Math.sin(disco.time * 12) * 0.4;
  }
  // One fruit sings along each bar.
  p.sing = index === Math.floor(b / 4) % crowdSize ? Math.pow(1 - (b % 1), 2) * 0.9 : 0;
  return p;
}

function drawLimb(x0, y0, x1, y1, end) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + 0.06, x1, y1);
  ctx.lineWidth = 0.09;
  ctx.strokeStyle = INK;
  ctx.lineCap = 'round';
  ctx.stroke();
  end();
}

function drawFruit(f, b, index, crowdSize) {
  const def = FRUITS[f.kind];
  const p = pose(f, b, index, crowdSize);
  const age = disco.time - f.born;
  if (age < 0) return;
  const grow = age < 0.5 ? 1 + 0.2 * Math.sin(age / 0.5 * Math.PI) : 1;
  // Shadow on the floor.
  if (!f.leaving) {
    const shadowY = f.hy + 1.55 * f.R;
    const lift = Math.max(0, -p.dy) / f.R;
    ctx.fillStyle = `rgba(0,0,0,${0.35 / (1 + lift)})`;
    ctx.beginPath();
    ctx.ellipse(f.x + p.dx, shadowY, f.R * 0.8 / (1 + lift * 0.5), f.R * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.translate(f.x + p.dx, f.y + p.dy);
  ctx.rotate(p.rot);
  ctx.scale(f.R * p.sx * grow, f.R * p.sy * grow);
  // Legs and shoes.
  for (const side of [-1, 1]) {
    const kick = side < 0 ? p.legL : p.legR;
    const hx = side * def.legX, fx = hx + side * 0.05 + kick * 0.4, fy = 1.45 - Math.abs(kick) * 0.15;
    drawLimb(hx, def.legY, fx, fy, () => {
      ctx.beginPath();
      ctx.ellipse(fx + side * 0.08, fy + 0.02, 0.17, 0.09, 0, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    });
  }
  // Arms and gloves.
  for (const side of [-1, 1]) {
    const a = side < 0 ? p.armL : p.armR;
    const sx = side * def.arm, hx = sx + side * Math.cos(a) * 0.55, hy = def.armY + Math.sin(a) * 0.55 + 0.25;
    drawLimb(sx, def.armY, hx, hy, () => {
      ctx.beginPath();
      ctx.arc(hx, hy, 0.13, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 0.035;
      ctx.stroke();
    });
  }
  def.draw(ctx);
  ctx.translate(def.face[0], def.face[1]);
  const fs = def.faceScale || 1;
  ctx.scale(fs, fs);
  const blink = disco.time > f.blinkAt && disco.time < f.blinkAt + 0.15 ? 1 : 0;
  drawFace(ctx, { mood: f.happyT > 0 || f.leaving ? 'happy' : 'normal', blink, sing: p.sing, look: Math.sin(disco.time * 0.7 + f.id) });
  ctx.restore();
}

function drawStar(x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}

function drawParticles() {
  for (const p of disco.particles) {
    ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.fillStyle = p.color;
    if (p.kind === 'confetti') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    } else if (p.kind === 'star') {
      drawStar(p.x, p.y, p.size);
    } else if (p.kind === 'note') {
      ctx.font = `bold ${p.size}px sans-serif`;
      ctx.fillText('♪', p.x, p.y);
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

/** Before the first tap: one happy strawberry bouncing on a big glowing button. */
function drawStartScreen() {
  const t = disco.time, R = Math.min(W, H) * 0.2;
  const cx = W / 2, cy = H / 2;
  const glow = 0.6 + 0.4 * Math.sin(t * 4);
  ctx.beginPath();
  ctx.arc(cx, cy, R * 1.9, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 79, 109, ${0.15 + 0.15 * glow})`;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = `rgba(255, 217, 59, ${0.5 + 0.5 * glow})`;
  ctx.stroke();
  const f = { kind: 'strawberry', x: cx, y: cy - R * 0.15, R, hx: cx, hy: cy, born: -10, jumpT: 0, happyT: 1, leaving: false, move: 0, id: 0, blinkAt: 1e9 };
  drawFruit(f, t * 1.2, 0, 1);
}

function render() {
  const b = beatNow();
  drawBackground(b);
  if (!disco.started) drawStartScreen();
  const crowd = active();
  const order = [...disco.fruits].sort((a, c) => a.hy - c.hy);
  for (const f of order) drawFruit(f, b, Math.max(0, crowd.indexOf(f)), Math.max(1, crowd.length));
  drawParticles();
}
disco.render = render;

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  step(Math.min(0.05, (now - last) / 1000));
  last = now;
  render();
}
requestAnimationFrame(frame);

// Dev: ?demo skips the start tap (silent), for screenshots.
if (new URLSearchParams(location.search).has('demo')) {
  disco.started = true;
  newScene(true);
  for (let i = 0; i < 180; i++) step(1 / 60);
}
