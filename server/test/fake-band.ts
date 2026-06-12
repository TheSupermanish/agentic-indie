// Agentic Office server · fake Band platform for live-connection tests.
// Serves the Agent REST surface and a Phoenix Channels v2 WebSocket on one port,
// mirroring the protocol in docs/hackathon/research/band.md.

import { createServer, type IncomingMessage as Req, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';

export interface FakeRawMessage {
  id: string;
  content: string;
  sender_id: string;
  sender_name: string;
  sender_type: string;
  message_type: string;
  metadata: { mentions: Array<{ id: string; name?: string }> };
  inserted_at: string;
}

export const rawMsg = (id: string, content: string, senderId: string, senderName: string): FakeRawMessage => ({
  id,
  content,
  sender_id: senderId,
  sender_name: senderName,
  sender_type: 'Agent',
  message_type: 'text',
  metadata: { mentions: [{ id: 'agent-1', name: 'TestCrew' }] },
  inserted_at: '2026-06-13T00:00:00Z',
});

export interface FakeCall {
  method: string;
  path: string;
  body: unknown;
}

export class FakeBand {
  rooms: string[] = [];
  backlog = new Map<string, FakeRawMessage[]>();
  calls: FakeCall[] = [];
  /** `${messageId}:processing|processed|failed` in arrival order */
  lifecycle: string[] = [];
  sent: Array<{ roomId: string; message: { content: string; mentions: Array<{ id: string }> } }> = [];
  joins: string[] = [];
  connections = 0;
  private server: Server | null = null;
  private wss: WebSocketServer | null = null;
  private sockets: WebSocket[] = [];
  private port = 0;

  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ server: this.server });
    this.wss.on('connection', (ws: WebSocket) => {
      this.connections++;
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

  restUrl(): string {
    return `http://127.0.0.1:${this.port}/api/v1`;
  }

  wsUrl(): string {
    return `ws://127.0.0.1:${this.port}/socket`;
  }

  /** Broadcast a server-initiated Phoenix frame to all live sockets. */
  push(topic: string, event: string, payload: unknown): void {
    for (const ws of this.sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify([null, null, topic, event, payload]));
      }
    }
  }

  /** Simulate a platform-side connection loss. */
  dropConnections(): void {
    for (const ws of this.sockets) ws.terminate();
    this.sockets = [];
  }

  async stop(): Promise<void> {
    this.dropConnections();
    this.wss?.close();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  private handleHttp(req: Req, res: ServerResponse): void {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const path = (req.url ?? '').replace(/^\/api\/v1/, '').split('?')[0];
      const body: unknown = raw ? JSON.parse(raw) : undefined;
      this.calls.push({ method: req.method ?? '', path, body });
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
        const queue = this.backlog.get(m[1]) ?? [];
        if (queue.length === 0) {
          res.statusCode = 204;
          return res.end();
        }
        return json({ data: queue.shift() });
      }
      m = path.match(/^\/agent\/chats\/([^/]+)\/messages\/([^/]+)\/(processing|processed|failed)$/);
      if (m) {
        this.lifecycle.push(`${m[2]}:${m[3]}`);
        return json({ data: {} });
      }
      m = path.match(/^\/agent\/chats\/([^/]+)\/messages$/);
      if (m && req.method === 'POST') {
        const parsed = body as { message: { content: string; mentions: Array<{ id: string }> } };
        this.sent.push({ roomId: m[1], message: parsed.message });
        return json({ data: { id: `sent-${this.sent.length}` } }, 201);
      }
      if (path.match(/^\/agent\/chats\/[^/]+\/(events|activity)$/)) return json({ data: {} });
      if (path.match(/^\/agent\/chats\/[^/]+\/participants$/)) return json({ data: [] });
      if (path.match(/^\/agent\/chats\/[^/]+\/context$/)) return json({ data: [] });
      if (path === '/agent/peers') return json({ data: [] });
      res.statusCode = 404;
      res.end('not found');
    });
  }
}
