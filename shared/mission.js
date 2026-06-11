// Agentic Office · mission client (browser side).
// Connects the office to mission control over Server-Sent Events: an ask bar
// to submit tasks, live mission events that drive the sim, real streamed
// model output for the renderers to draw on monitors, and a result card.

export const missionScreens = new Map(); // agentId -> { lines: string[], buf: string }

const WRAP = 34;
const MAX_LINES = 9;

function pushText(agentId, text) {
  let s = missionScreens.get(agentId);
  if (!s) { s = { lines: [], buf: '' }; missionScreens.set(agentId, s); }
  s.buf += text;
  const parts = s.buf.split('\n');
  s.buf = parts.pop() ?? '';
  for (const p of parts) wrapInto(s.lines, p);
  if (s.buf.length > WRAP) { wrapInto(s.lines, s.buf); s.buf = ''; }
  while (s.lines.length > MAX_LINES) s.lines.shift();
}

function wrapInto(lines, text) {
  let t = text.replace(/[#*`>]/g, '').trimEnd();
  if (t === '') { lines.push(''); return; }
  while (t.length > WRAP) {
    let cut = t.lastIndexOf(' ', WRAP);
    if (cut < WRAP * 0.5) cut = WRAP;
    lines.push(t.slice(0, cut));
    t = t.slice(cut).trimStart();
  }
  if (t) lines.push(t);
}

export function initMissions(sim, ui) {
  // ---------------------------------------------------------- ask bar
  const bar = document.createElement('form');
  bar.className = 'askbar card';
  bar.innerHTML = `
    <span class="askdot" id="askdot" title="mission control"></span>
    <input id="askinput" type="text" placeholder="Give the office a real task…" maxlength="500" autocomplete="off" />
    <button type="submit">Send</button>
  `;
  document.body.appendChild(bar);
  const input = bar.querySelector('#askinput');
  const dot = bar.querySelector('#askdot');

  // ---------------------------------------------------------- result card
  const card = document.createElement('div');
  card.className = 'result-card card';
  card.hidden = true;
  card.innerHTML = `
    <div class="result-head"><b id="result-title">Mission report</b><button id="result-close" type="button">✕</button></div>
    <pre id="result-body"></pre>
  `;
  document.body.appendChild(card);
  card.querySelector('#result-close').addEventListener('click', () => { card.hidden = true; });
  const showResult = (title, body) => {
    card.querySelector('#result-title').textContent = title;
    card.querySelector('#result-body').textContent = body;
    card.hidden = false;
  };

  bar.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showResult('Could not queue task', err.error ?? `HTTP ${res.status}`);
      }
    } catch {
      showResult('Mission control offline', 'Start it with:\n\n  cd server && npm install && npm start\n\nthen reload this page.');
    }
  });

  // ---------------------------------------------------------- live events
  const name = (id) => sim.agents[id] ? sim.agents[id].name : `agent ${id}`;
  const trunc = (t, n = 64) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
  const es = new EventSource('/api/events');

  es.onopen = () => dot.classList.add('on');
  es.onerror = () => dot.classList.remove('on'); // EventSource auto-reconnects

  es.addEventListener('state', (e) => {
    const s = JSON.parse(e.data);
    if (s.running) {
      sim.startMission(s.running.agentId);
      pushText(s.running.agentId, `(mission in progress: ${s.running.text})\n`);
    }
  });

  es.addEventListener('task:queued', (e) => {
    const d = JSON.parse(e.data);
    ui.log(`📥 Task for ${d.agentName}: ${trunc(d.text)}`);
  });

  es.addEventListener('task:assigned', (e) => {
    const d = JSON.parse(e.data);
    missionScreens.set(d.agentId, { lines: [`mission: ${trunc(d.text, WRAP)}`, ''], buf: '' });
    sim.startMission(d.agentId);
    sim.missionSay(d.agentId, 'on it! 🫡');
  });

  es.addEventListener('task:update', (e) => {
    const d = JSON.parse(e.data);
    if (d.kind === 'text' && d.text) {
      pushText(d.agentId, d.text);
    } else if (d.kind === 'recalled') {
      sim.missionSay(d.agentId, '🔎 checking team memory…');
      pushText(d.agentId, `[tool] ${d.label}\n`);
    } else if (d.kind === 'saved') {
      sim.missionSay(d.agentId, '📚 saving what I learned…');
      pushText(d.agentId, `[tool] ${d.label}\n`);
    } else if (d.kind === 'tool') {
      sim.missionSay(d.agentId, `🔧 ${trunc(d.label ?? 'tool', 26)}`);
      pushText(d.agentId, `[tool] ${d.label}\n`);
    } else if (d.kind === 'warn') {
      ui.log(`⚠️ ${trunc(d.label ?? 'mission warning')}`);
    }
  });

  es.addEventListener('task:memory_saved', (e) => {
    const d = JSON.parse(e.data);
    ui.log(`📚 ${name(d.agentId)} saved a memory to MongoDB`);
  });

  es.addEventListener('task:done', (e) => {
    const d = JSON.parse(e.data);
    sim.endMission(d.agentId, true);
    ui.log(`✅ ${d.agentName} finished the mission${typeof d.memoryCount === 'number' ? ` · ${d.memoryCount} memories on the shelf` : ''}`);
    showResult(`✅ ${d.agentName} · mission report`, d.response || '(empty response)');
    setTimeout(() => missionScreens.delete(d.agentId), 8000);
  });

  es.addEventListener('task:error', (e) => {
    const d = JSON.parse(e.data);
    sim.endMission(d.agentId, false);
    ui.log(`❌ ${d.agentName ?? name(d.agentId)} mission failed`);
    showResult(`❌ ${d.agentName ?? name(d.agentId)} · mission failed`, `${d.error ?? 'unknown error'}${d.response ? `\n\npartial output:\n${d.response}` : ''}`);
    setTimeout(() => missionScreens.delete(d.agentId), 8000);
  });
}
