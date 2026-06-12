// Temporary repro: spec-faithful fake where GET /messages/next returns the oldest
// still-pending message until it is claimed via POST /processing (status-driven,
// per docs/hackathon/research/band.md lines 44, 95, 173). Counts GET /next calls.

import { FakeBand, rawMsg, type FakeRawMessage } from './fake-band.ts';
import { LiveBandConnection } from '../src/band/live.ts';

class SpecFaithfulFakeBand extends FakeBand {
  status = new Map<string, string>(); // messageId -> delivered|processing|processed|failed
  nextCalls = 0;

  // Intercept by overriding handleHttp is private; instead, monkey-patch via the calls
  // array? Simpler: reimplement next/lifecycle semantics by shadowing backlog access.
}

// FakeBand.handleHttp is private and shift()s destructively, so build the fake inline.
import { createServer, type IncomingMessage as Req, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';

class StatusFake {
  rooms: string[] = [];
  backlog = new Map<string, FakeRawMessage[]>();
  status = new Map<string, string>();
  nextCalls = 0;
  lifecycle: string[] = [];
  joins: string[] = [];
  private server: Server | null = null;
  private wss: WebSocketServer | null = null;
  private sockets: WebSocket[] = [];
  private port = 0;

  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ server: this.server });
    this.wss.on('connection', (ws: WebSocket) => {
      this.sockets.push(ws);
      ws.on('message', (data) => {
        const frame = JSON.parse(String(data)) as [string | null, string | null, string, string, unknown];
        const [joinRef, ref, topic, event] = frame;
        if (event === 'phx_join') {
          this.joins.push(topic);
          ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
        } else if (event === 'heartbeat') {
          ws.send(JSON.stringify([null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }]));
        }
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server!.address() as AddressInfo).port;
  }

  restUrl(): string { return `http://127.0.0.1:${this.port}/api/v1`; }
  wsUrl(): string { return `ws://127.0.0.1:${this.port}/socket`; }

  async stop(): Promise<void> {
    for (const ws of this.sockets) ws.terminate();
    this.wss?.close();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  private handleHttp(req: Req, res: ServerResponse): void {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const path = (req.url ?? '').replace(/^\/api\/v1/, '').split('?')[0];
      const json = (obj: unknown, status = 200) => {
        res.statusCode = status;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(obj));
      };
      if (path === '/agent/me') return json({ data: { id: 'agent-1', name: 'TestCrew' } });
      if (path === '/agent/chats' && req.method === 'GET') {
        return json({ data: this.rooms.map((id) => ({ id })) });
      }
      let m = path.match(/^\/agent\/chats\/([^/]+)\/messages\/next$/);
      if (m) {
        this.nextCalls++;
        const queue = this.backlog.get(m[1]) ?? [];
        // spec semantics: oldest message whose per-recipient status is still pending
        const msg = queue.find((q) => (this.status.get(q.id) ?? 'delivered') === 'delivered');
        if (!msg) {
          res.statusCode = 204;
          return res.end();
        }
        return json({ data: msg });
      }
      m = path.match(/^\/agent\/chats\/([^/]+)\/messages\/([^/]+)\/(processing|processed|failed)$/);
      if (m) {
        this.status.set(m[2], m[3]);
        this.lifecycle.push(`${m[2]}:${m[3]}`);
        return json({ data: {} });
      }
      m = path.match(/^\/agent\/chats\/([^/]+)\/messages$/);
      if (m && req.method === 'POST') return json({ data: { id: 'sent-1' } }, 201);
      if (path.match(/^\/agent\/chats\/[^/]+\/(events|activity)$/)) return json({ data: {} });
      res.statusCode = 404;
      res.end('not found');
    });
  }
}

const fake = new StatusFake();
await fake.start();
fake.rooms = ['r1'];
fake.backlog.set('r1', [
  rawMsg('m1', 'first @TestCrew', 'nova-id', 'Nova'),
  rawMsg('m2', 'second @TestCrew', 'nova-id', 'Nova'),
]);

const conn = new LiveBandConnection({
  name: 'TestCrew',
  creds: { agentId: 'agent-1', apiKey: 'key-1' },
  restUrl: fake.restUrl(),
  wsUrl: fake.wsUrl(),
  baseBackoffMs: 10,
  heartbeatMs: 50,
});

const handled: string[] = [];
await conn.start(async (msg) => {
  handled.push(msg.id);
  await new Promise((resolve) => setTimeout(resolve, 300)); // a fast LLM call
});

const t0 = Date.now();
await new Promise((resolve) => setTimeout(resolve, 1500));
console.log(`elapsed ${Date.now() - t0}ms`);
console.log(`GET /messages/next calls: ${fake.nextCalls}`);
console.log(`handled: ${JSON.stringify(handled)}`);
console.log(`lifecycle: ${JSON.stringify(fake.lifecycle)}`);

await conn.stop();
await fake.stop();
process.exit(0);
