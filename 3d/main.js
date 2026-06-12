// Agentic Office · 3D renderer (three.js, dollhouse style).
// All behavior comes from shared/sim.js; this file only builds meshes and animates them.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createSim, LAYOUT, activityLabel, wbVisible, WB_OPS } from '../shared/sim.js';
import { initUI, param } from '../shared/ui.js';
import { createVoice } from '../shared/voice.js';
import { initMissions, missionScreens } from '../shared/mission.js';
import { initCrew } from '../shared/crew.js';

const sim = createSim(+(param('seed', 20260611)));
const voice = createVoice();
let speed = 1, paused = false, followId = -1;

const ui = initUI({
  mode: '3D',
  otherHref: '../2d/index.html' + location.search,
  onSpeed: (s) => { speed = s; },
  onPause: (p) => { paused = p; },
  onAgentClick: (id) => setFollow(id),
  onSound: (on) => voice.setEnabled(on),
});
if (!voice.supported) ui.hideSound();
if (sim.problems.length) ui.showFatal(sim.problems.join(' · '));
initMissions(sim, ui);
const crew = await initCrew(sim, ui);

// ---------------------------------------------------------------- renderer / scene

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 200);
const CAM_END = new THREE.Vector3(9.4, 7.0, 12.3);
{
  // optional ?dist=N: how far the intro camera settles from the room center
  const dist = +(param('dist', 0));
  if (dist > 0) {
    const pivot = new THREE.Vector3(0, 0.6, 0.6);
    const dir = CAM_END.clone().sub(pivot).normalize();
    CAM_END.copy(pivot).addScaledVector(dir, dist);
  }
}
camera.position.set(17.5, 14, 19);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.6, 0.6);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 5;
controls.maxDistance = 27;
controls.maxPolarAngle = 1.42;
controls.minPolarAngle = 0.15;
controls.minAzimuthAngle = -1.15;
controls.maxAzimuthAngle = 1.15;
controls.enabled = false; // until the intro fly-in finishes

scene.add(new THREE.HemisphereLight(0xfff3e2, 0xd8c3ae, 0.85));
const sun = new THREE.DirectionalLight(0xffe9cd, 1.9);
sun.position.set(-5, 10, -7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -12; sun.shadow.camera.right = 12;
sun.shadow.camera.top = 12; sun.shadow.camera.bottom = -12;
sun.shadow.camera.near = 2; sun.shadow.camera.far = 30;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xeef4ff, 0.5);
fill.position.set(6, 7, 9);
scene.add(fill);

// ---------------------------------------------------------------- helpers

const mat = (color, rough = 0.92) => new THREE.MeshStandardMaterial({ color, roughness: rough });
const shade = (hex, f) => {
  const c = new THREE.Color(hex);
  return c.multiplyScalar(f);
};
function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
function canvasTexture(w, h, drawFn) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  drawFn(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, cv };
}
const BOOK_COLORS = ['#e8927c', '#7cc4f5', '#8fd6a8', '#f2c97c', '#b39df0'];
const clickables = [];

// ---------------------------------------------------------------- room

{
  const { tex: woodTex } = canvasTexture(512, 512, (g) => {
    g.fillStyle = '#cfa572'; g.fillRect(0, 0, 512, 512);
    for (let r = 0; r < 8; r++) {
      g.fillStyle = r % 2 ? '#c89e6b' : '#cfa572';
      g.fillRect(0, r * 64, 512, 64);
      g.fillStyle = '#b48a57'; g.fillRect(0, r * 64, 512, 3);
      const off = (r % 4) * 64;
      for (let x = off; x < 512; x += 256) g.fillRect(x, r * 64, 3, 64);
      g.fillStyle = 'rgba(140,100,60,0.12)';
      for (let k = 0; k < 4; k++) g.fillRect((r * 137 + k * 113) % 480, r * 64 + 20 + k * 9, 40, 2);
    }
  });
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  woodTex.repeat.set(2, 2);
  const floor = new THREE.Mesh(
    new RoundedBoxGeometry(17.5, 0.55, 13.5, 4, 0.14),
    new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.9 })
  );
  floor.position.y = -0.276;
  floor.receiveShadow = true;
  scene.add(floor);

  const wallMat = mat('#f3e7d3');
  const mkWall = (w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  // dollhouse style: back + left walls only, so the lounge corner stays visible
  mkWall(16.5, 3.0, 0.25, 0, 1.5, -6.13);
  mkWall(0.25, 3.0, 12.5, -8.13, 1.5, 0);
  const baseMat = mat('#fffaf0');
  const mkBase = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.16, d), baseMat);
    m.position.set(x, 0.08, z);
    scene.add(m);
  };
  mkBase(16, 0.07, 0, -5.97);
  mkBase(0.07, 12, -7.97, 0);
}

// windows with animated sky
const skyCanvases = [];
LAYOUT.windows.forEach((win, i) => {
  const { tex, cv } = canvasTexture(256, 160, () => {});
  skyCanvases.push({ tex, cv, idx: i });
  const g = new THREE.Group();
  g.position.set(win.x, 1.7, -5.97);
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(win.w - 0.2, 1.45),
    new THREE.MeshBasicMaterial({ map: tex })
  );
  g.add(sky);
  const frameMat = mat('#fdfbf7', 0.7);
  const fw = win.w;
  [[fw, 0.1, 0, 0.76], [fw, 0.1, 0, -0.76], [0.1, 1.62, fw / 2 - 0.04, 0], [0.1, 1.62, -fw / 2 + 0.04, 0], [0.07, 1.5, 0, 0]].forEach(([w, h, ox, oy]) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.09), frameMat);
    m.position.set(ox, oy, 0.02);
    g.add(m);
  });
  const sill = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.07, 0.22), frameMat);
  sill.position.set(0, -0.83, 0.07);
  g.add(sill);
  scene.add(g);
});

function redrawSky(time) {
  for (const s of skyCanvases) {
    const g = s.cv.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 160);
    grad.addColorStop(0, '#8ecdf7'); grad.addColorStop(1, '#e2f4ff');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 160);
    if (s.idx === 2) {
      g.fillStyle = '#ffd76e';
      g.beginPath(); g.arc(196, 42, 26, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,215,110,0.35)';
      g.beginPath(); g.arc(196, 42, 38, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.92)';
    const drift = (off, y, w, h) => {
      const x = ((time * 9 + off) % (256 + 120)) - 60;
      g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill();
      g.beginPath(); g.roundRect(x + w * 0.22, y - h * 0.55, w * 0.55, h, h / 2); g.fill();
    };
    drift(s.idx * 90, 52, 64, 22);
    drift(s.idx * 90 + 160, 96, 46, 16);
    s.tex.needsUpdate = true;
  }
}

// whiteboard
let wbCtx, wbTex;
{
  const g = new THREE.Group();
  g.position.set(LAYOUT.whiteboard.x, 1.62, -5.95);
  const frame = new THREE.Mesh(new RoundedBoxGeometry(2.76, 1.46, 0.05, 2, 0.02), mat('#c8cdd6', 0.6));
  g.add(frame);
  const board = new THREE.Mesh(new RoundedBoxGeometry(2.6, 1.3, 0.06, 2, 0.015), mat('#ffffff', 0.55));
  board.position.z = 0.015;
  g.add(board);
  const { tex, cv } = canvasTexture(640, 300, (c) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 640, 300); });
  wbTex = tex; wbCtx = cv.getContext('2d');
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.44, 1.14), new THREE.MeshBasicMaterial({ map: tex }));
  face.position.z = 0.052;
  g.add(face);
  const tray = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.05, 0.12), mat('#c8cdd6', 0.6));
  tray.position.set(0, -0.78, 0.1);
  g.add(tray);
  ['#2563aa', '#c2403f'].forEach((c, i) => {
    const mk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.16), mat(c, 0.5));
    mk.rotation.z = Math.PI / 2;
    mk.position.set(-0.2 + i * 0.35, -0.745, 0.1);
    g.add(mk);
  });
  g.userData.kanban = true; // click opens the live kanban board
  clickables.push(g);
  scene.add(g);
}

let wbDrawnKey = -1;
function redrawWhiteboard() {
  const { count, frac } = wbVisible(sim.whiteboard.progress);
  const key = count * 100 + Math.floor(frac * 20);
  if (key === wbDrawnKey) return;
  wbDrawnKey = key;
  const c = wbCtx, W = 640, H = 300;
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (let i = 0; i <= Math.min(count, WB_OPS.length - 1); i++) {
    const op = WB_OPS[i];
    const partial = i === count;
    const a = partial ? frac : 1;
    if (partial && a < 0.05) continue;
    c.globalAlpha = partial && (op.kind === 'text' || op.kind === 'box' || op.kind === 'smiley') ? a : 1;
    c.strokeStyle = op.color; c.fillStyle = op.color; c.lineWidth = 5;
    const X = (v) => v * W, Y = (v) => v * H;
    if (op.kind === 'text') {
      c.font = `600 ${Math.round(op.size * H)}px "Chalkboard SE", "Comic Sans MS", cursive`;
      c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(op.text, X(op.x), Y(op.y));
    } else if (op.kind === 'line' || op.kind === 'arrow') {
      const pts = op.pts;
      const total = pts.length - 1;
      const upto = partial ? Math.max(1, Math.ceil(total * a)) : total;
      c.beginPath();
      c.moveTo(X(pts[0][0]), Y(pts[0][1]));
      for (let k = 1; k <= upto; k++) {
        let [px, py] = pts[k];
        if (partial && k === upto) {
          const tfrac = total * a - (k - 1);
          px = pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * Math.min(1, tfrac);
          py = pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * Math.min(1, tfrac);
        }
        c.lineTo(X(px), Y(py));
      }
      c.stroke();
      if (op.kind === 'arrow' && (!partial || a > 0.9)) {
        const e = pts[pts.length - 1], p = pts[pts.length - 2];
        const ang = Math.atan2(Y(e[1]) - Y(p[1]), X(e[0]) - X(p[0]));
        c.beginPath();
        c.moveTo(X(e[0]), Y(e[1]));
        c.lineTo(X(e[0]) - 14 * Math.cos(ang - 0.5), Y(e[1]) - 14 * Math.sin(ang - 0.5));
        c.moveTo(X(e[0]), Y(e[1]));
        c.lineTo(X(e[0]) - 14 * Math.cos(ang + 0.5), Y(e[1]) - 14 * Math.sin(ang + 0.5));
        c.stroke();
      }
    } else if (op.kind === 'box') {
      c.strokeRect(X(op.x), Y(op.y), op.w * W, op.h * H);
      if (op.label) {
        c.font = `${Math.round(op.h * H * 0.55)}px sans-serif`;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(op.label, X(op.x + op.w / 2), Y(op.y + op.h / 2));
      }
    } else if (op.kind === 'chart') {
      c.beginPath();
      c.moveTo(X(op.x), Y(op.y)); c.lineTo(X(op.x), Y(op.y + op.h)); c.lineTo(X(op.x + op.w), Y(op.y + op.h));
      c.stroke();
      c.beginPath();
      c.moveTo(X(op.x + 0.01), Y(op.y + op.h - 0.02));
      c.lineTo(X(op.x + op.w * 0.35), Y(op.y + op.h * 0.5));
      c.lineTo(X(op.x + op.w * 0.6), Y(op.y + op.h * 0.62));
      c.lineTo(X(op.x + op.w * 0.95), Y(op.y + 0.02));
      c.stroke();
    } else if (op.kind === 'smiley') {
      const r = op.r * W;
      c.beginPath(); c.arc(X(op.x), Y(op.y), r, 0, 7); c.stroke();
      c.fillRect(X(op.x) - r * 0.4, Y(op.y) - r * 0.25, 5, 5);
      c.fillRect(X(op.x) + r * 0.4 - 5, Y(op.y) - r * 0.25, 5, 5);
      c.beginPath(); c.arc(X(op.x), Y(op.y) + r * 0.1, r * 0.5, 0.3, Math.PI - 0.3); c.stroke();
    }
    c.globalAlpha = 1;
  }
  wbTex.needsUpdate = true;
}

// clock
let minuteHand, hourHand;
{
  const g = new THREE.Group();
  g.position.set(LAYOUT.clock.x, 2.25, -5.97);
  const face = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 32), mat('#ffffff', 0.5));
  face.rotation.x = Math.PI / 2;
  g.add(face);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.028, 10, 32), mat('#5a5468', 0.6));
  g.add(rim);
  const mkHand = (len, w) => {
    const geo = new THREE.BoxGeometry(w, len, 0.02);
    geo.translate(0, len / 2, 0);
    const m = new THREE.Mesh(geo, mat('#4a4257', 0.5));
    m.position.z = 0.035;
    g.add(m);
    return m;
  };
  minuteHand = mkHand(0.23, 0.022);
  hourHand = mkHand(0.16, 0.03);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.03), mat('#e0608a', 0.5));
  dot.position.z = 0.04;
  g.add(dot);
  scene.add(g);
}

// poster + art
{
  const { tex } = canvasTexture(256, 384, (g) => {
    g.fillStyle = '#fff7ea'; g.fillRect(0, 0, 256, 384);
    g.strokeStyle = '#e3d2b8'; g.lineWidth = 14; g.strokeRect(10, 10, 236, 364);
    g.font = '120px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('🚀', 128, 150);
    g.fillStyle = '#8a7a64'; g.font = '800 46px Avenir Next, sans-serif';
    g.fillText('SHIP IT', 128, 282);
    g.fillStyle = '#cbb89a'; g.fillRect(58, 318, 140, 6);
  });
  const poster = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 1.05), new THREE.MeshBasicMaterial({ map: tex }));
  poster.position.set(LAYOUT.poster.x, 1.8, -5.99);
  scene.add(poster);

  const { tex: artTex } = canvasTexture(256, 192, (g) => {
    g.fillStyle = '#ddf0fa'; g.fillRect(0, 0, 256, 192);
    g.fillStyle = '#ffd76e'; g.beginPath(); g.arc(200, 48, 22, 0, 7); g.fill();
    g.fillStyle = '#9db8c4'; g.beginPath(); g.moveTo(0, 192); g.lineTo(90, 60); g.lineTo(180, 192); g.fill();
    g.fillStyle = '#b9cfd8'; g.beginPath(); g.moveTo(110, 192); g.lineTo(200, 90); g.lineTo(256, 192); g.fill();
    g.fillStyle = '#cfe6d2'; g.fillRect(0, 168, 256, 24);
  });
  const artG = new THREE.Group();
  artG.position.set(-7.98, 1.8, LAYOUT.art.z);
  artG.rotation.y = Math.PI / 2;
  const artFrame = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.9, 0.04), mat('#ffffff', 0.6));
  artG.add(artFrame);
  const art = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.78), new THREE.MeshBasicMaterial({ map: artTex }));
  art.position.z = 0.025;
  artG.add(art);
  scene.add(artG);
}

// ---------------------------------------------------------------- furniture

function addShadows(group) {
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
}

const monitorScreens = []; // {ctx, tex, deskId, lines, scroll, lastUpdate}

function buildDesk(d) {
  const owner = sim.agents[d.id];
  const g = new THREE.Group();
  g.position.set(d.x, 0, d.z);

  const top = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.09, 0.8, 3, 0.03), mat('#c89a64'));
  top.position.y = 0.72;
  g.add(top);
  const legMat = mat('#8a6a48');
  [[-0.77, -0.32], [0.77, -0.32], [-0.77, 0.32], [0.77, 0.32]].forEach(([lx, lz]) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.7), legMat);
    leg.position.set(lx, 0.35, lz);
    g.add(leg);
  });

  // monitor sits opposite the chair and faces it
  const mon = new THREE.Group();
  mon.position.set(0, 0.765, 0.16 * d.faceZ);
  if (d.faceZ > 0) mon.rotation.y = Math.PI;
  const foot = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.025, 0.16, 2, 0.01), mat('#39404e', 0.6));
  mon.add(foot);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.14), mat('#39404e', 0.6));
  neck.position.y = 0.08;
  mon.add(neck);
  const housing = new THREE.Mesh(new RoundedBoxGeometry(0.64, 0.42, 0.05, 2, 0.012), mat('#2c3340', 0.6));
  housing.position.y = 0.34;
  mon.add(housing);
  const { tex, cv } = canvasTexture(256, 160, (c) => { c.fillStyle = '#10151e'; c.fillRect(0, 0, 256, 160); });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.57, 0.35), new THREE.MeshBasicMaterial({ map: tex }));
  screen.position.set(0, 0.34, 0.028);
  mon.add(screen);
  monitorScreens.push({ ctx: cv.getContext('2d'), tex, deskId: d.id, lines: [], scroll: 0, acc: 99 });
  g.add(mon);

  const kb = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.025, 0.15, 2, 0.01), mat('#e6e0d2', 0.7));
  kb.position.set(0, 0.745, -0.2 * d.faceZ);
  g.add(kb);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.09), mat(owner.color, 0.6));
  mug.position.set(0.62, 0.775, -0.14 * d.faceZ);
  g.add(mug);
  const paper = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.012, 0.3), mat('#fbfaf6', 0.8));
  paper.position.set(-0.55, 0.733, -0.1 * d.faceZ);
  paper.rotation.y = 0.25;
  g.add(paper);

  // chair
  const ch = new THREE.Group();
  ch.position.set(d.chair.x - d.x, 0, d.chair.z - d.z);
  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.08, 0.44, 2, 0.03),
    new THREE.MeshStandardMaterial({ color: shade(owner.color, 0.96), roughness: 0.9 }));
  seat.position.y = 0.31;
  ch.add(seat);
  const back = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.42, 0.07, 2, 0.03),
    new THREE.MeshStandardMaterial({ color: shade(owner.color, 0.88), roughness: 0.9 }));
  back.position.set(0, 0.56, -0.21 * d.faceZ);
  ch.add(back);
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.28), mat('#9aa0ac', 0.5));
  col.position.y = 0.14;
  ch.add(col);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.03), mat('#9aa0ac', 0.5));
  base.position.y = 0.02;
  ch.add(base);
  g.add(ch);

  addShadows(g);
  scene.add(g);
}
LAYOUT.desks.forEach(buildDesk);

// meeting table + stools
{
  const m = LAYOUT.meeting;
  const g = new THREE.Group();
  g.position.set(m.x, 0, m.z);
  const top = new THREE.Mesh(new RoundedBoxGeometry(m.w, 0.09, m.d, 3, 0.045), mat('#c89a64'));
  top.position.y = 0.72;
  g.add(top);
  [-0.8, 0.8].forEach((ox) => {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.68), mat('#8a6a48'));
    col.position.set(ox, 0.34, 0);
    g.add(col);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.04), mat('#8a6a48'));
    base.position.set(ox, 0.025, 0);
    g.add(base);
  });
  const notes = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.012, 0.34), mat('#fbfaf6', 0.8));
  notes.position.set(0, 0.775, 0);
  notes.rotation.y = 0.15;
  g.add(notes);
  addShadows(g);
  scene.add(g);

  const cushions = ['#e8b4b8', '#b8d4e8', '#cde3c0', '#e8d3b0', '#d6c2e8', '#b8e0da'];
  m.seats.forEach((s, i) => {
    const st = new THREE.Group();
    st.position.set(s.x, 0, s.z);
    const cushion = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 18), mat(cushions[i % 6]));
    cushion.position.y = 0.31;
    st.add(cushion);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.27), mat('#9aa0ac', 0.5));
    col.position.y = 0.135;
    st.add(col);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.025), mat('#9aa0ac', 0.5));
    base.position.y = 0.015;
    st.add(base);
    addShadows(st);
    scene.add(st);
  });
}

// bookshelf
{
  const s = LAYOUT.shelf;
  const g = new THREE.Group();
  g.position.set(s.x, 0, s.z);
  // sideboard height, so it does not block the view from the open right side
  const H = 1.46;
  const frameMat = mat('#9a7350');
  const backPanel = new THREE.Mesh(new THREE.BoxGeometry(0.08, H, s.d), frameMat);
  backPanel.position.set(0.29, H / 2, 0);
  g.add(backPanel);
  [-1, 1].forEach((side) => {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(s.w, H, 0.08), frameMat);
    panel.position.set(0, H / 2, side * (s.d / 2 - 0.04));
    g.add(panel);
  });
  const topPanel = new THREE.Mesh(new THREE.BoxGeometry(s.w + 0.06, 0.07, s.d + 0.06), frameMat);
  topPanel.position.set(0, H - 0.035, 0);
  g.add(topPanel);
  let h = 31;
  [0.1, 0.55, 1.0].forEach((sy) => {
    const board = new THREE.Mesh(new THREE.BoxGeometry(s.w - 0.1, 0.05, s.d - 0.16), frameMat);
    board.position.set(0, sy, 0);
    g.add(board);
    let bz = -s.d / 2 + 0.22;
    while (bz < s.d / 2 - 0.25) {
      h = (h * 1103515245 + 12345) % 2147483648;
      const bw = 0.07 + (h % 100) / 100 * 0.05;
      const bh = 0.27 + ((h >> 3) % 100) / 100 * 0.1;
      const book = new THREE.Mesh(new THREE.BoxGeometry(0.4, bh, bw),
        mat(BOOK_COLORS[(h >> 6) % 5]));
      book.position.set(-0.04, sy + bh / 2 + 0.03, bz);
      g.add(book);
      bz += bw + 0.015;
      if ((h >> 9) % 7 === 0) bz += 0.09; // little gaps
    }
  });
  // decorations on top: trophy + plant
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.045, 0.15, 12),
    new THREE.MeshStandardMaterial({ color: '#f2c14e', roughness: 0.35, metalness: 0.6 }));
  cup.position.set(0, H + 0.075, -0.6);
  g.add(cup);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.14), mat('#b56a4e'));
  pot.position.set(0, H + 0.07, 0.55);
  g.add(pot);
  const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.13), mat('#5fae6e'));
  leaf.position.set(0, H + 0.24, 0.55);
  g.add(leaf);
  addShadows(g);
  g.userData.shelf = true; // click opens the knowledge base
  clickables.push(g);
  scene.add(g);
}

// filing cabinet (business files)
{
  const c = LAYOUT.cabinet;
  const g = new THREE.Group();
  g.position.set(c.x, 0, c.z);
  const H = 1.08;
  const body = new THREE.Mesh(new RoundedBoxGeometry(c.w, H, c.d, 2, 0.02), mat('#9aa2b0', 0.55));
  body.position.y = H / 2;
  g.add(body);
  for (let i = 0; i < 3; i++) {
    const fy = H / 6 + i * (H / 3);
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.05, H / 3 - 0.07, c.d - 0.14), mat('#c3cad6', 0.5));
    front.position.set(-c.w / 2 + 0.01, fy, 0);
    g.add(front);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.18), mat('#5c5470', 0.4));
    handle.position.set(-c.w / 2 - 0.015, fy, 0);
    g.add(handle);
  }
  addShadows(g);
  g.userData.files = true; // click opens the business files
  clickables.push(g);
  scene.add(g);
}

// coffee corner
let machineLight, machineSpout = new THREE.Vector3();
{
  const c = LAYOUT.coffee;
  const g = new THREE.Group();
  g.position.set(c.x, 0, c.z);
  const body = new THREE.Mesh(new RoundedBoxGeometry(c.w, 0.92, c.d, 2, 0.03), mat('#ab9181'));
  body.position.y = 0.46;
  g.add(body);
  const slab = new THREE.Mesh(new RoundedBoxGeometry(c.w + 0.06, 0.06, c.d + 0.06, 2, 0.02), mat('#c9b8a8'));
  slab.position.y = 0.95;
  g.add(slab);
  const mach = new THREE.Group();
  mach.position.set(0, 0.98, -0.5);
  const mbody = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.5, 0.42, 2, 0.02), mat('#3a3f4a', 0.6));
  mbody.position.y = 0.25;
  mach.add(mbody);
  const head = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.12, 0.46, 2, 0.02), mat('#2c313b', 0.6));
  head.position.y = 0.5;
  mach.add(head);
  machineLight = new THREE.Mesh(new THREE.SphereGeometry(0.028),
    new THREE.MeshStandardMaterial({ color: '#7cd6a2', emissive: '#7cd6a2', emissiveIntensity: 0.9 }));
  machineLight.position.set(-0.14, 0.42, 0.22);
  mach.add(machineLight);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.08), mat('#fbfaf6', 0.7));
  cup.position.set(0, 0.06, 0.12);
  mach.add(cup);
  g.add(mach);
  machineSpout.set(c.x, 1.35, c.z - 0.38);
  // mugs and a jar on the counter
  const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16), mat('#e8d3b0', 0.6));
  jar.position.set(0, 1.06, 0.25);
  g.add(jar);
  [0.55, 0.75].forEach((oz, i) => {
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.08), mat(i ? '#f29ebc' : '#fbfaf6', 0.7));
    mug.position.set(0.1, 1.02, oz);
    g.add(mug);
  });
  addShadows(g);
  scene.add(g);
}

// plants
const plantSways = [];
LAYOUT.plants.forEach((p, i) => {
  const g = new THREE.Group();
  g.position.set(p.x, 0, p.z);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.32, 14), mat('#b56a4e'));
  pot.position.y = 0.16;
  g.add(pot);
  const fol = new THREE.Group();
  fol.position.y = 0.32;
  [['#4e9e60', -0.1, 0.22, 0.05], ['#5fae6e', 0.1, 0.26, -0.04], ['#6fbd7d', 0, 0.45, 0]].forEach(([col, ox, oy, oz]) => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.21), mat(col));
    ball.position.set(ox, oy, oz);
    fol.add(ball);
  });
  g.add(fol);
  plantSways.push({ fol, phase: i * 1.7 });
  addShadows(g);
  scene.add(g);
});

// lounge: rug, armchair, beanbag
{
  const r = LAYOUT.lounge.rug;
  const { tex } = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#f2cdd8'; g.beginPath(); g.arc(128, 128, 127, 0, 7); g.fill();
    g.strokeStyle = '#e3b4c4'; g.lineWidth = 9;
    g.beginPath(); g.arc(128, 128, 102, 0, 7); g.stroke();
    g.strokeStyle = '#eac2cf'; g.lineWidth = 5;
    g.beginPath(); g.arc(128, 128, 72, 0, 7); g.stroke();
  });
  const rug = new THREE.Mesh(new THREE.CircleGeometry(r.r, 36),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1, transparent: true }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(r.x, 0.012, r.z);
  rug.receiveShadow = true;
  scene.add(rug);

  const mrug = new THREE.Mesh(new RoundedBoxGeometry(3.9, 0.02, 3.2, 2, 0.01),
    new THREE.MeshStandardMaterial({ color: '#c5d8e6', roughness: 1 }));
  mrug.position.set(LAYOUT.meeting.x, 0.005, LAYOUT.meeting.z);
  mrug.receiveShadow = true;
  scene.add(mrug);

  const s0 = LAYOUT.lounge.seats[0];
  const ac = new THREE.Group();
  ac.position.set(s0.x, 0, s0.z);
  ac.rotation.y = Math.atan2(s0.fx, s0.fz);
  const acBase = new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.4, 0.9, 3, 0.09), mat('#e8927c'));
  acBase.position.y = 0.2;
  ac.add(acBase);
  const acBack = new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.52, 0.2, 3, 0.07), mat('#d97f68'));
  acBack.position.set(0, 0.55, -0.36);
  ac.add(acBack);
  [-1, 1].forEach((side) => {
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.26, 0.78, 2, 0.06), mat('#d97f68'));
    arm.position.set(side * 0.4, 0.5, 0.02);
    ac.add(arm);
  });
  const acCushion = new THREE.Mesh(new RoundedBoxGeometry(0.55, 0.1, 0.55, 2, 0.04), mat('#f2a78f'));
  acCushion.position.set(0, 0.43, 0.08);
  ac.add(acCushion);
  addShadows(ac);
  scene.add(ac);

  const s1 = LAYOUT.lounge.seats[1];
  const bean = new THREE.Mesh(new THREE.SphereGeometry(0.52, 20, 14), mat('#b9a5e8'));
  bean.scale.set(1, 0.5, 1);
  bean.position.set(s1.x, 0.2, s1.z);
  bean.castShadow = true; bean.receiveShadow = true;
  scene.add(bean);
}

// ---------------------------------------------------------------- characters

function starGeometry(R, r, depth) {
  const shp = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? r : R;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
    i ? shp.lineTo(x, y) : shp.moveTo(x, y);
  }
  shp.closePath();
  return new THREE.ExtrudeGeometry(shp, { depth, bevelEnabled: false });
}

const chars = [];

function buildAgent(a) {
  const root = new THREE.Group();
  const bodyGrp = new THREE.Group();
  root.add(bodyGrp);
  let antennaTip = null;

  const bodyMat = mat(a.color);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.26, 6, 18), bodyMat);
  body.position.y = 0.46;
  bodyGrp.add(body);

  const headGrp = new THREE.Group();
  headGrp.position.y = 0.97;
  bodyGrp.add(headGrp);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 18), bodyMat);
  head.scale.set(1, 0.94, 1);
  headGrp.add(head);

  const pupils = [], glints = [];
  [-0.13, 0.13].forEach((ex) => {
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.046, 10, 8), mat('#332e3d', 0.4));
    pupil.position.set(ex, 0.045, 0.295);
    headGrp.add(pupil);
    pupils.push(pupil);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 6), mat('#ffffff', 0.3));
    glint.position.set(ex + 0.018, 0.075, 0.33);
    headGrp.add(glint);
    glints.push(glint);
  });
  [-0.205, 0.205].forEach((cx2) => {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8),
      new THREE.MeshStandardMaterial({ color: '#f59cb0', roughness: 1 }));
    cheek.scale.set(1, 0.6, 0.3);
    cheek.position.set(cx2, -0.075, 0.265);
    headGrp.add(cheek);
  });
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 12, Math.PI * 0.62), mat('#46404f', 0.4));
  smile.position.set(0, -0.045, 0.305);
  smile.rotation.z = Math.PI + (Math.PI - Math.PI * 0.62) / 2;
  headGrp.add(smile);

  // accessory
  if (a.accessory === 'bow') {
    const bow = new THREE.Group();
    bow.position.set(0.14, 0.295, 0.06);
    bow.rotation.z = -0.25;
    const bm = mat('#e0608a');
    [-0.085, 0.085].forEach((ox) => {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), bm);
      wing.scale.set(1.35, 0.75, 0.5);
      wing.position.x = ox;
      bow.add(wing);
    });
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), mat('#c64d75'));
    bow.add(knot);
    headGrp.add(bow);
  } else if (a.accessory === 'glasses') {
    const gm = mat('#3a3f4a', 0.45);
    [-0.13, 0.13].forEach((ex) => {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.014, 8, 18), gm);
      rim.position.set(ex, 0.045, 0.305);
      headGrp.add(rim);
    });
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.016, 0.016), gm);
    bridge.position.set(0, 0.05, 0.31);
    headGrp.add(bridge);
    [-0.225, 0.225].forEach((ex) => {
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.3), gm);
      temple.position.set(ex, 0.05, 0.16);
      headGrp.add(temple);
    });
  } else if (a.accessory === 'antenna') {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.2), mat('#8a7fd6', 0.5));
    stem.position.set(0, 0.4, 0);
    headGrp.add(stem);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8),
      new THREE.MeshStandardMaterial({ color: '#ffd76e', emissive: '#ffce4d', emissiveIntensity: 0.8 }));
    tip.position.set(0, 0.52, 0);
    headGrp.add(tip);
    antennaTip = tip;
  } else if (a.accessory === 'headphones') {
    const hm = mat('#4a4257', 0.6);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.345, 0.03, 8, 18, Math.PI), hm);
    band.position.y = 0.02;
    headGrp.add(band);
    [-0.335, 0.335].forEach((ox) => {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.07, 14), hm);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(ox, 0.0, 0);
      headGrp.add(cup);
    });
  } else if (a.accessory === 'star') {
    const star = new THREE.Mesh(starGeometry(0.085, 0.04, 0.025),
      new THREE.MeshStandardMaterial({ color: '#ffd76e', emissive: '#ffce4d', emissiveIntensity: 0.25 }));
    star.position.set(0.21, 0.235, 0.13);
    star.rotation.set(-0.3, 0.6, 0.2);
    headGrp.add(star);
  } else if (a.accessory === 'tie') {
    const tm = mat('#3f7d6d');
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.03), tm);
    knot.position.set(0, 0.625, 0.205);
    bodyGrp.add(knot);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.2, 0.03), tm);
    blade.position.set(0, 0.5, 0.218);
    blade.rotation.x = -0.12;
    bodyGrp.add(blade);
  }

  // arms + legs (pivot at top)
  const limb = (rad, len, color) => {
    const geo = new THREE.CapsuleGeometry(rad, len, 4, 10);
    geo.translate(0, -len / 2 - rad * 0.4, 0);
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.92 }));
  };
  const armL = limb(0.055, 0.13, shade(a.color, 0.93));
  armL.position.set(-0.235, 0.6, 0);
  const armR = limb(0.055, 0.13, shade(a.color, 0.93));
  armR.position.set(0.235, 0.6, 0);
  bodyGrp.add(armL, armR);
  const legL = limb(0.06, 0.08, shade(a.color, 0.78));
  legL.position.set(-0.095, 0.17, 0);
  const legR = limb(0.06, 0.08, shade(a.color, 0.78));
  legR.position.set(0.095, 0.17, 0);
  bodyGrp.add(legL, legR);

  // held items
  const held = new THREE.Group();
  held.position.set(0, 0.52, 0.3);
  bodyGrp.add(held);
  const bookG = new THREE.Group();
  const bookHalves = [];
  [-1, 1].forEach((side) => {
    const half = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.02, 0.2), mat('#e8927c'));
    half.position.x = side * 0.072;
    half.rotation.z = side * -0.3;
    bookG.add(half);
    bookHalves.push(half);
    const pages = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.012, 0.18), mat('#fbfaf6', 0.8));
    pages.position.set(side * 0.07, 0.012, 0);
    pages.rotation.z = side * -0.3;
    bookG.add(pages);
  });
  bookG.visible = false;
  held.add(bookG);
  const cupG = new THREE.Group();
  const cupMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.032, 0.1, 12), mat('#fbfaf6', 0.7));
  cupG.add(cupMesh);
  cupG.visible = false;
  held.add(cupG);

  addShadows(root);
  root.traverse((o) => { o.userData.agentId = a.id; });
  clickables.push(root);
  scene.add(root);

  chars.push({
    a, root, bodyGrp, headGrp, armL, armR, legL, legR, pupils, glints,
    bookG, bookHalves, cupG, held, antennaTip,
    yaw: Math.atan2(a.dirX, a.dirZ),
    blinkT: 1.5 + a.id * 0.8, blinking: 0,
    bubbleKey: '', bubbleSprite: null, bubbleCv: null, bubbleTex: null, bubbleBase: [2.3, 1.0],
  });
}
sim.agents.forEach(buildAgent);

// bubbles
function ensureBubble(c) {
  if (c.bubbleSprite) return;
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 224;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sm = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sp = new THREE.Sprite(sm);
  sp.center.set(0.5, 0);
  sp.renderOrder = 20;
  sp.visible = false;
  scene.add(sp);
  c.bubbleSprite = sp; c.bubbleCv = cv; c.bubbleTex = tex;
}

function drawBubbleCanvas(c, bubble) {
  const g = c.bubbleCv.getContext('2d');
  g.clearRect(0, 0, 512, 224);
  g.font = '600 42px "Avenir Next", -apple-system, "Segoe UI", sans-serif';
  const tw = Math.min(430, g.measureText(bubble.text).width);
  const w = tw + 54, h = 96, x0 = (512 - w) / 2, y0 = 26;
  g.fillStyle = '#ffffff';
  g.strokeStyle = 'rgba(90,84,104,0.55)';
  g.lineWidth = 5;
  if (bubble.kind === 'think') g.setLineDash([16, 11]);
  g.beginPath();
  g.roundRect(x0, y0, w, h, 30);
  g.fill(); g.stroke();
  g.setLineDash([]);
  if (bubble.kind === 'think') {
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(256, y0 + h + 26, 13, 0, 7); g.fill();
    g.beginPath(); g.arc(268, y0 + h + 56, 8, 0, 7); g.fill();
  } else {
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(238, y0 + h - 2); g.lineTo(274, y0 + h - 2); g.lineTo(252, y0 + h + 40);
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(90,84,104,0.55)';
    g.beginPath();
    g.moveTo(238, y0 + h - 2); g.lineTo(252, y0 + h + 40); g.lineTo(274, y0 + h - 2);
    g.stroke();
  }
  g.fillStyle = '#3a3447';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(bubble.text, 256, y0 + h / 2 + 2, 430);
  c.bubbleTex.needsUpdate = true;
}

// steam particles
const puffTex = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  return tex;
})();
const puffs = [];
for (let i = 0; i < 22; i++) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, opacity: 0, depthWrite: false }));
  sp.scale.set(0.12, 0.12, 1);
  sp.visible = false;
  scene.add(sp);
  puffs.push({ sp, life: 0, max: 0 });
}
let puffI = 0;
function spawnPuff(x, y, z) {
  const p = puffs[puffI = (puffI + 1) % puffs.length];
  p.sp.position.set(x + (Math.random() - 0.5) * 0.06, y, z + (Math.random() - 0.5) * 0.06);
  p.life = 0; p.max = 1.1 + Math.random() * 0.5;
  p.sp.visible = true;
}
function updatePuffs(dt) {
  for (const p of puffs) {
    if (!p.sp.visible) continue;
    p.life += dt;
    if (p.life >= p.max) { p.sp.visible = false; continue; }
    const f = p.life / p.max;
    p.sp.position.y += dt * 0.45;
    p.sp.material.opacity = 0.45 * (1 - f);
    const s = 0.1 + f * 0.3;
    p.sp.scale.set(s, s, 1);
  }
}

// monitors
const CODE_COLORS = ['#7cd6a2', '#f2c97c', '#8fb8f2', '#e89cc5', '#c8d2e0'];
function randomCodeLine() {
  const segs = [];
  let x = 14 + Math.floor(Math.random() * 3) * 18;
  const n = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const w = 18 + Math.random() * 52;
    segs.push({ x, w, color: CODE_COLORS[Math.floor(Math.random() * CODE_COLORS.length)] });
    x += w + 9;
    if (x > 220) break;
  }
  return segs;
}
function updateMonitor(ms, dt) {
  const owner = sim.agents[ms.deskId];
  const onMission = owner.state === 'mission';
  const active = sim.deskActive(ms.deskId);
  ms.acc += dt;
  const interval = active ? 0.16 : 1.2;
  if (ms.acc < interval) return;
  ms.acc = 0;
  const c = ms.ctx;
  if (onMission) {
    // real streamed model output, terminal style
    c.fillStyle = '#0e1a16';
    c.fillRect(0, 0, 256, 160);
    c.fillStyle = '#173028';
    c.fillRect(0, 0, 256, 16);
    c.fillStyle = '#7cd6a2';
    c.font = 'bold 10px Menlo, monospace';
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText('● MISSION · gemini + mongodb', 6, 4);
    const screen = missionScreens.get(owner.id);
    const lines = screen && screen.lines.length ? screen.lines : ['(connecting to mission…)'];
    c.font = '10px Menlo, monospace';
    c.fillStyle = '#bfe8cf';
    lines.slice(-9).forEach((line, i) => c.fillText(line.slice(0, 42), 6, 22 + i * 13));
    if (Math.floor(sim.time * 3) % 2) {
      c.fillStyle = '#7cd6a2';
      c.fillRect(6, 22 + Math.min(9, lines.length) * 13, 7, 10);
    }
    ms.tex.needsUpdate = true;
    return;
  }
  c.fillStyle = active ? '#141c28' : '#10151e';
  c.fillRect(0, 0, 256, 160);
  if (active) {
    if (ms.lines.length === 0) for (let i = 0; i < 11; i++) ms.lines.push(randomCodeLine());
    ms.lines.push(randomCodeLine());
    if (ms.lines.length > 11) ms.lines.shift();
    ms.lines.forEach((line, i) => {
      for (const s of line) {
        c.fillStyle = s.color;
        c.fillRect(s.x, 14 + i * 13, s.w, 6);
      }
    });
    if (Math.floor(sim.time * 3) % 2) {
      const lastLine = ms.lines[ms.lines.length - 1];
      const lastSeg = lastLine[lastLine.length - 1];
      c.fillStyle = '#dfe8f2';
      c.fillRect(Math.min(238, lastSeg.x + lastSeg.w + 6), 14 + (ms.lines.length - 1) * 13, 7, 9);
    }
  } else {
    c.fillStyle = '#39455a';
    c.font = '24px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('z Z', 128 + Math.sin(sim.time * 0.8 + ms.deskId) * 30, 80 + Math.cos(sim.time * 0.6) * 16);
  }
  ms.tex.needsUpdate = true;
}

// ---------------------------------------------------------------- per-frame agent pose

const ARMCHAIR = LAYOUT.lounge.seats[0];
const BEANBAG = LAYOUT.lounge.seats[1];

function seatHeight(a) {
  if (a.state === 'read') {
    const dA = Math.hypot(a.x - ARMCHAIR.x, a.z - ARMCHAIR.z);
    if (dA < 0.4) return 0.32;
    const dB = Math.hypot(a.x - BEANBAG.x, a.z - BEANBAG.z);
    if (dB < 0.4) return 0.14;
  }
  return 0.24; // desk chair / meeting stool
}

const easeOutBack = (x) => 1 + 2.7 * Math.pow(x - 1, 3) + 1.7 * Math.pow(x - 1, 2);

function updateAgent(c, dt, t) {
  const a = c.a;
  const walking = a.state === 'walk' && a.path;

  // facing
  const targetYaw = Math.atan2(a.dirX, a.dirZ);
  c.yaw = lerpAngle(c.yaw, targetYaw, 1 - Math.exp(-10 * dt));
  c.root.rotation.y = c.yaw;

  // base height
  let y = 0;
  let px = a.x, pz = a.z;
  if (a.sitting) {
    y = seatHeight(a);
  } else if (walking) {
    y = Math.abs(Math.sin(a.walkPhase)) * 0.05;
  } else if (a.state === 'celebrate') {
    y = Math.abs(Math.sin(a.stateT * 9)) * 0.3 * Math.min(1, a.stateT * 4, (a.dur - a.stateT) * 3);
  }
  if (a.state === 'whiteboard') px += Math.sin(a.stateT * 0.7) * 0.16;
  c.root.position.set(px, y, pz);

  // legs
  let legSwing = 0;
  if (walking) legSwing = Math.sin(a.walkPhase) * 0.7;
  const sitFold = a.sitting ? -1.5 : 0;
  c.legL.rotation.x += ((sitFold || legSwing) - c.legL.rotation.x) * Math.min(1, 12 * dt);
  c.legR.rotation.x += ((sitFold || -legSwing) - c.legR.rotation.x) * Math.min(1, 12 * dt);

  // arms
  let armLT = 0, armRT = 0, armLZ = 0, armRZ = 0;
  switch (a.state) {
    case 'walk':
      armLT = -Math.sin(a.walkPhase) * 0.35; armRT = Math.sin(a.walkPhase) * 0.35;
      break;
    case 'work':
      armLT = -1.05 + Math.sin(t * 10) * 0.1; armRT = -1.05 + Math.sin(t * 10 + 2) * 0.1;
      break;
    case 'read': case 'pickbook': case 'shelve':
      armLT = -1.18; armRT = -1.18; armLZ = -0.25; armRZ = 0.25;
      break;
    case 'coffee_sip':
      armRT = -1.6 + Math.sin(t * 1.3) * 0.35;
      break;
    case 'whiteboard': case 'erase':
      armRT = -2.25 + Math.sin(t * 5.2) * 0.18; armRZ = Math.sin(t * 3.1) * 0.12;
      break;
    case 'celebrate':
      armLT = -2.9; armRT = -2.9; armLZ = -0.3; armRZ = 0.3;
      break;
    case 'chat': case 'meeting': case 'meetingWait':
      armLT = -0.3 + Math.sin(t * 2.5 + a.id) * 0.18; armRT = -0.3 + Math.sin(t * 2.5 + a.id + 1.5) * 0.18;
      break;
  }
  const k = Math.min(1, 10 * dt);
  c.armL.rotation.x += (armLT - c.armL.rotation.x) * k;
  c.armR.rotation.x += (armRT - c.armR.rotation.x) * k;
  c.armL.rotation.z += (armLZ - c.armL.rotation.z) * k;
  c.armR.rotation.z += (armRZ - c.armR.rotation.z) * k;

  // head
  let headX = 0, headY = 0;
  if (a.state === 'read' || a.state === 'pickbook') headX = 0.3;
  else if (a.state === 'chat' || a.state === 'meeting') headX = Math.sin(t * 3 + a.id) * 0.07;
  else if (a.state === 'idle' || a.state === 'wander') headY = Math.sin(t * 0.6 + a.id * 2) * 0.3;
  else if (a.state === 'work') headX = 0.12;
  c.headGrp.rotation.x += (headX - c.headGrp.rotation.x) * k;
  c.headGrp.rotation.y += (headY - c.headGrp.rotation.y) * k;

  // breathe / squash
  const squash = walking ? 1 + Math.sin(a.walkPhase * 2) * 0.02 : 1 + Math.sin(t * 2 + a.id) * 0.008;
  c.bodyGrp.scale.set(1, squash, 1);

  // blink
  c.blinkT -= dt;
  if (c.blinkT <= 0) { c.blinking = 0.11; c.blinkT = 2.2 + Math.random() * 3; }
  if (c.blinking > 0) {
    c.blinking -= dt;
    c.pupils.forEach((p) => p.scale.set(1, 0.12, 1));
    c.glints.forEach((g2) => (g2.visible = false));
  } else {
    c.pupils.forEach((p) => p.scale.set(1, 1, 1));
    c.glints.forEach((g2) => (g2.visible = true));
  }

  // antenna pulse
  if (c.antennaTip) c.antennaTip.material.emissiveIntensity = 0.55 + Math.sin(t * 4 + 1) * 0.35;

  // held items
  c.bookG.visible = a.carrying === 'book';
  if (c.bookG.visible) {
    const bc = BOOK_COLORS[a.bookColor];
    c.bookHalves.forEach((hm) => hm.material.color.set(bc));
    const flip = a.state === 'read' ? Math.max(0, Math.sin(t * 1.1 + a.id * 2)) : 0;
    c.bookG.rotation.x = -0.5 - flip * 0.08;
  }
  c.cupG.visible = a.carrying === 'cup';
  if (c.cupG.visible && Math.random() < dt * 3) {
    const wp = new THREE.Vector3();
    c.cupG.getWorldPosition(wp);
    spawnPuff(wp.x, wp.y + 0.08, wp.z);
  }

  // speech bubble
  const b = a.bubble;
  const key = b ? b.text + '|' + b.kind : '';
  if (key !== c.bubbleKey) {
    c.bubbleKey = key;
    if (b) {
      ensureBubble(c);
      drawBubbleCanvas(c, b);
      c.bubbleSprite.visible = true;
    } else if (c.bubbleSprite) {
      c.bubbleSprite.visible = false;
    }
  }
  if (b && c.bubbleSprite) {
    const pop = easeOutBack(Math.min(1, b.age * 3.2));
    const alpha = b.age > b.dur - 0.25 ? Math.max(0, (b.dur - b.age) / 0.25) : 1;
    c.bubbleSprite.material.opacity = alpha;
    const ox = a.partner >= 0 ? (a.x < sim.agents[a.partner].x ? -0.3 : 0.3) : 0;
    c.bubbleSprite.position.set(px + ox, y + 1.42, pz);
    c.bubbleSprite.scale.set(c.bubbleBase[0] * pop, c.bubbleBase[1] * pop, 1);
  }
}

// ---------------------------------------------------------------- follow + picking

function setFollow(id) {
  followId = id;
  if (id >= 0) {
    const mic = voice.supported && voice.enabled ? ' · 🔊' : '';
    ui.setFollow(`▶ following ${sim.agents[id].name}${mic} · Esc or click the floor to stop`);
  } else ui.setFollow(null);
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') setFollow(-1); });

const ray = new THREE.Raycaster();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved > 6) return;
  const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(clickables, true);
  if (hits.length) {
    let o = hits[0].object;
    while (o && o.userData.agentId === undefined && !o.userData.kanban && !o.userData.shelf && !o.userData.files) o = o.parent;
    if (o?.userData.kanban) { crew?.openKanban(); return; }
    if (o?.userData.shelf) { crew?.openShelf(); return; }
    if (o?.userData.files) { crew?.openFiles(); return; }
    if (o) { setFollow(o.userData.agentId); return; }
  }
  setFollow(-1);
});

// ---------------------------------------------------------------- main loop

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const ff = Math.min(+(param('ff', 0)), 900);
for (let r = 0; r < ff; r += 30) sim.advance(Math.min(30, ff - r));

const followParam = param('follow', null);
if (followParam !== null) setFollow(Math.max(0, Math.min(sim.agents.length - 1, +followParam || 0)));

const introStart = performance.now();
const CAM_START = camera.position.clone();
let last = performance.now();
let rosterT = 0, skyT = 0, machinePuffT = 0;

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (!paused) sim.advance(dt * speed);
  const t = sim.time;

  // intro fly-in
  const introT = (now - introStart) / 1700;
  if (introT < 1) {
    const e = 1 - Math.pow(1 - Math.min(1, introT), 3);
    camera.position.lerpVectors(CAM_START, CAM_END, e);
  } else if (!controls.enabled) {
    controls.enabled = true;
  }

  for (const ev of sim.takeEvents()) ui.log(ev.text);
  rosterT -= dt;
  if (rosterT <= 0) {
    rosterT = 0.25;
    ui.roster(sim.agents.map((a) => {
      const [emoji, label] = activityLabel(a);
      return { id: a.id, name: a.name, color: a.color, emoji, label, active: a.id === followId };
    }));
    ui.setClock(sim.clockText());
  }

  for (const c of chars) updateAgent(c, dt, t);
  voice.tick(sim, followId);
  for (const ms of monitorScreens) updateMonitor(ms, dt);
  redrawWhiteboard();
  skyT -= dt;
  if (skyT <= 0) { skyT = 0.5; redrawSky(t); }

  // clock hands
  const ma = ((t % 60) / 60) * Math.PI * 2;
  const ha = (((9 + t / 60) % 12) / 12) * Math.PI * 2;
  minuteHand.rotation.z = -ma;
  hourHand.rotation.z = -ha;

  // plants sway
  for (const p of plantSways) p.fol.rotation.z = Math.sin(t * 1.1 + p.phase) * 0.05;

  // coffee machine
  const ml = machineLight.material;
  if (sim.machineActive) {
    ml.color.set('#ff6b6b'); ml.emissive.set('#ff6b6b');
    ml.emissiveIntensity = 0.6 + Math.sin(t * 14) * 0.5;
    machinePuffT -= dt;
    if (machinePuffT <= 0) { machinePuffT = 0.12; spawnPuff(machineSpout.x, machineSpout.y, machineSpout.z); }
  } else {
    ml.color.set('#7cd6a2'); ml.emissive.set('#7cd6a2');
    ml.emissiveIntensity = 0.9;
  }
  updatePuffs(dt);

  // follow camera
  if (followId >= 0) {
    const a = sim.agents[followId];
    const tgt = new THREE.Vector3(a.x, 0.85, a.z);
    controls.target.lerp(tgt, Math.min(1, 6 * dt));
  }

  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
