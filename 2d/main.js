// Agentic Office · 2D renderer (cozy pixel-art canvas).
// All behavior comes from shared/sim.js; this file only draws.

import { createSim, LAYOUT, ROOM, NAV, activityLabel, wbVisible, WB_OPS } from '../shared/sim.js';
import { initUI, param } from '../shared/ui.js';
import { createVoice } from '../shared/voice.js';
import { initMissions } from '../shared/mission.js';
import { initCrew } from '../shared/crew.js';

const S = 26;            // pixels per meter
const PAD = 14;          // dark margin around the floor
const WALL_H = 46;       // top wall band height
const LO_W = ROOM.w * S + PAD * 2;          // 444
const LO_H = WALL_H + ROOM.d * S + PAD;     // 372

const wx = (x) => PAD + (x + ROOM.w / 2) * S;
const wy = (z) => WALL_H + (z + ROOM.d / 2) * S;

const canvas = document.getElementById('game');
canvas.width = LO_W; canvas.height = LO_H;
const ctx = canvas.getContext('2d');

const sim = createSim(+(param('seed', 20260611)));
const voice = createVoice();
const DEBUG = !!param('debug');
let speed = 1, paused = false;
let watchId = -1;

function setWatch(id) {
  watchId = id;
  if (id >= 0) {
    const mic = voice.supported && voice.enabled ? ' · 🔊' : '';
    ui.setFollow(`👀 watching ${sim.agents[id].name}${mic} · Esc to stop`);
  } else ui.setFollow(null);
}

const ui = initUI({
  mode: '2D',
  otherHref: '../3d/index.html' + location.search,
  onSpeed: (s) => { speed = s; },
  onPause: (p) => { paused = p; },
  onAgentClick: (id) => setWatch(id === watchId ? -1 : id),
  onSound: (on) => voice.setEnabled(on),
});
if (!voice.supported) ui.hideSound();
if (sim.problems.length) ui.showFatal(sim.problems.join(' · '));
addEventListener('keydown', (e) => { if (e.key === 'Escape') setWatch(-1); });
initMissions(sim, ui);
const crew = await initCrew(sim, ui);

// clickable furniture: whiteboard opens the kanban board, bookshelf the knowledge base
function hitFurniture(e) {
  const k = canvas.clientWidth / LO_W;
  const x = e.offsetX / k;
  const y = e.offsetY / k;
  const b = LAYOUT.whiteboard;
  const bw = b.w * S;
  const bx0 = wx(b.x) - bw / 2;
  if (x >= bx0 - 4 && x <= bx0 + bw + 4 && y >= 4 && y <= 46) return 'kanban';
  const s = LAYOUT.shelf;
  const sx0 = wx(s.x - s.w / 2);
  const sy0 = wy(s.z - s.d / 2);
  if (x >= sx0 - 4 && x <= sx0 + s.w * S + 4 && y >= sy0 - 4 && y <= sy0 + s.d * S + 4) return 'shelf';
  const f = LAYOUT.cabinet;
  const fx0 = wx(f.x - f.w / 2);
  const fy0 = wy(f.z - f.d / 2);
  if (x >= fx0 - 4 && x <= fx0 + f.w * S + 4 && y >= fy0 - 4 && y <= fy0 + f.d * S + 4) return 'files';
  return null;
}
canvas.addEventListener('click', (e) => {
  if (!crew) return;
  const hit = hitFurniture(e);
  if (hit === 'kanban') crew.openKanban();
  if (hit === 'shelf') crew.openShelf();
  if (hit === 'files') crew.openFiles();
});
canvas.addEventListener('mousemove', (e) => {
  if (!crew) return;
  canvas.style.cursor = hitFurniture(e) ? 'pointer' : 'default';
});

const ff = Math.min(+(param('ff', 0)), 900);
for (let r = 0; r < ff; r += 30) sim.advance(Math.min(30, ff - r));

// ---------------------------------------------------------------- helpers

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return `rgb(${r},${g},${b})`;
}

function rr(x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h), r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

const hash = (n) => { let x = (n * 2654435761) % 4294967296; x = (x ^ (x >> 13)) * 1274126177; return ((x ^ (x >> 16)) >>> 0) / 4294967296; };

const BOOK_COLORS = ['#e8927c', '#7cc4f5', '#8fd6a8', '#f2c97c', '#b39df0'];

// ---------------------------------------------------------------- floor (pre-rendered)

const floorCv = document.createElement('canvas');
floorCv.width = LO_W; floorCv.height = LO_H;
{
  const f = floorCv.getContext('2d');
  f.fillStyle = '#4d4660'; f.fillRect(0, 0, LO_W, LO_H);
  const x0 = PAD, y0 = WALL_H, w = ROOM.w * S, h = ROOM.d * S;
  f.fillStyle = '#cfa572'; f.fillRect(x0, y0, w, h);
  // planks
  for (let row = 0; row * 13 < h; row++) {
    const y = y0 + row * 13;
    f.fillStyle = row % 2 ? '#c89e6b' : '#cfa572';
    f.fillRect(x0, y, w, 13);
    f.fillStyle = '#b78c58';
    f.fillRect(x0, y, w, 1);
    const off = (row % 4) * 26;
    for (let x = x0 + off; x < x0 + w; x += 104) {
      f.fillRect(x, y, 1, 13);
    }
  }
  // knots
  f.fillStyle = '#a87f4e';
  for (let k = 0; k < 14; k++) {
    f.fillRect(x0 + Math.floor(hash(k + 3) * (w - 8)) + 4, y0 + Math.floor(hash(k + 77) * (h - 8)) + 4, 2, 1);
  }
  // soft shadow under the wall
  const g = f.createLinearGradient(0, y0, 0, y0 + 14);
  g.addColorStop(0, 'rgba(60,40,30,0.28)'); g.addColorStop(1, 'rgba(60,40,30,0)');
  f.fillStyle = g; f.fillRect(x0, y0, w, 14);
  // wall band
  f.fillStyle = '#efe3cd'; f.fillRect(x0 - 6, 6, w + 12, WALL_H - 6);
  f.fillStyle = '#dccdb2'; f.fillRect(x0 - 6, WALL_H - 4, w + 12, 4);
}

// ---------------------------------------------------------------- wall details

function drawWall(t) {
  // windows with drifting clouds
  for (let i = 0; i < LAYOUT.windows.length; i++) {
    const win = LAYOUT.windows[i];
    const cx = wx(win.x), w = win.w * S, x0 = cx - w / 2, y0 = 11, h = 26;
    const sky = ctx.createLinearGradient(0, y0, 0, y0 + h);
    sky.addColorStop(0, '#8ecdf7'); sky.addColorStop(1, '#d8f0ff');
    ctx.fillStyle = sky; ctx.fillRect(x0, y0, w, h);
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
    if (i === 2) { ctx.fillStyle = '#ffd76e'; ctx.beginPath(); ctx.arc(x0 + w - 12, y0 + 8, 5, 0, 7); ctx.fill(); }
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    const cl = ((t * 2.2) + i * 23) % (w + 26) - 13;
    rr(x0 + cl, y0 + 6 + i * 3, 14, 4, 2, 'rgba(255,255,255,0.92)');
    rr(x0 + cl + 4, y0 + 4 + i * 3, 8, 3, 2, 'rgba(255,255,255,0.92)');
    const cl2 = ((t * 1.4) + i * 41 + 30) % (w + 26) - 13;
    rr(x0 + cl2, y0 + 15, 11, 3, 1.5, 'rgba(255,255,255,0.8)');
    ctx.restore();
    // frame
    ctx.strokeStyle = '#fdfbf7'; ctx.lineWidth = 2;
    ctx.strokeRect(x0 - 1, y0 - 1, w + 2, h + 2);
    ctx.fillStyle = '#fdfbf7'; ctx.fillRect(cx - 1, y0, 2, h);
    ctx.fillStyle = '#d8c9b4'; ctx.fillRect(x0 - 3, y0 + h + 1, w + 6, 3);
  }

  // whiteboard
  {
    const b = LAYOUT.whiteboard;
    const cx = wx(b.x), w = b.w * S, x0 = cx - w / 2, y0 = 8, h = 33;
    rr(x0 - 2, y0 - 2, w + 4, h + 4, 2, '#b9c0cc');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(x0, y0, w, h);
    ctx.fillStyle = '#9aa2b0'; ctx.fillRect(x0 + 4, y0 + h + 2, w - 8, 2); // tray
    drawMiniDoodles(x0 + 3, y0 + 3, w - 6, h - 6);
  }

  // clock
  {
    const cx = wx(LAYOUT.clock.x), cy = 23;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, 7, 0, 7); ctx.fill();
    ctx.strokeStyle = '#7a7188'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, 7, 0, 7); ctx.stroke();
    const mins = sim.time;
    const ma = (mins % 60) / 60 * Math.PI * 2 - Math.PI / 2;
    const ha = (((9 + mins / 60) % 12) / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = '#4a4257'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ma) * 5, cy + Math.sin(ma) * 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ha) * 3.4, cy + Math.sin(ha) * 3.4); ctx.stroke();
  }

  // poster
  {
    const cx = wx(LAYOUT.poster.x);
    rr(cx - 9, 9, 18, 26, 1, '#fff5e8', '#cbb89a');
    ctx.font = '9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🚀', cx, 19);
    ctx.fillStyle = '#9a8c76';
    ctx.fillRect(cx - 5, 27, 10, 1); ctx.fillRect(cx - 4, 30, 8, 1);
  }
}

function drawMiniDoodles(bx, by, bw, bh) {
  const { count, frac } = wbVisible(sim.whiteboard.progress);
  for (let i = 0; i < Math.min(count + 1, WB_OPS.length); i++) {
    const op = WB_OPS[i];
    const a = i < count ? 1 : frac;
    if (a <= 0.02) continue;
    ctx.globalAlpha = a;
    ctx.strokeStyle = op.color; ctx.fillStyle = op.color; ctx.lineWidth = 1;
    const X = (v) => bx + v * bw, Y = (v) => by + v * bh;
    if (op.kind === 'text') {
      ctx.fillRect(X(op.x), Y(op.y) - 1, Math.min(16, op.text.length * 2.2), 2);
    } else if (op.kind === 'line' || op.kind === 'arrow') {
      ctx.beginPath();
      op.pts.forEach((p, k) => k ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])));
      ctx.stroke();
      if (op.kind === 'arrow') {
        const e = op.pts[op.pts.length - 1];
        ctx.fillRect(X(e[0]) - 1, Y(e[1]) - 1, 2, 2);
      }
    } else if (op.kind === 'box') {
      ctx.strokeRect(X(op.x), Y(op.y), op.w * bw, op.h * bh);
    } else if (op.kind === 'chart') {
      ctx.beginPath();
      ctx.moveTo(X(op.x), Y(op.y)); ctx.lineTo(X(op.x), Y(op.y + op.h)); ctx.lineTo(X(op.x + op.w), Y(op.y + op.h));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(X(op.x + 0.02), Y(op.y + op.h - 0.04));
      ctx.lineTo(X(op.x + op.w * 0.4), Y(op.y + op.h * 0.55));
      ctx.lineTo(X(op.x + op.w * 0.65), Y(op.y + op.h * 0.7));
      ctx.lineTo(X(op.x + op.w * 0.95), Y(op.y + 0.03));
      ctx.stroke();
    } else if (op.kind === 'smiley') {
      const r = op.r * bw;
      ctx.beginPath(); ctx.arc(X(op.x), Y(op.y), r, 0, 7); ctx.stroke();
      ctx.fillRect(X(op.x) - 2, Y(op.y) - 1, 1, 1); ctx.fillRect(X(op.x) + 1, Y(op.y) - 1, 1, 1);
    }
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- entities

function drawDesk(d, t) {
  const cx = wx(d.x), cy = wy(d.z);
  const w = d.w * S, h = d.d * S;
  const active = sim.deskActive(d.id);
  // top + front edge
  rr(cx - w / 2, cy - h / 2, w, h, 3, '#bd8f60', '#96703f');
  rr(cx - w / 2, cy + h / 2 - 2, w, 5, 2, '#9c7142');
  if (d.faceZ < 0) {
    // front row: owner sits below facing up, screen faces the viewer
    const my = cy - h / 2 - 7;
    rr(cx - 9, my - 5, 18, 13, 2, '#2c3340');
    ctx.fillStyle = '#454d5e'; ctx.fillRect(cx - 2, my + 8, 4, 2);
    if (active) {
      const onMission = sim.agents[d.id].state === 'mission';
      ctx.fillStyle = onMission ? '#0e1a16' : '#16202e'; ctx.fillRect(cx - 7, my - 3, 14, 9);
      const cols = onMission ? ['#7cd6a2', '#bfe8cf', '#7cd6a2', '#e8f5ec'] : ['#7cd6a2', '#f2c97c', '#8fb8f2', '#e89cc5'];
      for (let li = 0; li < 4; li++) {
        const idx = Math.floor(t * (onMission ? 4 : 2)) + li + d.id * 7;
        ctx.fillStyle = cols[idx % cols.length];
        ctx.fillRect(cx - 6, my - 2 + li * 2, 3 + (idx * 37 % 8), 1);
      }
      if (Math.floor(t * 2) % 2) { ctx.fillStyle = '#dfe8f2'; ctx.fillRect(cx + 4, my + 4, 2, 1); }
      ctx.fillStyle = onMission ? 'rgba(124,214,162,0.16)' : 'rgba(140,200,255,0.10)'; ctx.fillRect(cx - 9, my - 5, 18, 15);
    } else {
      ctx.fillStyle = '#222936'; ctx.fillRect(cx - 7, my - 3, 14, 9);
      ctx.fillStyle = '#39455a'; ctx.fillRect(cx - 2, my + 1, 2, 1);
    }
    rr(cx - 6, cy + 2, 12, 4, 1, '#ddd6c8', '#b3a98f'); // keyboard near the chair
  } else {
    // back row: owner sits above facing down (face visible), we see the screen's back
    const my = cy + h / 2 - 9;
    rr(cx - 9, my - 4, 18, 13, 3, '#39404e', '#262b33');
    rr(cx - 6, my - 1, 12, 7, 2, '#444c5c');
    ctx.fillStyle = active ? '#7cd6a2' : '#5a6376';
    ctx.fillRect(cx + 5, my + 6, 2, 2); // little power light
    if (active) { ctx.fillStyle = 'rgba(140,200,255,0.14)'; ctx.fillRect(cx - 11, my - 6, 22, 3); }
    rr(cx - 6, cy - h / 2 + 2, 12, 4, 1, '#ddd6c8', '#b3a98f'); // keyboard near the chair
  }
  // mug + papers
  const owner = sim.agents[d.id];
  rr(cx + w / 2 - 8, cy - 2, 4, 4, 1, owner.color, shade(owner.color, 0.7));
  rr(cx - w / 2 + 4, cy - 3, 7, 5, 1, '#fbfaf6', '#cfc8b4');
  ctx.fillStyle = '#b9b29c'; ctx.fillRect(cx - w / 2 + 5, cy - 1, 5, 1);
}

function drawChair(d) {
  const cx = wx(d.chair.x), cy = wy(d.chair.z);
  const c = sim.agents[d.id].color;
  rr(cx - 6, cy - 5, 12, 10, 4, shade(c, 0.92), shade(c, 0.62));
  rr(cx - 4, cy - 3, 8, 6, 3, shade(c, 1.06));
}

function drawMeeting() {
  const m = LAYOUT.meeting;
  const cx = wx(m.x), cy = wy(m.z), w = m.w * S, h = m.d * S;
  rr(cx - w / 2, cy - h / 2, w, h, 8, '#bd8f60', '#96703f');
  rr(cx - w / 2 + 3, cy - h / 2 + 3, w - 6, h - 6, 6, '#c79a6b');
  rr(cx - w / 2, cy + h / 2 - 2, w, 4, 2, '#9c7142');
  rr(cx - 8, cy - 3, 16, 6, 2, '#fbfaf6', '#cfc8b4'); // shared notes
}

function drawSeatCushion(seat, i) {
  const cols = ['#e8b4b8', '#b8d4e8', '#cde3c0', '#e8d3b0', '#d6c2e8', '#b8e0da'];
  rr(wx(seat.x) - 5, wy(seat.z) - 4, 10, 8, 3, cols[i % 6], 'rgba(74,66,87,0.25)');
}

function drawShelf() {
  const s = LAYOUT.shelf;
  const x0 = wx(s.x - s.w / 2), y0 = wy(s.z - s.d / 2), w = s.w * S, h = s.d * S;
  rr(x0, y0, w, h, 2, '#8a6544', '#6e4e31');
  for (let row = 0; row < 4; row++) {
    const ry = y0 + 3 + row * 16;
    ctx.fillStyle = '#5e4228'; ctx.fillRect(x0 + 2, ry + 12, w - 4, 2);
    for (let b = 0; b < 4; b++) {
      const hsh = hash(row * 13 + b * 7 + 99);
      ctx.fillStyle = BOOK_COLORS[Math.floor(hsh * 5)];
      const bh = 9 + Math.floor(hsh * 4);
      ctx.fillRect(x0 + 3 + b * 3.5, ry + 12 - bh, 3, bh);
    }
  }
}

function drawCabinet() {
  const c = LAYOUT.cabinet;
  const x0 = wx(c.x - c.w / 2), y0 = wy(c.z - c.d / 2), w = c.w * S, h = c.d * S;
  rr(x0, y0, w, h, 2, '#9aa2b0', '#7d8595');
  const dh = (h - 8) / 3;
  for (let i = 0; i < 3; i++) {
    const dy = y0 + 3 + i * (dh + 1);
    ctx.fillStyle = '#c3cad6'; ctx.fillRect(x0 + 2, dy, w - 4, dh);
    ctx.fillStyle = '#5c5470'; ctx.fillRect(x0 + w / 2 - 3, dy + dh / 2 - 1, 6, 2);
  }
}

function drawCoffee(t) {
  const c = LAYOUT.coffee;
  const x0 = wx(c.x - c.w / 2), y0 = wy(c.z - c.d / 2), w = c.w * S, h = c.d * S;
  rr(x0, y0, w, h, 2, '#b59a87', '#8e7361');
  rr(x0 + 1, y0 + 1, w - 2, h - 2, 2, '#c4a994');
  // machine
  const mx = x0 + w / 2, my = y0 + 11;
  rr(mx - 6, my - 7, 12, 14, 2, '#4a5160', '#343a46');
  rr(mx - 4, my - 4, 8, 4, 1, '#343a46');
  ctx.fillStyle = sim.machineActive ? (Math.floor(t * 5) % 2 ? '#ff6b6b' : '#aa3333') : '#7cd6a2';
  ctx.fillRect(mx + 2, my - 6, 2, 2);
  ctx.fillStyle = '#d8d3c8'; ctx.fillRect(mx - 2, my + 3, 4, 3);
  // cups
  rr(x0 + 3, y0 + h - 12, 3, 3, 1, '#fbfaf6');
  rr(x0 + 8, y0 + h - 12, 3, 3, 1, '#fbfaf6');
  if (sim.machineActive) {
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (let k = 0; k < 3; k++) {
      const sy = (t * 9 + k * 5) % 14;
      ctx.fillRect(mx - 1 + Math.sin(t * 3 + k) * 2, my - 9 - sy, 1.5, 1.5);
    }
  }
}

function drawPlant(p, i, t) {
  const cx = wx(p.x), cy = wy(p.z);
  rr(cx - 4, cy - 5, 8, 7, 2, '#b56a4e', '#8e4f39');
  const sway = Math.sin(t * 1.3 + i * 2) * 1;
  ctx.fillStyle = '#4e9e60'; ctx.beginPath(); ctx.arc(cx - 3, cy - 8, 4, 0, 7); ctx.fill();
  ctx.fillStyle = '#5fae6e'; ctx.beginPath(); ctx.arc(cx + 3, cy - 9, 4, 0, 7); ctx.fill();
  ctx.fillStyle = '#6fbd7d'; ctx.beginPath(); ctx.arc(cx + sway, cy - 12, 4.5, 0, 7); ctx.fill();
}

function drawArmchair() {
  const s = LAYOUT.lounge.seats[0];
  const cx = wx(s.x), cy = wy(s.z);
  rr(cx - 12, cy - 9, 24, 18, 6, '#e8927c', '#c06b56');
  rr(cx - 8, cy - 5, 16, 12, 5, '#f2a78f');
  rr(cx - 12, cy - 9, 24, 6, 4, '#d97f68');
}

function drawBeanbag() {
  const s = LAYOUT.lounge.seats[1];
  const cx = wx(s.x), cy = wy(s.z);
  ctx.fillStyle = '#b9a5e8';
  ctx.beginPath(); ctx.ellipse(cx, cy, 10, 7, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#9a85cc'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#c9b8f0';
  ctx.beginPath(); ctx.ellipse(cx - 1, cy - 2, 6, 3.5, 0, 0, 7); ctx.fill();
}

function drawRugs() {
  const r = LAYOUT.lounge.rug;
  const cx = wx(r.x), cy = wy(r.z);
  ctx.fillStyle = '#f2cdd8';
  ctx.beginPath(); ctx.ellipse(cx, cy, r.r * S, r.r * S * 0.74, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#e3b4c4'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(cx, cy, r.r * S - 5, r.r * S * 0.74 - 5, 0, 0, 7); ctx.stroke();
  const m = LAYOUT.meeting;
  rr(wx(m.x) - m.w * S / 2 - 14, wy(m.z) - m.d * S / 2 - 22, m.w * S + 28, m.d * S + 44, 10, 'rgba(184,212,232,0.45)');
}

// ---------------------------------------------------------------- agents

function facingOf(a) {
  if (Math.abs(a.dirX) > Math.abs(a.dirZ)) return a.dirX > 0 ? 'right' : 'left';
  return a.dirZ > 0 ? 'down' : 'up';
}

const blinkTimers = sim.agents.map((a, i) => 1 + i * 0.7);

function drawAgent(a, t) {
  const facing = facingOf(a);
  const walking = a.state === 'walk';
  const px = wx(a.x);
  let py = wy(a.z);
  let bob = walking ? Math.abs(Math.sin(a.walkPhase)) * 1.8 : Math.sin(t * 2 + a.id) * 0.5;
  if (a.state === 'celebrate') bob = Math.abs(Math.sin(a.stateT * 9)) * 5;
  if (a.sitting) { py -= 3; bob *= 0.4; }

  if (!a.sitting) {
    ctx.fillStyle = 'rgba(40,25,20,0.16)';
    ctx.beginPath(); ctx.ellipse(px, py, 7, 2.6, 0, 0, 7); ctx.fill();
  }

  const top = py - 20 - bob;
  const outline = shade(a.color, 0.66);

  // feet
  if (!a.sitting) {
    const fo = walking ? Math.sin(a.walkPhase) * 2 : 0;
    ctx.fillStyle = outline;
    ctx.fillRect(px - 5, py - 3 - bob + Math.max(0, fo), 4, 3);
    ctx.fillRect(px + 1, py - 3 - bob + Math.max(0, -fo), 4, 3);
  }

  // body
  rr(px - 8, top, 16, 20 - (a.sitting ? 3 : 2), 7, a.color, outline);

  // face
  const fy = top + 6;
  blinkTimers[a.id] -= 1 / 60;
  if (blinkTimers[a.id] < -0.12) blinkTimers[a.id] = 2.4 + hash(a.id * 31 + Math.floor(t)) * 2.5;
  const blink = blinkTimers[a.id] < 0;
  const eye = (ex) => {
    ctx.fillStyle = '#332e3d';
    if (blink) ctx.fillRect(ex, fy + 2, 2, 1);
    else { ctx.fillRect(ex, fy, 2, 3); ctx.fillStyle = '#ffffff'; ctx.fillRect(ex + 1, fy, 1, 1); }
  };
  const blushC = 'rgba(240,130,150,0.55)';
  if (facing === 'down') {
    eye(px - 5); eye(px + 3);
    ctx.fillStyle = blushC; ctx.fillRect(px - 7, fy + 4, 2, 1); ctx.fillRect(px + 5, fy + 4, 2, 1);
    ctx.fillStyle = 'rgba(51,46,61,0.5)'; ctx.fillRect(px - 1, fy + 5, 2, 1);
  } else if (facing === 'left') {
    eye(px - 7); eye(px - 2);
    ctx.fillStyle = blushC; ctx.fillRect(px - 8, fy + 4, 2, 1);
  } else if (facing === 'right') {
    eye(px); eye(px + 5);
    ctx.fillStyle = blushC; ctx.fillRect(px + 6, fy + 4, 2, 1);
  }
  // 'up' shows the back of the head: no face

  // accessory
  ctx.fillStyle = '#3a3f4a';
  if (a.accessory === 'bow') {
    ctx.fillStyle = '#e0608a';
    ctx.fillRect(px - 6, top - 2, 3, 3); ctx.fillRect(px - 1, top - 2, 3, 3);
    ctx.fillStyle = '#c64d75'; ctx.fillRect(px - 3, top - 1, 2, 2);
  } else if (a.accessory === 'glasses' && facing !== 'up') {
    ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = 1;
    if (facing === 'down') {
      ctx.strokeRect(px - 6.5, fy - 1, 5, 5); ctx.strokeRect(px + 1.5, fy - 1, 5, 5);
      ctx.fillRect(px - 1, fy + 1, 2, 1);
    } else {
      ctx.strokeRect(px - 7.5 + (facing === 'right' ? 9 : 0), fy - 1, 6, 5);
    }
  } else if (a.accessory === 'antenna') {
    ctx.fillStyle = '#8a7fd6'; ctx.fillRect(px, top - 4, 1, 4);
    ctx.fillStyle = Math.floor(t * 2) % 2 ? '#ffe066' : '#fff6c9';
    ctx.fillRect(px - 1, top - 6, 3, 3);
  } else if (a.accessory === 'headphones') {
    ctx.fillStyle = '#4a4257';
    ctx.fillRect(px - 8, fy - 1, 3, 5); ctx.fillRect(px + 5, fy - 1, 3, 5);
    ctx.fillRect(px - 7, top - 1, 14, 2);
  } else if (a.accessory === 'star') {
    ctx.fillStyle = '#ffd76e';
    ctx.fillRect(px + 3, top - 1, 3, 3);
    ctx.fillRect(px + 4, top - 2, 1, 5); ctx.fillRect(px + 2, top, 5, 1);
  } else if (a.accessory === 'tie' && facing === 'down') {
    ctx.fillStyle = '#3f7d6d';
    ctx.fillRect(px - 1, fy + 7, 2, 4); ctx.fillRect(px - 1.5, fy + 11, 3, 2);
  }

  // carried things
  if (a.carrying === 'book' && facing !== 'up') {
    rr(px - 4, py - 9 - bob, 8, 5, 1, BOOK_COLORS[a.bookColor], shade(BOOK_COLORS[a.bookColor], 0.7));
    ctx.fillStyle = '#fff'; ctx.fillRect(px - 1, py - 8 - bob, 1, 3);
  } else if (a.carrying === 'cup') {
    rr(px + 4, py - 12 - bob, 4, 4, 1, '#fbfaf6', '#cfc8b4');
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    const sy = (t * 8 + a.id) % 6;
    ctx.fillRect(px + 5, py - 14 - bob - sy, 1, 1.5);
  }

  // celebrate confetti
  if (a.state === 'celebrate') {
    for (let k = 0; k < 7; k++) {
      const h1 = hash(k * 17 + a.id * 5);
      ctx.fillStyle = BOOK_COLORS[k % 5];
      const ang = h1 * 7, rad = 9 + ((a.stateT * 26 + k * 6) % 17);
      ctx.fillRect(px + Math.cos(ang) * rad, py - 16 + Math.sin(ang) * rad * 0.6 - a.stateT * 4, 2, 2);
    }
  }

  // watch arrow
  if (watchId === a.id) {
    ctx.fillStyle = '#ffd76e';
    const ay = top - 11 + Math.abs(Math.sin(t * 6)) * -3;
    ctx.beginPath();
    ctx.moveTo(px - 4, ay); ctx.lineTo(px + 4, ay); ctx.lineTo(px, ay + 5);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#c79c2e'; ctx.lineWidth = 1; ctx.stroke();
  }
}

function drawBubble(a) {
  if (!a.bubble) return;
  const b = a.bubble;
  const px = wx(a.x), py = wy(a.z);
  ctx.font = '8px Menlo, Monaco, monospace';
  const tw = Math.ceil(ctx.measureText(b.text).width);
  const bw = tw + 10, bh = 13;
  let bx = px - bw / 2;
  if (a.partner >= 0) bx += a.x < sim.agents[a.partner].x ? -7 : 7;
  bx = Math.max(3, Math.min(LO_W - bw - 3, bx));
  const by = py - 38;
  const pop = Math.min(1, b.age * 5);
  const alpha = b.age > b.dur - 0.3 ? Math.max(0, (b.dur - b.age) / 0.3) : 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(bx + bw / 2, by + bh / 2);
  ctx.scale(pop, pop);
  ctx.translate(-(bx + bw / 2), -(by + bh / 2));
  if (b.kind === 'think') {
    rr(bx, by, bw, bh, 6, '#ffffff', 'rgba(90,84,104,0.65)');
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(px, by + bh + 4, 2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(px + 2, by + bh + 8, 1.2, 0, 7); ctx.fill();
  } else {
    rr(bx, by, bw, bh, 4, '#ffffff', 'rgba(90,84,104,0.65)');
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(px - 3, by + bh - 1); ctx.lineTo(px + 3, by + bh - 1); ctx.lineTo(px, by + bh + 4);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(90,84,104,0.65)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px - 3, by + bh - 1); ctx.lineTo(px, by + bh + 4); ctx.lineTo(px + 3, by + bh - 1);
    ctx.stroke();
  }
  ctx.fillStyle = '#3a3447';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(b.text, bx + bw / 2, by + bh / 2 + 0.5);
  ctx.restore();
}

// ---------------------------------------------------------------- debug overlay

function drawDebug() {
  ctx.fillStyle = 'rgba(255,60,60,0.16)';
  for (let j = 0; j < NAV.GD; j++) for (let i = 0; i < NAV.GW; i++) {
    if (!NAV.grid[j * NAV.GW + i]) {
      ctx.fillRect(PAD + i * NAV.CELL * S, WALL_H + j * NAV.CELL * S, NAV.CELL * S, NAV.CELL * S);
    }
  }
  ctx.strokeStyle = 'rgba(40,200,220,0.8)'; ctx.lineWidth = 1;
  for (const a of sim.agents) {
    if (!a.path) continue;
    ctx.beginPath();
    ctx.moveTo(wx(a.x), wy(a.z));
    for (let k = a.pathI; k < a.path.length; k++) ctx.lineTo(wx(a.path[k].x), wy(a.path[k].z));
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- frame loop

function draw() {
  const t = sim.time;
  ctx.clearRect(0, 0, LO_W, LO_H);
  ctx.drawImage(floorCv, 0, 0);
  drawRugs();
  drawWall(t);

  const ents = [];
  for (const d of LAYOUT.desks) {
    ents.push({ key: d.z + 0.4, draw: () => drawDesk(d, t) });
    ents.push({ key: d.chair.z - 0.05, draw: () => drawChair(d) });
  }
  ents.push({ key: LAYOUT.meeting.z + 0.62, draw: drawMeeting });
  LAYOUT.meeting.seats.forEach((s2, i) => ents.push({ key: s2.z - 0.05, draw: () => drawSeatCushion(s2, i) }));
  ents.push({ key: LAYOUT.shelf.z - LAYOUT.shelf.d / 2, draw: drawShelf });
  ents.push({ key: LAYOUT.cabinet.z - LAYOUT.cabinet.d / 2, draw: drawCabinet });
  ents.push({ key: LAYOUT.coffee.z - LAYOUT.coffee.d / 2, draw: () => drawCoffee(t) });
  LAYOUT.plants.forEach((p, i) => ents.push({ key: p.z, draw: () => drawPlant(p, i, t) }));
  ents.push({ key: LAYOUT.lounge.seats[0].z - 0.1, draw: drawArmchair });
  ents.push({ key: LAYOUT.lounge.seats[1].z - 0.1, draw: drawBeanbag });
  for (const a of sim.agents) ents.push({ key: a.z, draw: () => drawAgent(a, t) });
  ents.sort((p, q) => p.key - q.key);
  for (const e of ents) e.draw();

  for (const a of sim.agents) drawBubble(a);
  if (DEBUG) drawDebug();
}

function fitCanvas() {
  const k = Math.max(1, Math.floor(Math.min((innerWidth - 60) / LO_W, (innerHeight - 110) / LO_H)));
  canvas.style.width = `${LO_W * k}px`;
  canvas.style.height = `${LO_H * k}px`;
}
addEventListener('resize', fitCanvas);
fitCanvas();

let last = performance.now();
let rosterT = 0;
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (!paused) sim.advance(dt * speed);
  voice.tick(sim, watchId);

  for (const e of sim.takeEvents()) ui.log(e.text);
  rosterT -= dt;
  if (rosterT <= 0) {
    rosterT = 0.25;
    ui.roster(sim.agents.map((a) => {
      const [emoji, label] = activityLabel(a);
      return { id: a.id, name: a.name, color: a.color, emoji, label, active: a.id === watchId };
    }));
    ui.setClock(sim.clockText());
  }
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
