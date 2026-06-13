// Agentic Office · indie crew client (browser side).
// The whiteboard opens a live kanban board; each card links to its Band mission
// room with a chat panel; the ask bar is rerouted to the crew when it is running.
// Band traffic also choreographs the office: agents sit down to work, their
// messages stream across their monitors, and they speak their handoffs.

import { missionScreens } from './mission.js';

const COLUMNS = [
  ['inbox', '📥 Inbox'],
  ['planned', '🗓 Planned'],
  ['in_progress', '🔨 In progress'],
  ['review', '🔍 Review'],
  ['done', '✅ Done'],
];

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const trunc = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

export async function initCrew(sim, ui) {
  let state;
  try {
    const res = await fetch('/api/crew/state');
    if (!res.ok) return null;
    state = await res.json();
  } catch {
    return null;
  }
  const officeIdByName = new Map(state.roster.map((m) => [m.name, m.officeAgentId]));

  // ------------------------------------------------------------- overlay DOM
  const overlay = document.createElement('div');
  overlay.className = 'kanban-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="kanban card">
      <div class="kanban-head">
        <b>📋 Office Whiteboard · missions</b>
        <span class="badge">band: ${esc(state.bandMode)} · llm: ${esc(state.llmMode)}</span>
        <form id="kb-newmission"><input type="text" placeholder="Give the crew a mission…" maxlength="500" autocomplete="off" /><button type="submit">Start</button></form>
        <button id="kb-close" type="button" title="close">✕</button>
      </div>
      <div class="kanban-cols" id="kb-cols"></div>
      <div class="kanban-chat" id="kb-chat" hidden>
        <div class="kanban-chat-head"><b id="kb-chat-title">Mission chat</b><button id="kb-chat-close" type="button">✕</button></div>
        <div class="kanban-chat-log" id="kb-chat-log"></div>
        <form id="kb-chat-form"><input type="text" placeholder="Message the crew (relayed via Frontdesk)…" maxlength="500" autocomplete="off" /><button type="submit">Send</button></form>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const $ = (id) => overlay.querySelector(id);

  let cards = [];
  let openRoom = null;

  const renderBoard = () => {
    $('#kb-cols').innerHTML = COLUMNS.map(([key, label]) => {
      const items = cards.filter((c) => c.column === key);
      return `
        <div class="kanban-col" data-col="${key}">
          <div class="kanban-col-head">${label} <span class="kanban-count">${items.length}</span></div>
          ${items
            .map(
              (c) => `
            <div class="kanban-card ${c.roomId ? 'has-room' : ''}" draggable="true" data-id="${esc(c.id)}" data-room="${esc(c.roomId ?? '')}" data-title="${esc(c.title)}">
              <div class="kanban-card-title">${esc(c.title)}</div>
              <div class="kanban-card-meta">${c.assignee ? `<span class="chip">👤 ${esc(c.assignee)}</span>` : ''}${c.note ? `<span class="kanban-note">${esc(trunc(c.note, 60))}</span>` : ''}</div>
            </div>`,
            )
            .join('')}
        </div>`;
    }).join('');
  };

  // Trello-style drag and drop: drag a card to another column to move it.
  // The move is persisted server-side and re-broadcast over SSE to every client.
  let draggingId = null;
  const cols = $('#kb-cols');
  cols.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.kanban-card');
    if (!card) return;
    draggingId = card.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  cols.addEventListener('dragend', () => {
    cols.querySelectorAll('.dragging').forEach((c) => c.classList.remove('dragging'));
    cols.querySelectorAll('.kanban-col.drop').forEach((c) => c.classList.remove('drop'));
    draggingId = null;
  });
  cols.addEventListener('dragover', (e) => {
    if (!draggingId) return;
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    cols.querySelectorAll('.kanban-col.drop').forEach((c) => { if (c !== col) c.classList.remove('drop'); });
    col.classList.add('drop');
  });
  cols.addEventListener('drop', async (e) => {
    const col = e.target.closest('.kanban-col');
    const id = draggingId;
    if (!col || !id) return;
    e.preventDefault();
    col.classList.remove('drop');
    const column = col.dataset.col;
    // optimistic: move locally now, the SSE kanban:update will reconcile
    const card = cards.find((c) => c.id === id);
    if (card && card.column !== column) { card.column = column; renderBoard(); }
    await fetch(`/api/kanban/${encodeURIComponent(id)}/move`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ column }),
    }).catch(() => {});
  });

  const appendChatLine = (entry) => {
    const log = $('#kb-chat-log');
    const div = document.createElement('div');
    div.className = `chat-line ${entry.kind === 'event' ? 'chat-event' : ''}`;
    div.innerHTML =
      entry.kind === 'event'
        ? `<i>${esc(entry.senderName)} · ${esc(entry.messageType)}: ${esc(trunc(entry.content, 160))}</i>`
        : `<b>${esc(entry.senderName)}</b> ${esc(entry.content)}`;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  };

  const openChat = async (roomId, title) => {
    openRoom = roomId;
    $('#kb-chat').hidden = false;
    $('#kb-chat-title').textContent = trunc(title, 60);
    $('#kb-chat-log').innerHTML = '';
    try {
      const res = await fetch(`/api/crew/room/${encodeURIComponent(roomId)}/log`);
      const data = await res.json();
      for (const entry of data.entries ?? []) {
        if (entry.direction === 'out' || entry.senderType === 'User') appendChatLine(entry);
      }
    } catch {
      appendChatLine({ kind: 'event', senderName: 'office', messageType: 'error', content: 'could not load the room log' });
    }
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.hidden = true;
    const card = e.target.closest('.kanban-card');
    if (card?.dataset.room) openChat(card.dataset.room, card.dataset.title);
  });
  $('#kb-close').addEventListener('click', () => { overlay.hidden = true; });
  $('#kb-chat-close').addEventListener('click', () => { $('#kb-chat').hidden = true; openRoom = null; });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.hidden = true; });

  const startMission = async (text) => {
    const res = await fetch('/api/crew/mission', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (res.ok) ui.log(`📋 Mission for the crew: ${trunc(text, 60)}`);
    else ui.log(`⚠️ Mission rejected (HTTP ${res.status})`);
  };

  $('#kb-newmission').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.target.querySelector('input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    startMission(text);
  });

  $('#kb-chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!openRoom) return;
    const input = e.target.querySelector('input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    await fetch(`/api/crew/room/${encodeURIComponent(openRoom)}/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  });

  // the ask bar now talks to the crew (capture beats mission.js's own handler)
  document.addEventListener(
    'submit',
    (e) => {
      if (!e.target.classList?.contains('askbar')) return;
      e.preventDefault();
      e.stopPropagation();
      const input = e.target.querySelector('input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      startMission(text);
    },
    true,
  );

  // ------------------------------------------------------------- bookshelf (knowledge base)
  const shelf = document.createElement('div');
  shelf.className = 'kanban-overlay';
  shelf.hidden = true;
  shelf.innerHTML = `
    <div class="kanban card shelf">
      <div class="kanban-head">
        <b>📚 Bookshelf · team knowledge</b>
        <span class="badge" id="shelf-count"></span>
        <form id="shelf-search"><input type="text" placeholder="Search the shelf (semantic when live)…" maxlength="200" autocomplete="off" /><button type="submit">Search</button></form>
        <button id="shelf-close" type="button" title="close">✕</button>
      </div>
      <div class="shelf-list" id="shelf-list"></div>
    </div>`;
  document.body.appendChild(shelf);
  const $$ = (id) => shelf.querySelector(id);

  const renderShelf = (entries) => {
    $$('#shelf-count').textContent = `${entries.length} shown`;
    $$('#shelf-list').innerHTML = entries.length
      ? entries
          .map(
            (m) => `
        <div class="shelf-item">
          <div class="shelf-item-head">
            <b>${esc(m.title)}</b>
            <span class="chip">👤 ${esc(m.agent)}</span>
            ${typeof m.score === 'number' ? `<span class="chip">≈ ${m.score.toFixed(2)}</span>` : ''}
            <span class="shelf-date">${esc((m.createdAt ?? '').slice(0, 10))}</span>
          </div>
          <div class="shelf-item-body">${esc(trunc(m.content, 360))}</div>
          ${m.tags?.length ? `<div class="kanban-card-meta">${m.tags.map((t) => `<span class="chip">#${esc(t)}</span>`).join('')}</div>` : ''}
        </div>`,
          )
          .join('')
      : '<div class="shelf-empty">The shelf is empty. Finished missions leave knowledge behind.</div>';
  };

  const loadShelf = async (q = '') => {
    try {
      const res = await fetch(`/api/kb${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      renderShelf((await res.json()).entries ?? []);
    } catch {
      renderShelf([]);
    }
  };

  shelf.addEventListener('click', (e) => {
    if (e.target === shelf) shelf.hidden = true;
  });
  $$('#shelf-close').addEventListener('click', () => { shelf.hidden = true; });
  $$('#shelf-search').addEventListener('submit', (e) => {
    e.preventDefault();
    loadShelf(e.target.querySelector('input').value.trim());
  });

  // ------------------------------------------------------------- filing cabinet (business files)
  const cabinet = document.createElement('div');
  cabinet.className = 'kanban-overlay';
  cabinet.hidden = true;
  cabinet.innerHTML = `
    <div class="kanban card shelf">
      <div class="kanban-head">
        <b>🗄 Filing cabinet · business files</b>
        <span class="badge" id="files-count"></span>
        <button id="files-close" type="button" title="close">✕</button>
      </div>
      <div class="files-split">
        <div class="shelf-list" id="files-list"></div>
        <div class="files-preview" id="files-preview" hidden><pre id="files-preview-body"></pre></div>
      </div>
    </div>`;
  document.body.appendChild(cabinet);
  const $f = (id) => cabinet.querySelector(id);

  const renderFiles = (files) => {
    $f('#files-count').textContent = `${files.length} files`;
    $f('#files-list').innerHTML = files.length
      ? files
          .map(
            (f) => `
        <div class="shelf-item files-item" data-room="${esc(f.room)}" data-name="${esc(f.name)}">
          <div class="shelf-item-head">
            <b>📄 ${esc(f.name)}</b>
            <span class="chip">${f.size} B</span>
            <span class="shelf-date">${esc((f.modifiedAt ?? '').slice(0, 16).replace('T', ' '))}</span>
          </div>
          <div class="shelf-item-body">mission room: ${esc(f.room)}</div>
        </div>`,
          )
          .join('')
      : '<div class="shelf-empty">No deliverables yet. Finished missions file their work here.</div>';
  };

  const loadFiles = async () => {
    try {
      const res = await fetch('/api/files');
      renderFiles((await res.json()).files ?? []);
    } catch {
      renderFiles([]);
    }
  };

  cabinet.addEventListener('click', async (e) => {
    if (e.target === cabinet) cabinet.hidden = true;
    const item = e.target.closest('.files-item');
    if (!item) return;
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(item.dataset.room)}/${encodeURIComponent(item.dataset.name)}`);
      $f('#files-preview-body').textContent = await res.text();
      $f('#files-preview').hidden = false;
    } catch {
      $f('#files-preview-body').textContent = '(could not load file)';
      $f('#files-preview').hidden = false;
    }
  });
  $f('#files-close').addEventListener('click', () => { cabinet.hidden = true; });

  // ------------------------------------------------------------- live events
  const es = new EventSource('/api/events');

  es.addEventListener('files:update', (e) => {
    const { file } = JSON.parse(e.data);
    ui.log(`🗄 New file in the cabinet: ${trunc(file.name, 40)}`);
    if (!cabinet.hidden) loadFiles();
  });

  es.addEventListener('kb:update', (e) => {
    const { entry } = JSON.parse(e.data);
    ui.log(`📚 ${entry.agent} shelved: ${trunc(entry.title, 48)}`);
    if (!shelf.hidden) loadShelf($$('#shelf-search input').value.trim());
  });

  es.addEventListener('kanban:update', (e) => {
    cards = JSON.parse(e.data).cards ?? [];
    renderBoard();
  });

  // choreography: which office agents are on stage per mission room
  const onStage = new Map(); // roomId -> Set(officeAgentId)
  const WRAP = 34;
  const screenWrite = (officeId, text) => {
    const clean = text.replace(/@\[\[[^\]]*\]\]\s*/g, '').replace(/[#*`>]/g, '');
    const lines = [];
    for (const para of clean.split('\n')) {
      let t = para.trimEnd();
      while (t.length > WRAP) {
        let cut = t.lastIndexOf(' ', WRAP);
        if (cut < WRAP * 0.5) cut = WRAP;
        lines.push(t.slice(0, cut));
        t = t.slice(cut).trimStart();
      }
      lines.push(t);
    }
    missionScreens.set(officeId, { lines: lines.slice(-9), buf: '' });
  };

  es.addEventListener('crew:traffic', (e) => {
    const t = JSON.parse(e.data);
    if (openRoom === t.roomId && !overlay.hidden) appendChatLine(t);
    if (t.kind !== 'message') return;
    const officeId = officeIdByName.get(t.senderName);
    if (t.direction === 'out' && officeId !== undefined && officeId >= 0) {
      const stage = onStage.get(t.roomId) ?? new Set();
      if (!stage.has(officeId)) {
        stage.add(officeId);
        onStage.set(t.roomId, stage);
        sim.startMission(officeId); // walk to the desk, monitor on
      }
      sim.missionSay(officeId, trunc(t.content.replace(/^@\S+\s*/, ''), 38));
      screenWrite(officeId, t.content);
    }
    ui.log(`💬 ${t.senderName}: ${trunc(t.content, 64)}`);
  });

  es.addEventListener('crew:mission', (e) => {
    const m = JSON.parse(e.data);
    if (m.status === 'running') ui.log(`🚀 Crew mission started: ${trunc(m.text, 56)}`);
    if (m.status === 'done') {
      ui.log(`✅ Crew mission complete: ${trunc(m.text, 56)}`);
      showReport(`✅ Crew mission report`, m.report ?? '(no report)');
    }
    if (m.status === 'error') ui.log(`❌ Crew mission failed: ${trunc(m.error ?? '', 56)}`);
    if (m.status === 'done' || m.status === 'error') {
      for (const officeId of onStage.get(m.roomId) ?? []) {
        sim.endMission(officeId, m.status === 'done');
        setTimeout(() => missionScreens.delete(officeId), 8000);
      }
      onStage.delete(m.roomId);
    }
  });

  // ------------------------------------------------------------- report card
  const report = document.createElement('div');
  report.className = 'result-card card';
  report.hidden = true;
  report.innerHTML = `
    <div class="result-head"><b id="crew-report-title">Crew report</b><button id="crew-report-close" type="button">✕</button></div>
    <pre id="crew-report-body"></pre>`;
  document.body.appendChild(report);
  report.querySelector('#crew-report-close').addEventListener('click', () => { report.hidden = true; });
  const showReport = (title, body) => {
    report.querySelector('#crew-report-title').textContent = title;
    report.querySelector('#crew-report-body').textContent = body;
    report.hidden = false;
  };

  // initial board
  try {
    const res = await fetch('/api/kanban');
    cards = (await res.json()).cards ?? [];
  } catch {
    cards = [];
  }
  renderBoard();

  // only one panel open at a time
  const panels = [overlay, shelf, cabinet];
  const hideAll = () => panels.forEach((p) => { p.hidden = true; });
  const show = (panel) => { hideAll(); panel.hidden = false; };
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hideAll(); });

  return {
    openKanban() {
      show(overlay);
      renderBoard();
    },
    openShelf() {
      show(shelf);
      loadShelf();
    },
    openFiles() {
      show(cabinet);
      loadFiles();
    },
  };
}
