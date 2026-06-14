// Agentic Office server · tests for the Band REST client against a local HTTP server.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage as Req, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BandRest, BandRestError } from '../src/band/rest.ts';

interface Seen {
  method: string;
  url: string;
  apiKey: string | undefined;
  body: unknown;
}

const seen: Seen[] = [];
let meFailuresLeft = 0;

const server = createServer((req: Req, res: ServerResponse) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    seen.push({
      method: req.method ?? '',
      url: req.url ?? '',
      apiKey: req.headers['x-api-key'] as string | undefined,
      body: raw ? JSON.parse(raw) : undefined,
    });
    const json = (obj: unknown, status = 200) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(obj));
    };
    const url = req.url ?? '';
    if (url === '/api/v1/agent/me') {
      if (meFailuresLeft > 0) {
        meFailuresLeft--;
        res.statusCode = 500;
        return res.end('boom');
      }
      return json({ data: { id: 'agent-1', name: 'Nova' } });
    }
    if (url === '/api/v1/agent/chats/r1/messages/next') {
      res.statusCode = 204;
      return res.end();
    }
    if (url === '/api/v1/agent/chats/r2/messages/next') {
      return json({
        data: {
          id: 'm1',
          content: 'hi @Nova',
          sender_id: 's1',
          sender_name: 'Mochi',
          sender_type: 'Agent',
          metadata: { mentions: [{ id: 'agent-1', name: 'Nova' }] },
          inserted_at: '2026-06-13T00:00:00Z',
        },
      });
    }
    if (url.startsWith('/api/v1/agent/peers')) {
      res.statusCode = 400;
      return res.end('bad request');
    }
    if (url === '/api/v1/agent/chats/r1/messages' && req.method === 'POST') {
      return json({ data: { id: 'm-sent' } }, 201);
    }
    if (url === '/api/v1/agent/chats' && req.method === 'POST') {
      return json({ data: { id: 'room-new' } }, 201);
    }
    res.statusCode = 404;
    res.end('not found');
  });
});

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
after(() => server.close());

const rest = (overrides = {}) =>
  new BandRest({ apiKey: 'key-123', baseUrl, baseBackoffMs: 1, ...overrides });

test('sends X-API-Key and unwraps the data envelope', async () => {
  seen.length = 0;
  const me = await rest().me();
  assert.deepEqual(me, { id: 'agent-1', name: 'Nova' });
  assert.equal(seen[0].apiKey, 'key-123');
  assert.equal(seen[0].url, '/api/v1/agent/me');
});

test('204 from messages/next means empty backlog (null)', async () => {
  assert.equal(await rest().nextMessage('r1'), null);
});

test('parses a backlog message into IncomingMessage shape', async () => {
  const msg = await rest().nextMessage('r2');
  assert.ok(msg);
  assert.equal(msg.id, 'm1');
  assert.equal(msg.roomId, 'r2');
  assert.equal(msg.senderName, 'Mochi');
  assert.deepEqual(msg.mentions, [{ id: 'agent-1', name: 'Nova' }]);
});

test('retries 5xx with backoff and then succeeds', async () => {
  seen.length = 0;
  meFailuresLeft = 2;
  const me = await rest().me();
  assert.equal(me.name, 'Nova');
  assert.equal(seen.length, 3, 'two failures plus one success');
});

test('does not retry non-429 4xx and surfaces a typed error', async () => {
  seen.length = 0;
  await assert.rejects(rest().peers(), (err: unknown) => {
    assert.ok(err instanceof BandRestError);
    assert.equal(err.status, 400);
    return true;
  });
  assert.equal(seen.length, 1, '400 must not be retried');
});

test('createChat always wraps in a chat object (the API requires it)', async () => {
  seen.length = 0;
  const room = await rest().createChat();
  assert.equal(room.id, 'room-new');
  assert.deepEqual(seen[0].body, { chat: {} }, 'empty {} is rejected by the API; must send {chat:{}}');

  await rest().createChat('task-9');
  assert.deepEqual(seen[1].body, { chat: { task_id: 'task-9' } });
});

test('send message posts the documented payload', async () => {
  seen.length = 0;
  await rest().sendMessage('r1', '@Mochi go', [{ id: 'mochi-1', name: 'Mochi' }]);
  assert.deepEqual(seen[0].body, {
    message: { content: '@Mochi go', mentions: [{ id: 'mochi-1', name: 'Mochi' }] },
  });
});
