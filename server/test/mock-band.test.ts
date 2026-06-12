// Agentic Office server · tests for the in-process Band mock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockBandHub } from '../src/band/mock.ts';
import type { IncomingMessage, TrafficEntry } from '../src/band/types.ts';
import { flush, waitFor } from './util.ts';

test('routes only to mentioned agents and tracks the delivery lifecycle', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  const byte = hub.register({ name: 'Byte' });

  const got: Record<string, IncomingMessage[]> = { nova: [], mochi: [], byte: [] };
  await nova.start(async (msg) => {
    got.nova.push(msg);
  });
  await mochi.start(async (msg, ctx) => {
    got.mochi.push(msg);
    await ctx.send('@Nova research done', [{ id: nova.agentId, name: 'Nova' }]);
  });
  await byte.start(async (msg) => {
    got.byte.push(msg);
  });

  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.addParticipant(room.id, byte.agentId);
  await nova.sendMessage(room.id, '@Mochi research cats', [{ id: mochi.agentId, name: 'Mochi' }]);
  await waitFor(() => got.nova.length === 1, 'reply to reach Nova');

  assert.equal(got.mochi.length, 1);
  assert.equal(got.mochi[0].content, '@Mochi research cats');
  assert.equal(got.byte.length, 0, 'unmentioned agents must not receive the message');
  assert.equal(got.nova[0].content, '@Nova research done');

  const transcript = hub.transcript(room.id);
  assert.equal(transcript.length, 2);
  assert.equal(hub.deliveryStatus(transcript[0].id)[mochi.agentId], 'processed');
  assert.equal(hub.deliveryStatus(transcript[1].id)[nova.agentId], 'processed');
  // room title comes from the first message, like live
  assert.equal((await nova.listRooms())[0].title, '@Mochi research cats');
});

test('enforces participant and mention rules like the live platform', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  const byte = hub.register({ name: 'Byte' });
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);

  await assert.rejects(
    nova.sendMessage(room.id, '@Byte hello', [{ id: byte.agentId }]),
    /not a participant/,
    'mentioning a non-participant must fail',
  );
  await assert.rejects(
    nova.sendMessage(room.id, 'note to self', [{ id: nova.agentId }]),
    /mention themselves/,
    'self-mention must fail',
  );
  await assert.rejects(
    byte.sendMessage(room.id, '@Nova hi', [{ id: nova.agentId }]),
    /not a participant/,
    'non-participant senders must fail',
  );
  await assert.rejects(byte.postEvent(room.id, { content: 'x', messageType: 'thought' }), /not a participant/);
  await assert.rejects(
    byte.addParticipant(room.id, byte.agentId),
    /not a participant/,
    'only participants can recruit',
  );
});

test('messages delivered before start() are processed once the handler attaches', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.sendMessage(room.id, '@Mochi backlog item', [{ id: mochi.agentId }]);
  await flush();

  const got: string[] = [];
  await mochi.start(async (msg) => {
    got.push(msg.content);
  });
  await waitFor(() => got.length === 1, 'backlog message to be processed');
  assert.equal(got[0], '@Mochi backlog item');
});

test('a throwing handler marks the delivery failed', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  await mochi.start(async () => {
    throw new Error('llm exploded');
  });
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.sendMessage(room.id, '@Mochi do it', [{ id: mochi.agentId }]);
  const msgId = hub.transcript(room.id)[0].id;
  await waitFor(() => hub.deliveryStatus(msgId)[mochi.agentId] === 'failed', 'failed status');
});

test('lookupPeers excludes self and honors notInChat', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova', description: 'role=coordinator team=agentic-indie' });
  const mochi = hub.register({ name: 'Mochi', description: 'role=researcher team=agentic-indie' });
  const byte = hub.register({ name: 'Byte', description: 'role=engineer team=agentic-indie' });

  const all = await nova.lookupPeers();
  assert.deepEqual(all.map((p) => p.name).sort(), ['Byte', 'Mochi']);
  assert.match(all.find((p) => p.name === 'Mochi')!.description ?? '', /role=researcher/);

  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  const outside = await nova.lookupPeers(room.id);
  assert.deepEqual(outside.map((p) => p.name), ['Byte']);
  void byte;
});

test('events land in the audit trail but are never delivered to agents', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  let delivered = 0;
  await mochi.start(async () => {
    delivered++;
  });
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.postEvent(room.id, { content: 'planning the mission', messageType: 'thought', metadata: { step: 1 } });
  await flush();

  const transcript = hub.transcript(room.id);
  assert.equal(transcript.length, 1);
  assert.equal(transcript[0].kind, 'event');
  assert.equal(transcript[0].messageType, 'thought');
  assert.equal(delivered, 0);
});

test('getContext returns own messages plus messages mentioning me, oldest first', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  const byte = hub.register({ name: 'Byte' });
  await mochi.start(async () => {});
  await byte.start(async () => {});
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.addParticipant(room.id, byte.agentId);
  await nova.sendMessage(room.id, '@Mochi first', [{ id: mochi.agentId }]);
  await nova.sendMessage(room.id, '@Byte second', [{ id: byte.agentId }]);
  await flush();

  const ctx = await mochi.getContext(room.id);
  assert.deepEqual(
    ctx.map((m) => m.content),
    ['@Mochi first'],
    'messages mentioning only other agents are not in my context',
  );
  const novaCtx = await nova.getContext(room.id);
  assert.deepEqual(novaCtx.map((m) => m.content), ['@Mochi first', '@Byte second']);
});

test('traffic taps observe inbound and outbound entries', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  const taps: TrafficEntry[] = [];
  mochi.onTraffic((t) => taps.push(t));
  await mochi.start(async (_msg, ctx) => {
    await ctx.postEvent({ content: 'thinking', messageType: 'thought' });
    await ctx.send('@Nova ok', [{ id: nova.agentId }]);
  });
  await nova.start(async () => {});
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.sendMessage(room.id, '@Mochi go', [{ id: mochi.agentId }]);
  await waitFor(() => taps.length === 3, 'in + event + out taps');

  assert.deepEqual(
    taps.map((t) => `${t.direction}:${t.kind}`),
    ['in:message', 'out:event', 'out:message'],
  );
  assert.equal(taps[0].senderName, 'Nova');
  assert.equal(taps[2].content, '@Nova ok');
});

test('one agent processes messages strictly one at a time', async () => {
  const hub = new MockBandHub();
  const nova = hub.register({ name: 'Nova' });
  const mochi = hub.register({ name: 'Mochi' });
  let inFlight = 0;
  let maxInFlight = 0;
  let handled = 0;
  await mochi.start(async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await flush(15);
    inFlight--;
    handled++;
  });
  const room = await nova.createRoom();
  await nova.addParticipant(room.id, mochi.agentId);
  await nova.sendMessage(room.id, '@Mochi one', [{ id: mochi.agentId }]);
  await nova.sendMessage(room.id, '@Mochi two', [{ id: mochi.agentId }]);
  await nova.sendMessage(room.id, '@Mochi three', [{ id: mochi.agentId }]);
  await waitFor(() => handled === 3, 'all three handled');
  assert.equal(maxInFlight, 1, 'an agent must never talk over itself');
});
