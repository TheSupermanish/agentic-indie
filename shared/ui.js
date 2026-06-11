// Agentic Office · shared HUD (header, roster, activity log, controls).
// Both renderers use this so the chrome around the scene is identical.

export function param(name, dflt = null) {
  const v = new URLSearchParams(location.search).get(name);
  return v === null ? dflt : v;
}

export function initUI({ mode, otherHref, onSpeed, onPause, onAgentClick, onSound }) {
  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `
    <header class="card top">
      <span class="logo">🏢</span>
      <b>Agentic Office</b>
      <span class="badge">${mode}</span>
      <span class="chip" id="hud-clock">09:00</span>
      <nav>
        <a href="${otherHref}">${mode === '3D' ? '2D ver.' : '3D ver.'}</a>
        <a href="../compare.html">compare</a>
        <a href="../index.html">home</a>
      </nav>
    </header>
    <aside class="card roster" id="hud-roster"></aside>
    <div class="log" id="hud-log"></div>
    <div class="card controls">
      <button id="hud-sound" title="voice while following an agent">🔊</button>
      <button id="hud-pause" title="pause / play">⏸</button>
      <button id="hud-speed" title="simulation speed">1×</button>
    </div>
    <div class="chip follow" id="hud-follow" hidden></div>
    <div id="fatal" hidden></div>
  `;
  document.body.appendChild(hud);

  if (param('compact')) document.body.classList.add('compact');

  const $ = (id) => hud.querySelector(id);
  const rosterEl = $('#hud-roster');
  const logEl = $('#hud-log');
  const clockEl = $('#hud-clock');
  const followEl = $('#hud-follow');
  const fatalEl = $('#fatal');

  const showFatal = (msg) => {
    fatalEl.hidden = false;
    fatalEl.textContent = '⚠ ' + msg;
  };
  window.addEventListener('error', (e) => showFatal(e.message || 'script error'));
  window.addEventListener('unhandledrejection', (e) => showFatal(String(e.reason)));

  const speeds = [1, 2, 4, 0.5];
  let speedI = 0;
  let paused = false;
  $('#hud-speed').addEventListener('click', () => {
    speedI = (speedI + 1) % speeds.length;
    $('#hud-speed').textContent = `${speeds[speedI]}×`;
    onSpeed && onSpeed(speeds[speedI]);
  });
  $('#hud-pause').addEventListener('click', () => {
    paused = !paused;
    $('#hud-pause').textContent = paused ? '▶' : '⏸';
    onPause && onPause(paused);
  });
  let soundOn = true;
  $('#hud-sound').addEventListener('click', () => {
    soundOn = !soundOn;
    $('#hud-sound').textContent = soundOn ? '🔊' : '🔇';
    onSound && onSound(soundOn);
  });

  rosterEl.addEventListener('click', (e) => {
    const item = e.target.closest('[data-agent]');
    if (item && onAgentClick) onAgentClick(+item.dataset.agent);
  });

  return {
    setClock(t) { clockEl.textContent = t; },
    roster(items) {
      rosterEl.innerHTML = items.map((it) => `
        <div class="roster-item ${it.active ? 'active' : ''}" data-agent="${it.id}">
          <span class="dot" style="background:${it.color}"></span>
          <span class="rname">${it.name}</span>
          <span class="ract">${it.emoji} ${it.label}</span>
        </div>`).join('');
    },
    log(text) {
      const div = document.createElement('div');
      div.className = 'log-entry';
      div.textContent = text;
      logEl.appendChild(div);
      while (logEl.children.length > 8) logEl.removeChild(logEl.firstChild);
      [...logEl.children].forEach((c, i, all) => {
        c.style.opacity = String(0.45 + 0.55 * ((i + 1) / all.length));
      });
    },
    setFollow(text) {
      followEl.hidden = !text;
      if (text) followEl.textContent = text;
    },
    hideSound() { $('#hud-sound').style.display = 'none'; },
    showFatal,
  };
}
