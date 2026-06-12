// Agentic Office · shared simulation core ("the brain").
// One deterministic, fixed-step world. The 2D and 3D renderers both read from it,
// so the same seed produces the same office story in both versions.
// No rendering code lives here: only positions, states, bubbles and events.

export const STEP = 1 / 60;
export const ROOM = { w: 16, d: 12 }; // x in [-8, 8], z in [-6, 6]

// ---------------------------------------------------------------- rng

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];
const rand = (rng, a, b) => a + rng() * (b - a);

// ---------------------------------------------------------------- layout

const DESK_COLS = [-4.7, -1.9, 0.9];
const DESK_ROWS = [-2.5, 0.7];
const DESKS = [];
// pod layout: the back row faces the camera (faceZ +1), the front row faces away
// (faceZ -1), so both cute faces and busy screens are always on display
DESK_ROWS.forEach((rz, ri) => DESK_COLS.forEach((cx, ci) => {
  const faceZ = ri === 0 ? 1 : -1;
  DESKS.push({ id: ri * 3 + ci, x: cx, z: rz, w: 1.7, d: 0.8, faceZ, chair: { x: cx, z: rz - 0.78 * faceZ } });
}));

export const LAYOUT = {
  room: ROOM,
  desks: DESKS,
  meeting: {
    x: -4.9, z: 4.1, w: 2.7, d: 1.3,
    seats: [
      { x: -5.8, z: 3.0, fx: 0, fz: 1 }, { x: -4.9, z: 3.0, fx: 0, fz: 1 }, { x: -4.0, z: 3.0, fx: 0, fz: 1 },
      { x: -5.8, z: 5.2, fx: 0, fz: -1 }, { x: -4.9, z: 5.2, fx: 0, fz: -1 }, { x: -4.0, z: 5.2, fx: 0, fz: -1 },
    ],
  },
  shelf: { x: 7.45, z: -2.0, w: 0.7, d: 2.6 },
  shelfSpots: [
    { x: 6.8, z: -2.55, fx: 1, fz: 0 },
    { x: 6.8, z: -1.45, fx: 1, fz: 0 },
  ],
  whiteboard: { x: 2.6, z: -6, w: 2.6, h: 1.3 },
  wbSpot: { x: 2.6, z: -5.0, fx: 0, fz: -1 },
  coffee: { x: -7.45, z: -0.6, w: 0.7, d: 1.9 },
  cabinet: { x: 7.45, z: 0.6, w: 0.7, d: 1.1 },
  coffeeSpot: { x: -6.75, z: -0.6, fx: -1, fz: 0 },
  lounge: {
    rug: { x: 6.0, z: 3.8, r: 1.8 },
    seats: [
      { x: 6.85, z: 3.05, fx: -0.7, fz: 0.7, kind: 'armchair', approach: { x: 6.1, z: 3.7 } },
      { x: 5.1, z: 4.6, fx: 0.7, fz: -0.7, kind: 'beanbag', approach: { x: 5.1, z: 4.6 } },
    ],
  },
  windows: [{ x: -5.2, w: 2.0 }, { x: -1.2, w: 2.0 }, { x: 6.0, w: 2.0 }],
  clock: { x: -3.2 },
  poster: { x: -7.0 },
  art: { z: 2.2 },
  plants: [
    { x: -7.4, z: -5.3 }, { x: 7.4, z: -5.3 }, { x: 7.4, z: 5.3 },
    { x: -7.3, z: 1.9 }, { x: 4.6, z: -5.4 },
  ],
};

const OBSTACLES = [];
for (const d of DESKS) OBSTACLES.push({ x0: d.x - d.w / 2, z0: d.z - d.d / 2, x1: d.x + d.w / 2, z1: d.z + d.d / 2 });
{
  const m = LAYOUT.meeting;
  OBSTACLES.push({ x0: m.x - m.w / 2, z0: m.z - m.d / 2, x1: m.x + m.w / 2, z1: m.z + m.d / 2 });
  const s = LAYOUT.shelf;
  OBSTACLES.push({ x0: s.x - s.w / 2, z0: s.z - s.d / 2, x1: s.x + s.w / 2, z1: s.z + s.d / 2 });
  const c = LAYOUT.coffee;
  OBSTACLES.push({ x0: c.x - c.w / 2, z0: c.z - c.d / 2, x1: c.x + c.w / 2, z1: c.z + c.d / 2 });
  const fc = LAYOUT.cabinet;
  OBSTACLES.push({ x0: fc.x - fc.w / 2, z0: fc.z - fc.d / 2, x1: fc.x + fc.w / 2, z1: fc.z + fc.d / 2 });
  for (const p of LAYOUT.plants) OBSTACLES.push({ x0: p.x - 0.3, z0: p.z - 0.3, x1: p.x + 0.3, z1: p.z + 0.3 });
  const ac = LAYOUT.lounge.seats[0];
  OBSTACLES.push({ x0: ac.x - 0.45, z0: ac.z - 0.45, x1: ac.x + 0.45, z1: ac.z + 0.45 });
}

// ---------------------------------------------------------------- nav grid + A*

const CELL = 0.5;
const GW = Math.round(ROOM.w / CELL); // 32
const GD = Math.round(ROOM.d / CELL); // 24
const INFLATE = 0.12;

const walkGrid = new Uint8Array(GW * GD).fill(1);
for (let j = 0; j < GD; j++) {
  for (let i = 0; i < GW; i++) {
    if (i === 0 || j === 0 || i === GW - 1 || j === GD - 1) { walkGrid[j * GW + i] = 0; continue; }
    const cx = -ROOM.w / 2 + (i + 0.5) * CELL;
    const cz = -ROOM.d / 2 + (j + 0.5) * CELL;
    for (const o of OBSTACLES) {
      if (cx > o.x0 - INFLATE && cx < o.x1 + INFLATE && cz > o.z0 - INFLATE && cz < o.z1 + INFLATE) {
        walkGrid[j * GW + i] = 0; break;
      }
    }
  }
}

export const NAV = { CELL, GW, GD, grid: walkGrid }; // exported for ?debug=1 overlays

const cellOf = (x, z) => ({
  i: Math.max(0, Math.min(GW - 1, Math.floor((x + ROOM.w / 2) / CELL))),
  j: Math.max(0, Math.min(GD - 1, Math.floor((z + ROOM.d / 2) / CELL))),
});
const cellCenter = (i, j) => ({ x: -ROOM.w / 2 + (i + 0.5) * CELL, z: -ROOM.d / 2 + (j + 0.5) * CELL });
const walkable = (i, j) => i >= 0 && j >= 0 && i < GW && j < GD && walkGrid[j * GW + i] === 1;

function nearestWalkable(i, j) {
  if (walkable(i, j)) return { i, j };
  for (let r = 1; r <= 5; r++) {
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      if (walkable(i + di, j + dj)) return { i: i + di, j: j + dj };
    }
  }
  return null;
}

function losClear(ax, az, bx, bz) {
  const dist = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(2, Math.ceil(dist / 0.12));
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const c = cellOf(ax + (bx - ax) * t, az + (bz - az) * t);
    if (!walkable(c.i, c.j)) return false;
  }
  return true;
}

function findPath(ax, az, bx, bz) {
  let start = nearestWalkable(cellOf(ax, az).i, cellOf(ax, az).j);
  let goal = nearestWalkable(cellOf(bx, bz).i, cellOf(bx, bz).j);
  if (!start || !goal) return null;
  const idx = (c) => c.j * GW + c.i;
  const open = [{ i: start.i, j: start.j, g: 0, f: 0, parent: -1 }];
  const best = new Map([[idx(start), 0]]);
  const closed = new Map();
  const h = (i, j) => Math.hypot(i - goal.i, j - goal.j);
  let goalNode = null;
  while (open.length) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (open[k].f < open[bi].f) bi = k;
    const cur = open.splice(bi, 1)[0];
    const ci = idx(cur);
    if (closed.has(ci)) continue;
    closed.set(ci, cur);
    if (cur.i === goal.i && cur.j === goal.j) { goalNode = cur; break; }
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = cur.i + di, nj = cur.j + dj;
      if (!walkable(ni, nj)) continue;
      if (di && dj && (!walkable(cur.i + di, cur.j) || !walkable(cur.i, cur.j + dj))) continue;
      const ng = cur.g + (di && dj ? 1.41421 : 1);
      const key = nj * GW + ni;
      if (best.has(key) && best.get(key) <= ng) continue;
      best.set(key, ng);
      open.push({ i: ni, j: nj, g: ng, f: ng + h(ni, nj), parent: ci });
    }
  }
  if (!goalNode) return null;
  const cells = [];
  let n = goalNode;
  while (n) { cells.push(n); n = n.parent >= 0 ? closed.get(n.parent) : null; }
  cells.reverse();
  let pts = cells.map((c) => cellCenter(c.i, c.j));
  // string-pulling smoothing
  const out = [pts[0]];
  let anchor = 0;
  for (let k = 2; k < pts.length; k++) {
    if (!losClear(pts[anchor].x, pts[anchor].z, pts[k].x, pts[k].z)) {
      out.push(pts[k - 1]);
      anchor = k - 1;
    }
  }
  out.push(pts[pts.length - 1]);
  // walk all the way to the exact target when the last leg is clear
  if (losClear(out[out.length - 1].x, out[out.length - 1].z, bx, bz)) out.push({ x: bx, z: bz });
  if (out.length >= 2 && losClear(ax, az, out[1].x, out[1].z)) out.shift();
  return out;
}

// ---------------------------------------------------------------- agents + flavor text

export const AGENT_DEFS = [
  { name: 'Mochi', color: '#f29ebc', accessory: 'bow', role: 'researcher', roleLabel: 'Researcher' },
  { name: 'Byte', color: '#74bef2', accessory: 'glasses', role: 'engineer', roleLabel: 'Engineer' },
  { name: 'Pixel', color: '#ab95ec', accessory: 'antenna', role: 'engineer', roleLabel: 'ML Engineer' },
  { name: 'Tofu', color: '#f3ecdc', accessory: 'headphones', role: 'designer', roleLabel: 'Designer' },
  { name: 'Nova', color: '#ffb066', accessory: 'star', role: 'pm', roleLabel: 'PM' },
  { name: 'Beep', color: '#84d4a2', accessory: 'tie', role: 'data', roleLabel: 'Data Scientist' },
];

const ROLE_W = {
  researcher: { work: 2.6, read: 4.4, coffee: 1.6, whiteboard: 2.0, chat: 1.6, wander: 0.7 },
  engineer: { work: 4.6, read: 1.2, coffee: 1.8, whiteboard: 2.6, chat: 1.4, wander: 0.6 },
  designer: { work: 3.6, read: 1.6, coffee: 1.6, whiteboard: 2.8, chat: 2.0, wander: 0.8 },
  pm: { work: 2.2, read: 0.9, coffee: 2.4, whiteboard: 1.4, chat: 4.2, wander: 1.0 },
  data: { work: 4.0, read: 2.2, coffee: 1.7, whiteboard: 2.2, chat: 1.4, wander: 0.6 },
};
const COOLDOWN = { work: 6, read: 30, coffee: 40, whiteboard: 34, chat: 22, wander: 12 };

const SAY = {
  work: ['compiling…', 'tests are green ✅', 'tiny refactor 🔧', 'hmm, edge case 🤔', 'rubber duck time 🦆', 'almost shipping 🚀', 'found the bug! 🐛', 'writing docs too 📝'],
  workThink: ['💡', '🤔', '…', '🧠', '⚙️'],
  read: ['fascinating 📖', 'taking notes 📝', 'plot twist 🤯', 'citing this one 📌', 'ohh, so THAT is why'],
  coffee: ['coffee first ☕', 'ahh, perfect ☕✨', 'double shot today 😵‍💫', 'smells amazing'],
  whiteboard: ['so if we scale it…', 'boxes, then arrows 📦', 'this links to this!', 'AGI by friday? 😏', 'wait, simpler idea 💡'],
  meetingHost: ['ok, standup time 📋', 'metrics are up 📈', 'we ship thursday 🚀', 'any blockers?', 'great week, team 💪'],
  meetingNod: ['👍', '📝', 'nice!', '+1', '🙌'],
  celebrate: ['merged!! 🎉', 'it works!! 🎉', 'PR approved ✅'],
  shrug: ['…huh? 👀'],
  wander: ['stretch break ✨', 'thinking walk 🚶', '🎵'],
};

const CHATS = [
  ['did you see the new paper?', 'yes!! so cool 🤯', 'office reading club?', 'i am in 📚'],
  ['my build is slow today', 'cache it 😤', 'oh. you are right', '😌'],
  ['lunch later?', 'ramen? 🍜', 'always ramen', '🍜🍜'],
  ['demo on friday!', 'we got this 💪', 'rehearsal at 3?', 'deal ✅'],
  ['the agents keep multiplying', 'wait. that is us 😅', '🤖', '🤖🤖'],
  ['new model dropped', 'benchmarks look wild 📈', 'we should eval it', 'on it 🫡'],
];

export function activityLabel(a) {
  switch (a.state) {
    case 'mission': return ['🛰️', 'on a mission'];
    case 'work': return ['💻', 'coding'];
    case 'read': case 'pickbook': case 'shelve': return ['📚', 'reading'];
    case 'coffee_brew': case 'coffee_sip': return ['☕', 'coffee'];
    case 'whiteboard': return ['🧠', 'ideating'];
    case 'erase': return ['🧽', 'erasing'];
    case 'chat': return ['💬', 'chatting'];
    case 'meeting': case 'meetingWait': return ['📋', 'standup'];
    case 'celebrate': return ['🎉', 'shipped!'];
    case 'walk': return ['🚶', 'walking'];
    case 'wander': return ['✨', 'stretching'];
    default: return ['✨', 'idle'];
  }
}

// Whiteboard doodle plan, in board space (x right 0..1, y down 0..1).
// Both renderers draw these, so the board matches across versions.
export const WB_OPS = [
  { kind: 'text', x: 0.06, y: 0.16, size: 0.15, color: '#2563aa', text: 'Q3 PLAN ✦' },
  { kind: 'line', pts: [[0.05, 0.24], [0.44, 0.24]], color: '#2563aa' },
  { kind: 'box', x: 0.07, y: 0.34, w: 0.15, h: 0.16, color: '#3a3f4a' },
  { kind: 'arrow', pts: [[0.22, 0.42], [0.32, 0.42]], color: '#3a3f4a' },
  { kind: 'box', x: 0.32, y: 0.34, w: 0.15, h: 0.16, color: '#3a3f4a' },
  { kind: 'arrow', pts: [[0.47, 0.42], [0.57, 0.42]], color: '#c2403f' },
  { kind: 'box', x: 0.57, y: 0.32, w: 0.2, h: 0.2, color: '#c2403f', label: '🚀' },
  { kind: 'chart', x: 0.07, y: 0.62, w: 0.3, h: 0.28, color: '#2a8f5b' },
  { kind: 'line', pts: [[0.44, 0.62], [0.5, 0.68], [0.45, 0.74], [0.52, 0.8], [0.47, 0.88]], color: '#2563aa' },
  { kind: 'text', x: 0.6, y: 0.66, size: 0.12, color: '#3a3f4a', text: 'AGI?' },
  { kind: 'smiley', x: 0.85, y: 0.78, r: 0.07, color: '#c2403f' },
  { kind: 'text', x: 0.58, y: 0.9, size: 0.09, color: '#2a8f5b', text: 'ship it' },
];

export function wbVisible(progress) {
  const p = Math.max(0, Math.min(1, progress)) * WB_OPS.length;
  return { count: Math.floor(p), frac: p - Math.floor(p) };
}

// ---------------------------------------------------------------- sim factory

export function createSim(seed = 20260611) {
  const rng = mulberry32((seed >>> 0) || 1);
  const WALK_SPEED = 1.7;

  const stations = {
    coffee: { heldBy: -1 },
    whiteboard: { heldBy: -1 },
    shelf: LAYOUT.shelfSpots.map(() => ({ heldBy: -1 })),
    lounge: LAYOUT.lounge.seats.map(() => ({ heldBy: -1 })),
  };

  const agents = AGENT_DEFS.map((d, i) => ({
    id: i, ...d, deskId: i,
    x: DESKS[i].chair.x, z: DESKS[i].chair.z,
    dirX: 0, dirZ: DESKS[i].faceZ,
    state: 'work', stateT: 0, dur: 5 + i * 1.7 + rng() * 3,
    path: null, pathI: 0, onArrive: null, headedTo: null,
    stallT: 0, lastWpD: Infinity,
    sitting: true, carrying: null, bookColor: 0,
    bubble: null, nextBubbleT: rand(rng, 1.5, 5),
    partner: -1, lockedBy: -1, lockTarget: -1,
    chatScript: null, chatLine: 0, chatT: 0, chatLead: false,
    cool: {}, walkPhase: 0,
  }));

  const sim = {
    seed, time: 0, agents, layout: LAYOUT,
    whiteboard: { progress: 0.18, erasing: false },
    meeting: { phase: 'none', t: 0, presenter: -1 },
    machineActive: false,
    problems: [],
    events: [],
  };
  let acc = 0;
  let nextMeetingT = 80 + rng() * 40;

  const emit = (text) => { sim.events.push({ t: sim.time, text }); if (sim.events.length > 80) sim.events.shift(); };
  const say = (a, text, kind = 'say', dur = 2.4) => { a.bubble = { text, kind, age: 0, dur }; };

  emit('🌅 09:00, the office wakes up');

  function setState(a, state, dur) {
    a.state = state; a.stateT = 0; a.dur = dur;
    a.nextBubbleT = rand(rng, 0.8, 2.4);
  }

  function releaseStations(a) {
    if (stations.coffee.heldBy === a.id) stations.coffee.heldBy = -1;
    if (stations.whiteboard.heldBy === a.id) stations.whiteboard.heldBy = -1;
    for (const s of stations.shelf) if (s.heldBy === a.id) s.heldBy = -1;
    for (const s of stations.lounge) if (s.heldBy === a.id) s.heldBy = -1;
  }

  function clearChat(a) {
    if (a.lockTarget >= 0) {
      const b = agents[a.lockTarget];
      if (b.lockedBy === a.id) b.lockedBy = -1;
      a.lockTarget = -1;
    }
    if (a.partner >= 0) {
      const b = agents[a.partner];
      if (b.partner === a.id) {
        b.partner = -1;
        if (b.state === 'chat') { setState(b, 'idle', rand(rng, 0.4, 1.0)); b.cool.chat = sim.time; }
      }
      a.partner = -1;
    }
    a.chatScript = null;
  }

  function toIdle(a, delay) {
    releaseStations(a);
    clearChat(a);
    a.carrying = null; a.sitting = false; a.headedTo = null;
    a.path = null; a.onArrive = null;
    setState(a, 'idle', delay !== undefined ? delay : rand(rng, 0.5, 1.4));
  }

  function interrupt(a) {
    toIdle(a, 0);
    a.bubble = null;
  }

  function walkTo(a, x, z, tag, onArrive) {
    const path = findPath(a.x, a.z, x, z);
    a.sitting = false;
    if (!path || path.length === 0) { onArrive(); return; }
    a.path = path; a.pathI = 0; a.onArrive = onArrive; a.headedTo = tag;
    a.stallT = 0; a.lastWpD = Infinity;
    setState(a, 'walk', 9999);
  }

  function face(a, fx, fz) {
    const l = Math.hypot(fx, fz) || 1;
    a.dirX = fx / l; a.dirZ = fz / l;
  }

  // ------------------------------------------------ activities

  function startWork(a) {
    const desk = DESKS[a.deskId];
    walkTo(a, desk.chair.x, desk.chair.z, 'work', () => {
      a.x = desk.chair.x; a.z = desk.chair.z;
      a.sitting = true; face(a, 0, desk.faceZ);
      setState(a, 'work', rand(rng, 9, 16));
      emit(`💻 ${a.name} is heads-down coding`);
    });
  }

  function startCoffee(a) {
    stations.coffee.heldBy = a.id;
    const s = LAYOUT.coffeeSpot;
    walkTo(a, s.x, s.z, 'coffee', () => {
      face(a, s.fx, s.fz);
      setState(a, 'coffee_brew', 2.2);
      emit(`☕ ${a.name} is brewing coffee`);
    });
  }

  function startWhiteboard(a) {
    stations.whiteboard.heldBy = a.id;
    const s = LAYOUT.wbSpot;
    walkTo(a, s.x, s.z, 'whiteboard', () => {
      face(a, s.fx, s.fz);
      setState(a, 'whiteboard', rand(rng, 9, 14));
      emit(`🧠 ${a.name} is sketching at the whiteboard`);
    });
  }

  function freeShelfSpot() {
    for (let i = 0; i < stations.shelf.length; i++) if (stations.shelf[i].heldBy < 0) return i;
    return -1;
  }

  function startRead(a) {
    const si = freeShelfSpot();
    if (si < 0) { setState(a, 'idle', 1); return; }
    stations.shelf[si].heldBy = a.id;
    const spot = LAYOUT.shelfSpots[si];
    walkTo(a, spot.x, spot.z, 'read', () => {
      face(a, spot.fx, spot.fz);
      setState(a, 'pickbook', 1.2);
      emit(`📚 ${a.name} grabbed a book from the shelf`);
    });
  }

  function afterPickbook(a) {
    a.carrying = 'book';
    a.bookColor = Math.floor(rng() * 5);
    // half the time, carry the book to the lounge
    let seatIdx = -1;
    if (rng() < 0.55) {
      for (let i = 0; i < stations.lounge.length; i++) if (stations.lounge[i].heldBy < 0) { seatIdx = i; break; }
    }
    if (seatIdx >= 0) {
      stations.lounge[seatIdx].heldBy = a.id;
      releaseShelfOf(a);
      const seat = LAYOUT.lounge.seats[seatIdx];
      walkTo(a, seat.approach.x, seat.approach.z, 'read', () => {
        a.x = seat.x; a.z = seat.z; a.sitting = true;
        face(a, seat.fx, seat.fz);
        setState(a, 'read', rand(rng, 9, 14));
        emit(`🛋️ ${a.name} settled into the lounge to read`);
      });
    } else {
      setState(a, 'read', rand(rng, 7, 11));
    }
  }

  function releaseShelfOf(a) {
    for (const s of stations.shelf) if (s.heldBy === a.id) s.heldBy = -1;
  }

  function finishRead(a) {
    // bring the book back to the shelf
    const si = freeShelfSpot();
    const spot = LAYOUT.shelfSpots[si < 0 ? 0 : si];
    if (si >= 0) stations.shelf[si].heldBy = a.id;
    for (const s of stations.lounge) if (s.heldBy === a.id) s.heldBy = -1;
    a.sitting = false;
    walkTo(a, spot.x, spot.z, 'read', () => {
      face(a, spot.fx, spot.fz);
      setState(a, 'shelve', 0.9);
    });
  }

  function startChat(a) {
    const candidates = agents.filter((b) =>
      b.id !== a.id && b.lockedBy < 0 && b.partner < 0 &&
      (b.state === 'work' || b.state === 'idle' || b.state === 'wander'));
    if (!candidates.length) { setState(a, 'idle', 1); return; }
    const b = pick(rng, candidates);
    b.lockedBy = a.id; a.lockTarget = b.id;
    // stand on a free cell next to the partner
    let spot = null;
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const px = b.x + Math.cos(ang) * 0.85, pz = b.z + Math.sin(ang) * 0.85;
      const c = cellOf(px, pz);
      if (walkable(c.i, c.j) && losClear(px, pz, b.x, b.z)) { spot = { x: px, z: pz }; break; }
    }
    if (!spot) spot = { x: b.x + 0.9, z: b.z };
    walkTo(a, spot.x, spot.z, 'chat', () => {
      const ok = a.lockTarget === b.id && b.lockedBy === a.id &&
        (b.state === 'work' || b.state === 'idle' || b.state === 'wander');
      if (!ok) {
        if (a.lockTarget >= 0 && agents[a.lockTarget].lockedBy === a.id) agents[a.lockTarget].lockedBy = -1;
        a.lockTarget = -1;
        say(a, pick(rng, SAY.shrug), 'say', 1.6);
        setState(a, 'idle', 1.6);
        return;
      }
      b.lockedBy = -1; a.lockTarget = -1;
      releaseStations(b);
      b.sitting = false; b.path = null; b.onArrive = null;
      a.partner = b.id; b.partner = a.id;
      face(a, b.x - a.x, b.z - a.z); face(b, a.x - b.x, a.z - b.z);
      const script = pick(rng, CHATS);
      a.chatScript = script; a.chatLine = 0; a.chatT = 0; a.chatLead = true;
      b.chatLead = false;
      const dur = script.length * 2.4 + 1.4;
      setState(a, 'chat', dur); setState(b, 'chat', dur);
      b.cool.chat = sim.time;
      emit(`💬 ${a.name} pulled ${b.name} into a quick chat`);
    });
  }

  function startWander(a) {
    for (let tries = 0; tries < 30; tries++) {
      const i = 1 + Math.floor(rng() * (GW - 2));
      const j = 1 + Math.floor(rng() * (GD - 2));
      if (!walkable(i, j)) continue;
      const c = cellCenter(i, j);
      walkTo(a, c.x, c.z, 'wander', () => {
        setState(a, 'wander', rand(rng, 2, 3.2));
        if (rng() < 0.5) say(a, pick(rng, SAY.wander), 'say', 2);
      });
      return;
    }
    setState(a, 'idle', 1);
  }

  function decide(a) {
    if (sim.meeting.phase !== 'none') return;
    if (a.lockedBy >= 0) { setState(a, 'idle', 0.8); return; } // someone is coming over to chat
    const w = { ...ROLE_W[a.role] };
    for (const k of Object.keys(w)) {
      if (sim.time - (a.cool[k] !== undefined ? a.cool[k] : -999) < COOLDOWN[k]) w[k] = 0;
    }
    if (stations.coffee.heldBy >= 0) w.coffee = 0;
    if (stations.whiteboard.heldBy >= 0) w.whiteboard = 0;
    if (freeShelfSpot() < 0) w.read = 0;
    const anyChat = agents.some((b) => b.id !== a.id && b.lockedBy < 0 && b.partner < 0 &&
      (b.state === 'work' || b.state === 'idle' || b.state === 'wander'));
    if (!anyChat) w.chat = 0;
    let total = 0;
    for (const k of Object.keys(w)) total += w[k];
    if (total <= 0) { setState(a, 'idle', 1.2); return; }
    let r = rng() * total;
    let choice = 'work';
    for (const k of Object.keys(w)) { r -= w[k]; if (r <= 0) { choice = k; break; } }
    a.cool[choice] = sim.time;
    ({ work: startWork, coffee: startCoffee, whiteboard: startWhiteboard, read: startRead, chat: startChat, wander: startWander })[choice](a);
  }

  // ------------------------------------------------ meetings

  const inMission = (a) => a.state === 'mission' || (a.state === 'walk' && a.headedTo === 'mission');

  function startMeeting() {
    sim.meeting.phase = 'announce';
    sim.meeting.t = 0;
    emit('📣 Standup! Everyone to the meeting table');
    for (const a of agents) {
      if (inMission(a)) continue; // real work beats standup
      interrupt(a);
      const seat = LAYOUT.meeting.seats[a.id];
      walkTo(a, seat.x, seat.z, 'meeting', () => {
        a.x = seat.x; a.z = seat.z; a.sitting = true;
        face(a, seat.fx, seat.fz);
        setState(a, 'meetingWait', 9999);
      });
    }
  }

  function meetingTick(dt) {
    const m = sim.meeting;
    if (m.phase === 'none') {
      if (sim.time >= nextMeetingT) startMeeting();
      return;
    }
    m.t += dt;
    if (m.phase === 'announce') {
      const expected = agents.filter((a) => !inMission(a));
      const allSeated = expected.length > 0 && expected.every((a) => a.state === 'meetingWait');
      if (allSeated || m.t > 16) {
        const attendees = agents.filter((a) => a.state === 'meetingWait');
        if (attendees.length === 0) {
          m.phase = 'none';
          nextMeetingT = sim.time + rand(rng, 60, 90);
          return;
        }
        m.phase = 'active'; m.t = 0;
        m.presenter = attendees[Math.floor(rng() * attendees.length)].id;
        const p = agents[m.presenter];
        p.sitting = false;
        for (const a of agents) { if (a.state === 'meetingWait') setState(a, 'meeting', 9999); }
        say(p, SAY.meetingHost[0], 'say', 2.4);
      }
    } else if (m.phase === 'active') {
      const p = agents[m.presenter];
      if (p.state === 'meeting') {
        const lineIdx = 1 + Math.floor(m.t / 3.2);
        if (!p.bubble && m.t % 3.2 > 0.6 && lineIdx < SAY.meetingHost.length) {
          say(p, SAY.meetingHost[lineIdx], 'say', 2.4);
        }
      }
      for (const a of agents) {
        if (a.id !== m.presenter && a.state === 'meeting' && !a.bubble && rng() < dt * 0.12) {
          say(a, pick(rng, SAY.meetingNod), 'say', 1.6);
        }
      }
      if (m.t > 17) {
        m.phase = 'none';
        nextMeetingT = sim.time + rand(rng, 120, 180);
        emit('✅ Standup done, back to work');
        for (const a of agents) { if (!inMission(a)) toIdle(a, rand(rng, 0.3, 1.6)); }
      }
    }
  }

  // ------------------------------------------------ per-state tick

  function bubbleFromPool(a, poolName) {
    if (a.stateT >= a.nextBubbleT && !a.bubble) {
      const think = poolName === 'work' && rng() < 0.35;
      say(a, pick(rng, think ? SAY.workThink : SAY[poolName]), think ? 'think' : 'say', think ? 2.0 : 2.4);
      a.nextBubbleT = a.stateT + rand(rng, 3.4, 6);
    }
  }

  function stepAgent(a, dt) {
    a.stateT += dt;
    if (a.bubble) {
      a.bubble.age += dt;
      if (a.bubble.age >= a.bubble.dur) a.bubble = null;
    }

    switch (a.state) {
      case 'walk': {
        if (!a.path) { setState(a, 'idle', 0.5); break; }
        const wp = a.path[a.pathI];
        const dx = wp.x - a.x, dz = wp.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.14) {
          a.pathI++;
          a.lastWpD = Infinity;
          if (a.pathI >= a.path.length) {
            a.path = null;
            const cb = a.onArrive; a.onArrive = null; a.headedTo = null;
            if (cb) cb();
          }
          break;
        }
        const dirX = dx / d, dirZ = dz / d;
        const cur = cellOf(a.x, a.z);
        // standing on furniture (a seat we just left): walk straight out, no steering
        const escaping = !walkable(cur.i, cur.j);
        let mx = dirX, mz = dirZ, slow = 1;
        if (!escaping) {
          // steer around nearby agents; slow down when someone is right ahead,
          // and bias to the right so two walkers slide past each other
          let ax = 0, az = 0;
          for (const b of agents) {
            if (b === a || b.sitting) continue;
            const ox = a.x - b.x, oz = a.z - b.z;
            const od = Math.hypot(ox, oz);
            if (od > 0.62 || od < 1e-5) continue;
            const w = (0.62 - od) / 0.62;
            ax += (ox / od) * w * 1.3;
            az += (oz / od) * w * 1.3;
            const ahead = (-ox * dirX - oz * dirZ) / od;
            if (ahead > 0.55) {
              ax += dirZ * w * 0.9;
              az += -dirX * w * 0.9;
              if (od < 0.42) slow = 0.4;
            }
          }
          // cap steering below forward thrust so a walker can always creep
          // past a stationary blocker instead of hovering in equilibrium
          const al = Math.hypot(ax, az);
          if (al > 0.85) { ax *= 0.85 / al; az *= 0.85 / al; }
          mx = dirX + ax; mz = dirZ + az;
          const ml = Math.hypot(mx, mz) || 1;
          mx /= ml; mz /= ml;
        }
        const step = Math.min(WALK_SPEED * slow * dt, d);
        let nx = a.x + mx * step, nz = a.z + mz * step;
        if (!escaping) {
          const c = cellOf(nx, nz);
          if (!walkable(c.i, c.j)) {
            // steering would push off the validated path: fall back to the plain
            // path direction, which A* and LOS smoothing already cleared (a tiny
            // graze into the inflated margin around furniture is fine and is
            // exactly what that margin exists for)
            nx = a.x + dirX * step; nz = a.z + dirZ * step;
          }
        }
        a.walkPhase += Math.hypot(nx - a.x, nz - a.z) * 5.2;
        a.x = nx; a.z = nz;
        a.dirX = mx; a.dirZ = mz;
        // stall watchdog: require real progress (5cm) toward the waypoint,
        // otherwise we are frozen or orbiting a blocker: skip ahead or replan
        if (d < a.lastWpD - 0.05) { a.lastWpD = d; a.stallT = 0; }
        else a.stallT += dt;
        if (a.stallT > 0.9) {
          a.stallT = 0; a.lastWpD = Infinity;
          const next = a.path[a.pathI + 1];
          if (next && losClear(a.x, a.z, next.x, next.z)) {
            a.pathI++;
          } else {
            const dest = a.path[a.path.length - 1];
            const p2 = findPath(a.x, a.z, dest.x, dest.z);
            if (p2 && p2.length) { a.path = p2; a.pathI = 0; }
            else {
              a.path = null;
              const cb = a.onArrive; a.onArrive = null; a.headedTo = null;
              if (cb) cb();
            }
          }
        }
        break;
      }
      case 'idle':
        if (a.stateT >= a.dur) decide(a);
        break;
      case 'work':
        bubbleFromPool(a, 'work');
        if (a.stateT >= a.dur) {
          if (rng() < 0.18) {
            a.sitting = false;
            setState(a, 'celebrate', 2.2);
            say(a, pick(rng, SAY.celebrate), 'say', 2.2);
            emit(`🎉 ${a.name} shipped a feature!`);
          } else toIdle(a);
        }
        break;
      case 'celebrate':
        if (a.stateT >= a.dur) toIdle(a);
        break;
      case 'coffee_brew':
        if (a.stateT >= a.dur) {
          a.carrying = 'cup';
          setState(a, 'coffee_sip', rand(rng, 5, 8));
        }
        break;
      case 'coffee_sip':
        bubbleFromPool(a, 'coffee');
        if (a.stateT >= a.dur) toIdle(a);
        break;
      case 'whiteboard':
        bubbleFromPool(a, 'whiteboard');
        sim.whiteboard.progress += dt * 0.02;
        if (sim.whiteboard.progress >= 1) {
          sim.whiteboard.progress = 1;
          sim.whiteboard.erasing = true;
          setState(a, 'erase', 2.6);
        } else if (a.stateT >= a.dur) toIdle(a);
        break;
      case 'erase':
        sim.whiteboard.progress = Math.max(0, sim.whiteboard.progress - dt / 2.4);
        if (a.stateT >= a.dur) {
          sim.whiteboard.progress = 0;
          sim.whiteboard.erasing = false;
          emit(`🧽 ${a.name} erased the whiteboard`);
          toIdle(a);
        }
        break;
      case 'pickbook':
        if (a.stateT >= a.dur) afterPickbook(a);
        break;
      case 'read':
        bubbleFromPool(a, 'read');
        if (a.stateT >= a.dur) finishRead(a);
        break;
      case 'shelve':
        if (a.stateT >= a.dur) {
          emit(`📚 ${a.name} returned the book`);
          toIdle(a);
        }
        break;
      case 'chat': {
        if (a.chatLead && a.chatScript) {
          a.chatT += dt;
          const li = Math.floor(a.chatT / 2.4);
          if (li > a.chatLine - 1 && li < a.chatScript.length) {
            a.chatLine = li + 1;
            const speaker = li % 2 === 0 ? a : agents[a.partner];
            if (speaker) say(speaker, a.chatScript[li], 'say', 2.1);
          }
        }
        if (a.stateT >= a.dur) {
          a.cool.chat = sim.time;
          toIdle(a); // clears both sides via clearChat
        }
        break;
      }
      case 'wander':
        if (a.stateT >= a.dur) decide(a);
        break;
      case 'mission': // real external work; the server ends it via sim.endMission
      case 'meetingWait':
      case 'meeting':
        break;
      default:
        if (a.stateT >= a.dur) decide(a);
    }
  }

  // safety sweep: a station held by an agent that is neither using it nor
  // walking toward it gets freed (belt and braces against reservation leaks)
  let sweepT = 0;
  function sweep(dt) {
    sweepT += dt;
    if (sweepT < 2) return;
    sweepT = 0;
    const usingCoffee = (a) => a.headedTo === 'coffee' || a.state === 'coffee_brew' || a.state === 'coffee_sip';
    const usingWb = (a) => a.headedTo === 'whiteboard' || a.state === 'whiteboard' || a.state === 'erase';
    const usingRead = (a) => a.headedTo === 'read' || ['pickbook', 'read', 'shelve'].includes(a.state);
    if (stations.coffee.heldBy >= 0 && !usingCoffee(agents[stations.coffee.heldBy])) stations.coffee.heldBy = -1;
    if (stations.whiteboard.heldBy >= 0 && !usingWb(agents[stations.whiteboard.heldBy])) stations.whiteboard.heldBy = -1;
    for (const s of stations.shelf) if (s.heldBy >= 0 && !usingRead(agents[s.heldBy])) s.heldBy = -1;
    for (const s of stations.lounge) if (s.heldBy >= 0 && !usingRead(agents[s.heldBy])) s.heldBy = -1;
  }

  // gentle separation so agents never stand inside each other; seated agents
  // and busy station users are immovable, only loose agents get nudged
  const nudgeable = (x) => !x.sitting &&
    (x.state === 'idle' || x.state === 'wander' || x.state === 'walk' || x.state === 'celebrate');
  function tryNudge(ag, ddx, ddz) {
    const X = ag.x + ddx, Z = ag.z + ddz;
    const c = cellOf(X, Z);
    if (walkable(c.i, c.j)) { ag.x = X; ag.z = Z; }
  }
  function separate(dt) {
    for (let i = 0; i < agents.length; i++) {
      for (let j = i + 1; j < agents.length; j++) {
        const A = agents[i], B = agents[j];
        if (A.partner === B.id) continue; // chat pairs stand close on purpose
        const mA = nudgeable(A), mB = nudgeable(B);
        if (!mA && !mB) continue;
        let ox = B.x - A.x, oz = B.z - A.z;
        let od = Math.hypot(ox, oz);
        if (od >= 0.4) continue;
        if (od < 1e-4) { ox = 0.01; oz = 0.013 * (i + 1); od = Math.hypot(ox, oz); }
        const corr = (0.4 - od) * Math.min(1, 10 * dt);
        const ux = ox / od, uz = oz / od;
        const share = mA && mB ? 0.5 : 1;
        if (mA) tryNudge(A, -ux * corr * share, -uz * corr * share);
        if (mB) tryNudge(B, ux * corr * share, uz * corr * share);
      }
    }
  }

  function step(dt) {
    sim.time += dt;
    meetingTick(dt);
    for (const a of agents) stepAgent(a, dt);
    separate(dt);
    sim.machineActive = agents.some((a) => a.state === 'coffee_brew');
    sweep(dt);
  }

  sim.advance = (dt) => {
    acc += Math.max(0, Math.min(dt, 30));
    let n = 0;
    while (acc >= STEP && n < 4000) { step(STEP); acc -= STEP; n++; }
  };

  sim.takeEvents = () => {
    const out = sim.events.slice();
    sim.events.length = 0;
    return out;
  };

  sim.clockText = () => {
    const mins = Math.floor(sim.time);
    const h = 9 + Math.floor(mins / 60) % 10;
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  sim.deskActive = (i) => agents[i].state === 'work' || agents[i].state === 'mission';

  // ---------------------------------------------- real missions (server-driven)

  sim.startMission = (id) => {
    const a = agents[id];
    if (!a || a.state === 'mission') return;
    interrupt(a);
    const desk = DESKS[a.deskId];
    walkTo(a, desk.chair.x, desk.chair.z, 'mission', () => {
      a.x = desk.chair.x; a.z = desk.chair.z;
      a.sitting = true; face(a, 0, desk.faceZ);
      setState(a, 'mission', 1e9);
    });
    emit(`🛰️ ${a.name} picked up a real mission`);
  };

  sim.endMission = (id, ok = true) => {
    const a = agents[id];
    if (!a || !inMission(a)) return;
    a.path = null; a.onArrive = null; a.headedTo = null; a.sitting = false;
    releaseStations(a);
    if (ok) {
      setState(a, 'celebrate', 2.4);
      say(a, 'mission complete!! ✅', 'say', 2.4);
      emit(`✅ ${a.name} completed the mission`);
    } else {
      setState(a, 'idle', 1.2);
      say(a, 'mission failed 😞', 'say', 2.4);
      emit(`❌ ${a.name} could not finish the mission`);
    }
  };

  sim.missionSay = (id, text) => {
    const a = agents[id];
    if (a) say(a, text, 'say', 3);
  };

  // validate that every station standing spot is reachable
  const spots = [
    ...DESKS.map((d) => d.chair), LAYOUT.coffeeSpot, LAYOUT.wbSpot,
    ...LAYOUT.shelfSpots, ...LAYOUT.meeting.seats,
    ...LAYOUT.lounge.seats.map((s) => s.approach),
  ];
  for (const s of spots) {
    const c = cellOf(s.x, s.z);
    if (!nearestWalkable(c.i, c.j)) sim.problems.push(`unreachable spot at ${s.x},${s.z}`);
  }

  return sim;
}
