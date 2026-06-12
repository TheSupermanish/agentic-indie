// Agentic Office server · end-to-end crew tests on the mock hub + scripted LLM.
// A full mission must flow through Band: Frontdesk brief -> Nova plans and
// recruits -> Mochi delivers -> Beep reviews -> Nova reports back to Frontdesk.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockBandHub } from '../src/band/mock.ts';
import type { TrafficEntry } from '../src/band/types.ts';
import { CrewRuntime } from '../src/crew/index.ts';
import { mockChatFor } from '../src/crew/mock-llm.ts';
import type { ChatFn } from '../src/crew/agent.ts';
import type { Mission } from '../src/crew/frontdesk.ts';
import type { CrewMemberDef } from '../src/crew/roles.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from './util.ts';

const tmpFiles = () => mkdtempSync(join(tmpdir(), 'crew-files-'));

test('a mission runs end to end through Band coordination', async () => {
  const hub = new MockBandHub();
  const runtime = new CrewRuntime({ hub, chatFor: mockChatFor, filesRoot: tmpFiles(), log: () => {} });
  const missions: Mission[] = [];
  const traffic: TrafficEntry[] = [];
  const columnsSeen: string[] = [];
  runtime.onMission((m) => missions.push({ ...m }));
  runtime.onTraffic((t) => traffic.push(t));
  runtime.kanban.onChange((cards) => columnsSeen.push(...cards.map((c) => c.column)));
  await runtime.start();

  const mission = await runtime.startMission('Write a launch tweet for the 3D office sim');
  await waitFor(() => missions.some((m) => m.id === mission.id && m.status === 'done'), 'mission done');

  const done = runtime.missions().find((m) => m.id === mission.id)!;
  assert.equal(done.status, 'done');
  assert.match(done.report ?? '', /mission complete/i);
  assert.match(done.report ?? '', /RESULT:/, 'final report must contain the deliverable');

  // recruitment happened at runtime, through Band
  const names = new Set(
    (await runtime.agents[0].connection.listParticipants(mission.roomId)).map((p) => p.name),
  );
  for (const expected of ['Frontdesk', 'Nova', 'Mochi', 'Beep']) {
    assert.ok(names.has(expected), `${expected} should be in the mission room, got: ${[...names].join(', ')}`);
  }

  // the conversation tells the whole story: brief, handoff, result, review, verdict, report
  const messages = hub.transcript(mission.roomId).filter((e) => e.kind === 'message');
  const story = messages.map((e) => `${e.senderName}: ${e.content}`).join('\n');
  assert.match(story, /New mission from the office/);
  assert.match(story, /Mochi please research/);
  assert.match(story, /RESULT:/);
  assert.match(story, /please review/);
  assert.match(story, /VERDICT: APPROVED/);
  assert.match(story, /FINAL REPORT: mission complete/);
  const order = ['New mission', 'RESULT:', 'VERDICT: APPROVED', 'FINAL REPORT: mission complete'].map(
    (s) => story.indexOf(s),
  );
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'story beats must happen in order');

  // audit trail: thoughts were posted as events
  const events = hub.transcript(mission.roomId).filter((e) => e.kind === 'event');
  assert.ok(events.some((e) => e.messageType === 'thought' && /Plan:/.test(e.content)), 'Nova posts her plan');

  // traffic stream has no duplicates: every message appears exactly once
  const outMessages = traffic.filter((t) => t.direction === 'out' && t.kind === 'message');
  assert.equal(outMessages.length, messages.length, 'each Band message taps out exactly once');

  // the kanban card walked the board: inbox -> in_progress -> review -> done
  const cards = runtime.kanban.list();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].column, 'done');
  assert.deepEqual(
    columnsSeen.filter((c, i) => columnsSeen.indexOf(c) === i),
    ['inbox', 'in_progress', 'review', 'done'],
  );

  // the room log feeds the per-task chat panel
  const log = runtime.roomLog(mission.roomId);
  assert.ok(log.some((t) => /FINAL REPORT/.test(t.content)));

  // the maker filed a real deliverable into the cabinet
  const filed = runtime.files.list();
  assert.ok(filed.some((f) => f.name === 'mochi-draft.md'), `expected mochi-draft.md, got ${filed.map((f) => f.name).join(', ')}`);
  assert.match(runtime.files.read(filed[0].room, 'mochi-draft.md'), /Draft by Mochi/);

  // mission knowledge landed on the bookshelf and was mirrored to Band org memory
  assert.ok(runtime.knowledge.count() >= 1, 'Nova saves the mission outcome');
  const shelf = await runtime.knowledge.search('mission outcome launch tweet');
  assert.ok(shelf.length >= 1);
  assert.equal(shelf[0].entry.agent, 'Nova');
  assert.ok(hub.memories.length >= 1, 'kb_save mirrors into Band org-scoped memories');
  assert.match(hub.memories[0].content, /Mission outcome/);

  await runtime.stop();
});

test('two missions run in parallel rooms without crosstalk', async () => {
  const hub = new MockBandHub();
  const runtime = new CrewRuntime({ hub, chatFor: mockChatFor, filesRoot: tmpFiles(), log: () => {} });
  await runtime.start();

  const [a, b] = await Promise.all([
    runtime.startMission('Mission Alpha: draft a pricing page'),
    runtime.startMission('Mission Beta: name our newsletter'),
  ]);
  await waitFor(
    () => runtime.missions().every((m) => m.status === 'done'),
    'both missions done',
    8000,
  );

  const reportA = runtime.missions().find((m) => m.id === a.id)!.report!;
  const reportB = runtime.missions().find((m) => m.id === b.id)!.report!;
  assert.notEqual(a.roomId, b.roomId);
  assert.match(reportA, /mission complete/i);
  assert.match(reportB, /mission complete/i);

  await runtime.stop();
});

test('a stalled crew member trips the mission timeout', async () => {
  const hub = new MockBandHub();
  const silent: ChatFn = async () => ({
    content: '',
    toolCalls: [],
    finishReason: 'stop',
    usage: { promptTokens: 0, completionTokens: 0 },
  });
  const runtime = new CrewRuntime({
    hub,
    chatFor: () => silent,
    missionTimeoutMs: 150,
    filesRoot: tmpFiles(),
    log: () => {},
  });
  const updates: Mission[] = [];
  runtime.onMission((m) => updates.push({ ...m }));
  await runtime.start();

  await runtime.startMission('Mission that goes nowhere');
  await waitFor(() => updates.some((m) => m.status === 'error'), 'timeout fires');
  const failed = updates.find((m) => m.status === 'error')!;
  assert.match(failed.error ?? '', /timed out/);

  await runtime.stop();
});

test('an agent recovers from a bad mention via the tool error and retries', async () => {
  const hub = new MockBandHub();
  let calls = 0;
  const flaky: ChatFn = async (req) => {
    // Nova only relays; Mochi first mentions a ghost, then corrects after the tool error
    const sys = req.messages[0]?.content ?? '';
    if (/You are Nova/.test(sys)) return mockChatFor({ name: 'Nova' } as CrewMemberDef)(req);
    if (/You are Beep/.test(sys)) return mockChatFor({ name: 'Beep' } as CrewMemberDef)(req);
    const lastTool = [...req.messages].reverse().find((m) => m.role === 'tool');
    calls++;
    if (lastTool?.content?.startsWith('error:')) {
      return {
        content: '',
        toolCalls: [
          {
            id: `fix-${calls}`,
            type: 'function',
            function: {
              name: 'send_message',
              arguments: JSON.stringify({ content: '@Nova RESULT: corrected.', mentions: ['Nova'] }),
            },
          },
        ],
        finishReason: 'tool_calls',
        usage: { promptTokens: 0, completionTokens: 0 },
      };
    }
    return {
      content: '',
      toolCalls: [
        {
          id: `bad-${calls}`,
          type: 'function',
          function: {
            name: 'send_message',
            arguments: JSON.stringify({ content: '@Ghost hello', mentions: ['Ghost'] }),
          },
        },
      ],
      finishReason: 'tool_calls',
      usage: { promptTokens: 0, completionTokens: 0 },
    };
  };
  const runtime = new CrewRuntime({ hub, chatFor: () => flaky, filesRoot: tmpFiles(), log: () => {} });
  await runtime.start();
  const mission = await runtime.startMission('Exercise the retry path');
  await waitFor(
    () => hub.transcript(mission.roomId).some((e) => /RESULT: corrected/.test(e.content)),
    'corrected reply lands',
  );
  await runtime.stop();
});
