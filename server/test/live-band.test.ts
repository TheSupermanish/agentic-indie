// Agentic Office server · integration tests for the live Band connection,
// run against a local fake platform (REST + Phoenix Channels WS).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveBandConnection } from '../src/band/live.ts';
import type { IncomingMessage } from '../src/band/types.ts';
import { FakeBand, rawMsg } from './fake-band.ts';
import { waitFor } from './util.ts';

const connect = (fake: FakeBand) =>
  new LiveBandConnection({
    name: 'TestCrew',
    creds: { agentId: 'agent-1', apiKey: 'key-1' },
    restUrl: fake.restUrl(),
    wsUrl: fake.wsUrl(),
    baseBackoffMs: 10,
    heartbeatMs: 50,
  });

test('drains the backlog: claim -> handle -> reply -> processed', async () => {
  const fake = new FakeBand();
  await fake.start();
  fake.rooms = ['r1'];
  fake.backlog.set('r1', [rawMsg('m1', 'hello @TestCrew', 'nova-id', 'Nova')]);

  const conn = connect(fake);
  const got: IncomingMessage[] = [];
  await conn.start(async (msg, ctx) => {
    got.push(msg);
    await ctx.send('@Nova done', [{ id: msg.senderId, name: msg.senderName }]);
  });

  await waitFor(() => fake.lifecycle.includes('m1:processed'), 'm1 processed');
  assert.equal(got.length, 1);
  assert.equal(got[0].roomId, 'r1');
  assert.equal(got[0].senderName, 'Nova');
  assert.deepEqual(
    fake.lifecycle.filter((l) => l.startsWith('m1:')),
    ['m1:processing', 'm1:processed'],
    'lifecycle order: claim before processed',
  );
  assert.equal(fake.sent.length, 1);
  assert.equal(fake.sent[0].roomId, 'r1');
  assert.equal(fake.sent[0].message.mentions[0].id, 'nova-id');
  const sentIdx = fake.calls.findIndex((c) => c.path === '/agent/chats/r1/messages' && c.method === 'POST');
  const processedIdx = fake.calls.findIndex((c) => c.path.endsWith('/m1/processed'));
  assert.ok(sentIdx < processedIdx, 'reply must be sent before the message is marked processed');

  await waitFor(
    () => fake.joins.includes('agent_rooms:agent-1') && fake.joins.includes('chat_room:r1'),
    'channel joins',
  );
  await conn.stop();
  await fake.stop();
});

test('handles live message_created frames and room_added recruitment', async () => {
  const fake = new FakeBand();
  await fake.start();
  fake.rooms = ['r1'];

  const conn = connect(fake);
  const got: string[] = [];
  await conn.start(async (msg) => {
    got.push(msg.id);
  });
  await waitFor(() => fake.joins.includes('chat_room:r1'), 'initial room join');

  // a live @mention arrives over the websocket
  fake.push('chat_room:r1', 'message_created', rawMsg('m2', 'ping @TestCrew', 'nova-id', 'Nova'));
  await waitFor(() => fake.lifecycle.includes('m2:processed'), 'm2 processed');
  assert.deepEqual(got, ['m2']);

  // the agent is recruited into a new room; it must join the channel and drain its backlog
  fake.backlog.set('r2', [rawMsg('m3', 'welcome @TestCrew', 'mochi-id', 'Mochi')]);
  fake.push('agent_rooms:agent-1', 'room_added', { room_id: 'r2' });
  await waitFor(() => fake.joins.includes('chat_room:r2'), 'new room join');
  await waitFor(() => fake.lifecycle.includes('m3:processed'), 'm3 processed');
  assert.deepEqual(got, ['m2', 'm3']);

  await conn.stop();
  await fake.stop();
});

test('a throwing handler marks the message failed with the error', async () => {
  const fake = new FakeBand();
  await fake.start();
  fake.rooms = ['r1'];
  fake.backlog.set('r1', [rawMsg('m4', 'doomed @TestCrew', 'nova-id', 'Nova')]);

  const conn = connect(fake);
  await conn.start(async () => {
    throw new Error('llm exploded');
  });
  await waitFor(() => fake.lifecycle.includes('m4:failed'), 'm4 failed');
  const failedCall = fake.calls.find((c) => c.path.endsWith('/m4/failed'));
  assert.match(JSON.stringify(failedCall?.body), /llm exploded/);

  await conn.stop();
  await fake.stop();
});

test('does not double-handle a message seen via both drain and websocket', async () => {
  const fake = new FakeBand();
  await fake.start();
  fake.rooms = ['r1'];
  fake.backlog.set('r1', [rawMsg('m5', 'once @TestCrew', 'nova-id', 'Nova')]);

  const conn = connect(fake);
  let handled = 0;
  await conn.start(async () => {
    handled++;
  });
  await waitFor(() => fake.lifecycle.includes('m5:processed'), 'm5 processed');
  // the platform may still broadcast the same message over the socket
  fake.push('chat_room:r1', 'message_created', rawMsg('m5', 'once @TestCrew', 'nova-id', 'Nova'));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(handled, 1, 'duplicate delivery must be ignored');

  await conn.stop();
  await fake.stop();
});

test('reconnects after a dropped socket, rejoins channels, and re-drains', async () => {
  const fake = new FakeBand();
  await fake.start();
  fake.rooms = ['r1'];

  const conn = connect(fake);
  const got: string[] = [];
  await conn.start(async (msg) => {
    got.push(msg.id);
  });
  await waitFor(() => fake.connections === 1 && fake.joins.includes('chat_room:r1'), 'first connect');

  fake.dropConnections();
  await waitFor(() => fake.connections === 2, 'reconnect');
  await waitFor(
    () => fake.joins.filter((t) => t === 'chat_room:r1').length >= 2,
    'room channel rejoined after reconnect',
  );

  // a message that arrived while we were offline sits in the backlog; the re-drain finds it
  fake.backlog.set('r1', [rawMsg('m6', 'missed you @TestCrew', 'nova-id', 'Nova')]);
  fake.push('agent_rooms:agent-1', 'room_added', { room_id: 'r1' });
  await waitFor(() => got.includes('m6'), 'missed message handled after reconnect');

  await conn.stop();
  await fake.stop();
});
