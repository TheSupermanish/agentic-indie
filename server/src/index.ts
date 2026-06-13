// Agentic Office server · mission control.
// Serves the static office, accepts tasks, runs them through a Gemini CLI
// agent wired to the MongoDB MCP server, and streams live events to the
// office over Server-Sent Events. Zero web framework, one Node process.

import { createServer, type ServerResponse, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { CONFIG, REPO_ROOT, SERVER_DATA_DIR, WORKSPACE_DIR } from './config.ts';
import { connectMongo, memoryCount, mongoReady, recentMemories, recentTasks, recordTask } from './memory.ts';
import { buildMissionPrompt } from './prompt.ts';
import { GeminiRunner } from './gemini-runner.ts';
import { MockRunner } from './mock-runner.ts';
import { CrewRuntime } from './crew/index.ts';
import { setMockPace } from './crew/mock-llm.ts';
import { isKanbanColumn } from './kanban.ts';
import { AGENTS, type MissionRunner, type Task } from './types.ts';

const runner: MissionRunner = CONFIG.runner === 'mock' ? new MockRunner() : new GeminiRunner();

// ---------------------------------------------------------------- SSE

const sseClients = new Set<ServerResponse>();

function broadcast(event: string, data: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(frame);
}

setInterval(() => {
  for (const res of sseClients) res.write(': ping\n\n');
}, 25000).unref();

// ---------------------------------------------------------------- indie crew (Band)

// The Agentic Indie crew coordinates through Band (mock hub by default, app.band.ai
// when BAND_MODE=live). A boot failure (e.g. bad credentials) must not take the
// office down, so the crew is optional at runtime.
let crew: CrewRuntime | null = null;
try {
  crew = new CrewRuntime({
    kanbanFile: join(SERVER_DATA_DIR, 'kanban.json'),
    knowledgeFile: join(SERVER_DATA_DIR, 'knowledge.json'),
    filesRoot: join(WORKSPACE_DIR, 'files'),
  });
  crew.onTraffic((t) => broadcast('crew:traffic', t));
  crew.onMission((m) => broadcast('crew:mission', m));
  crew.kanban.onChange((cards) => broadcast('kanban:update', { cards }));
  crew.knowledge.onSave((entry) => broadcast('kb:update', { entry: { ...entry, embedding: undefined } }));
  crew.files.onSave((file) => broadcast('files:update', { file }));
  // in mock mode missions finish instantly; pace them so cards visibly move
  // through the board, and seed a backlog so the whiteboard is not empty
  if (CONFIG.llmMode !== 'live') setMockPace(2200);
  crew.seedDemoBoard();
  await crew.start();
} catch (err) {
  crew = null;
  console.error(`indie crew disabled: ${err instanceof Error ? err.message : String(err)}`);
}

// ---------------------------------------------------------------- task queue

const queue: Task[] = [];
let running: Task | null = null;
let rrCounter = 0;

const ROLE_HINTS: Array<[RegExp, number]> = [
  [/research|paper|compare|find out|investigate/i, 0], // Mochi
  [/code|bug|implement|refactor|api/i, 1],             // Byte
  [/model|ml|train|embed|llm/i, 2],                    // Pixel
  [/design|ui|ux|logo|layout/i, 3],                    // Tofu
  [/plan|roadmap|schedule|organize|prioritize/i, 4],   // Nova
  [/data|metric|analy|chart|stats/i, 5],               // Beep
];

function pickAgent(text: string): (typeof AGENTS)[number] {
  for (const [re, id] of ROLE_HINTS) if (re.test(text)) return AGENTS[id];
  const a = AGENTS[rrCounter % AGENTS.length];
  rrCounter += 1;
  return a;
}

function enqueueTask(text: string): Task {
  const agent = pickAgent(text);
  const task: Task = {
    id: `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    text,
    status: 'queued',
    agentId: agent.id,
    agentName: agent.name,
    createdAt: new Date().toISOString(),
  };
  queue.push(task);
  void recordTask(task);
  broadcast('task:queued', { id: task.id, text: task.text, agentId: task.agentId, agentName: task.agentName });
  void pump();
  return task;
}

async function pump(): Promise<void> {
  if (running || queue.length === 0) return;
  const task = queue.shift()!;
  running = task;
  task.status = 'running';
  void recordTask(task);

  const agent = AGENTS[task.agentId];
  broadcast('task:assigned', { id: task.id, agentId: agent.id, agentName: agent.name, text: task.text });

  const prompt = buildMissionPrompt(agent.name, agent.role, task.text);
  try {
    const result = await runner.run({
      prompt,
      onEvent: (e) => broadcast('task:update', { id: task.id, agentId: agent.id, ...e }),
    });
    task.status = result.ok ? 'done' : 'error';
    task.response = result.response;
    task.error = result.error;
    task.memorySaved = result.memorySaved;
    task.memoryReused = result.memoryReused;
    task.finishedAt = new Date().toISOString();
    void recordTask(task);
    if (result.memorySaved) broadcast('task:memory_saved', { id: task.id, agentId: agent.id });
    broadcast(result.ok ? 'task:done' : 'task:error', {
      id: task.id,
      agentId: agent.id,
      agentName: agent.name,
      response: result.response,
      error: result.error,
      memorySaved: result.memorySaved,
      memoryCount: await memoryCount(),
    });
  } catch (err) {
    task.status = 'error';
    task.error = err instanceof Error ? err.message : String(err);
    task.finishedAt = new Date().toISOString();
    void recordTask(task);
    broadcast('task:error', { id: task.id, agentId: agent.id, agentName: agent.name, error: task.error });
  } finally {
    running = null;
    void pump();
  }
}

// ---------------------------------------------------------------- http helpers

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 100_000) throw new Error('body too large');
  }
  return body;
}

async function serveStatic(res: ServerResponse, urlPath: string): Promise<void> {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith('/')) rel += 'index.html';
  const safe = normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = join(REPO_ROOT, safe);
  if (!file.startsWith(REPO_ROOT)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      // always revalidate: stale CSS/JS after a deploy is worse than the tiny refetch
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
}

// ---------------------------------------------------------------- server

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;

  try {
    if (path === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      broadcastStateTo(res);
      return;
    }

    if (path === '/api/tasks' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}') as { text?: string };
      const text = (body.text ?? '').trim();
      if (!text) return sendJson(res, 400, { error: 'text required' });
      if (text.length > 2000) return sendJson(res, 400, { error: 'task too long' });
      const task = enqueueTask(text);
      return sendJson(res, 202, { id: task.id, agentName: task.agentName });
    }

    if (path === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, {
        runner: runner.name,
        model: CONFIG.geminiModel || 'gemini default',
        mongo: mongoReady(),
        mongoUri: CONFIG.mongoUri.replace(/\/\/[^@]*@/, '//<credentials>@'),
        running: running ? { id: running.id, agentName: running.agentName, text: running.text } : null,
        queued: queue.length,
        memoryCount: await memoryCount(),
        recentTasks: await recentTasks(10),
      });
    }

    if (path === '/api/memories' && req.method === 'GET') {
      return sendJson(res, 200, { memories: await recentMemories(15) });
    }

    if (path === '/api/crew/mission' && req.method === 'POST') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      const body = JSON.parse((await readBody(req)) || '{}') as { text?: string };
      const text = (body.text ?? '').trim();
      if (!text) return sendJson(res, 400, { error: 'text required' });
      if (text.length > 2000) return sendJson(res, 400, { error: 'mission too long' });
      const mission = await crew.startMission(text);
      return sendJson(res, 202, { id: mission.id, roomId: mission.roomId });
    }

    if (path === '/api/crew/state' && req.method === 'GET') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      return sendJson(res, 200, {
        bandMode: CONFIG.bandMode,
        llmMode: CONFIG.llmMode,
        roster: crew.roster(),
        missions: crew.missions().slice(0, 20),
      });
    }

    if (path === '/api/kanban' && req.method === 'GET') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      return sendJson(res, 200, { cards: crew.kanban.list() });
    }

    const kbMove = path.match(/^\/api\/kanban\/([^/]+)\/move$/);
    if (kbMove && req.method === 'POST') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      const body = JSON.parse((await readBody(req)) || '{}') as { column?: string };
      if (!isKanbanColumn(body.column)) return sendJson(res, 400, { error: 'invalid column' });
      try {
        const card = crew.kanban.move({ id: decodeURIComponent(kbMove[1]) }, body.column, 'moved by you');
        return sendJson(res, 200, { card });
      } catch (err) {
        return sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === '/api/kb' && req.method === 'GET') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      const q = (url.searchParams.get('q') ?? '').trim();
      const strip = (e: { embedding?: number[] }) => ({ ...e, embedding: undefined });
      if (q) {
        const hits = await crew.knowledge.search(q, 12);
        return sendJson(res, 200, {
          entries: hits.map((h) => ({ ...strip(h.entry), score: h.score })),
        });
      }
      return sendJson(res, 200, { entries: crew.knowledge.list(50).map(strip) });
    }

    if (path === '/api/files' && req.method === 'GET') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      return sendJson(res, 200, { files: crew.files.list() });
    }

    const fileMatch = path.match(/^\/api\/files\/([^/]+)\/([^/]+)$/);
    if (fileMatch && req.method === 'GET') {
      if (!crew) return sendJson(res, 503, { error: 'indie crew is not running' });
      try {
        const content = crew.files.read(decodeURIComponent(fileMatch[1]), decodeURIComponent(fileMatch[2]));
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end(content);
      } catch {
        return sendJson(res, 404, { error: 'file not found' });
      }
    }

    const roomMatch = path.match(/^\/api\/crew\/room\/([^/]+)\/(log|message)$/);
    if (roomMatch && crew) {
      const roomId = decodeURIComponent(roomMatch[1]);
      if (roomMatch[2] === 'log' && req.method === 'GET') {
        return sendJson(res, 200, { entries: crew.roomLog(roomId) });
      }
      if (roomMatch[2] === 'message' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}') as { text?: string };
        const text = (body.text ?? '').trim();
        if (!text) return sendJson(res, 400, { error: 'text required' });
        if (text.length > 2000) return sendJson(res, 400, { error: 'message too long' });
        const ok = await crew.sendHumanMessage(roomId, text);
        return sendJson(res, ok ? 202 : 404, ok ? { ok: true } : { error: 'room has no Nova to address' });
      }
    }

    if (path.startsWith('/api/')) return sendJson(res, 404, { error: 'unknown endpoint' });

    await serveStatic(res, path);
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

async function broadcastStateTo(res: ServerResponse): Promise<void> {
  const snapshot = {
    runner: runner.name,
    mongo: mongoReady(),
    memoryCount: await memoryCount(),
    running: running ? { id: running.id, agentId: running.agentId, agentName: running.agentName, text: running.text } : null,
  };
  res.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
}

const mongoStatus = await connectMongo();
server.listen(CONFIG.port, () => {
  console.log(`Agentic Office mission control`);
  console.log(`  office:   http://localhost:${CONFIG.port}/`);
  console.log(`  3D:       http://localhost:${CONFIG.port}/3d/`);
  console.log(`  runner:   ${runner.name}${CONFIG.geminiModel ? ` (${CONFIG.geminiModel})` : ''}`);
  console.log(`  crew:     ${crew ? `6 agents + Frontdesk via band=${CONFIG.bandMode} llm=${CONFIG.llmMode}` : 'disabled'}`);
  console.log(`  mongodb:  ${mongoStatus.ok ? 'connected' : `NOT CONNECTED (${mongoStatus.error})`}`);
  if (!mongoStatus.ok) {
    console.log(`  hint: set MONGODB_URI in .env (Atlas mongodb+srv://...) or start local Mongo:`);
    console.log(`        docker run -d --name agentic-office-mongo -p 27017:27017 mongo:8`);
  }
});
