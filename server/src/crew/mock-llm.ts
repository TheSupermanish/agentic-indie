// Agentic Office server · scripted mock LLM (LLM_MODE=mock).
// Deterministic ChatFn per crew role so a full mission plays out through Band,
// tools and all, with no API key: Frontdesk brief -> Nova plans and recruits ->
// worker delivers -> Beep reviews -> Nova reports back. Used for offline demos
// and the crew tests.

import type { ChatRequest, ChatResult, ToolCall } from '../llm.ts';
import type { ChatFn } from './agent.ts';
import type { CrewMemberDef } from './roles.ts';

let callSeq = 0;

// Pacing between mock hops so a kanban card visibly dwells in In progress and
// Review before Done. 0 in tests (kept fast); the server sets it for the demo.
let mockPaceMs = 0;
export const setMockPace = (ms: number): void => {
  mockPaceMs = ms;
};
const pace = () => new Promise<void>((resolve) => setTimeout(resolve, mockPaceMs));

const mkCall = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `mock-call-${++callSeq}`,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

const result = (toolCalls: ToolCall[], content = ''): ChatResult => ({
  content,
  toolCalls,
  finishReason: toolCalls.length ? 'tool_calls' : 'stop',
  usage: { promptTokens: 0, completionTokens: 0 },
});

const lastUserText = (req: ChatRequest): string => {
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const m = req.messages[i];
    if (m.role === 'user') return m.content ?? '';
  }
  return '';
};

const assistantTurns = (req: ChatRequest): number =>
  req.messages.filter((m) => m.role === 'assistant').length;

const missionFrom = (text: string): string => {
  const m = text.match(/"([\s\S]*?)"/);
  return (m?.[1] ?? 'the mission').trim();
};

const senderFrom = (text: string): string =>
  text.match(/New message from ([A-Za-z]+)/)?.[1] ?? 'Nova';

function novaChat(req: ChatRequest): ChatResult {
  const text = lastUserText(req);
  // branch on the new message only; the history block above it would also match
  const incoming = text.slice(Math.max(0, text.lastIndexOf('New message from')));
  const turn = assistantTurns(req);
  if (turn >= 2) return result([]);

  if (/New mission from the office/.test(incoming)) {
    const mission = missionFrom(text);
    if (turn === 0) {
      return result([
        mkCall('post_thought', {
          content: `Plan: 1) Mochi drafts the work for "${mission.slice(0, 80)}" 2) Beep reviews 3) report to Frontdesk.`,
        }),
        mkCall('lookup_peers', {}),
      ]);
    }
    return result([
      mkCall('add_participant', { name: 'Mochi' }),
      mkCall('add_participant', { name: 'Beep' }),
      mkCall('kanban_move', { column: 'in_progress', note: 'handed to Mochi' }),
      mkCall('send_message', {
        content: `@Mochi please research and draft a first version for this mission: "${mission}". Send me the result when done.`,
        mentions: ['Mochi'],
      }),
    ]);
  }
  if (/VERDICT: APPROVED/.test(incoming)) {
    const delivered = text.match(/RESULT:[\s\S]*?(?=\nNew message from|\n\n|$)/)?.[0] ?? 'see thread above';
    return result([
      mkCall('kb_save', {
        title: `Mission outcome: ${missionFrom(text).slice(0, 60)}`,
        content: `Approved by Beep (risk=low). ${delivered.slice(0, 300)}`,
        tags: ['mission', 'outcome'],
      }),
      mkCall('send_message', {
        content: `@Frontdesk FINAL REPORT: mission complete. Reviewed and approved by Beep (risk=low).\n\nFinal deliverable:\n${delivered}`,
        mentions: ['Frontdesk'],
      }),
    ]);
  }
  if (/VERDICT: REVISE/.test(incoming)) {
    return result([
      mkCall('send_message', {
        content: `@Mochi Beep requested changes, please revise:\n${text.slice(0, 400)}`,
        mentions: ['Mochi'],
      }),
    ]);
  }
  if (/RESULT:/.test(incoming)) {
    return result([
      mkCall('kanban_move', { column: 'review', note: 'with Beep for review' }),
      mkCall('send_message', {
        content: `@Beep please review this work against the original mission. Reply with a VERDICT line.\n\n${incoming.match(/RESULT:[\s\S]*$/)?.[0] ?? incoming.slice(-400)}`,
        mentions: ['Beep'],
      }),
    ]);
  }
  return result([
    mkCall('send_message', { content: `@${senderFrom(text)} noted, thanks.`, mentions: [senderFrom(text)] }),
  ]);
}

const WORKER_DELIVERABLES: Record<string, string> = {
  Mochi:
    'RESULT: Research brief: the target audience responds best to a playful, concrete pitch. ' +
    'Recommendation: lead with the live 3D office demo, mention the autonomous crew second. ' +
    'Confidence: medium (model knowledge only).',
  Byte:
    'RESULT: Implementation:\n```js\nexport const greet = (name) => `hello ${name}`;\n```\nUsage: import and call greet("office").',
  Tofu:
    'RESULT: Copy draft: "Six tiny agents. One real company. Watch your work get done." ' +
    'Palette: warm cream base, coral accent. Tone: cozy, confident.',
  Pixel:
    'RESULT: Analysis: with the given assumptions, expected throughput is 12 missions/hour; ' +
    'the bottleneck is review latency (40% of cycle time). Suggest parallel review lanes.',
};

function workerChat(def: CrewMemberDef): ChatFn {
  return async (req) => {
    const turn = assistantTurns(req);
    if (turn >= 2) return result([]);
    const text = lastUserText(req);
    if (turn === 0) {
      return result([mkCall('kb_recall', { query: missionFrom(text).slice(0, 80) })]);
    }
    await pace(); // let the card dwell in "In progress"
    const deliverable = WORKER_DELIVERABLES[def.name] ?? 'RESULT: done.';
    return result([
      mkCall('post_thought', { content: `${def.name} is working on: ${missionFrom(text).slice(0, 80)}` }),
      mkCall('file_write', {
        filename: `${def.name.toLowerCase()}-draft.md`,
        content: `# Draft by ${def.name}\n\n${deliverable}`,
      }),
      mkCall('send_message', { content: `@Nova ${deliverable}`, mentions: ['Nova'] }),
    ]);
  };
}

async function beepChat(req: ChatRequest): Promise<ChatResult> {
  if (assistantTurns(req) >= 1) return result([]);
  await pace(); // let the card dwell in "Review"
  return result([
    mkCall('send_message', {
      content:
        '@Nova VERDICT: APPROVED risk=low\n1. Work matches the mission and is concrete enough to ship.\n2. No blocking findings.',
      mentions: ['Nova'],
    }),
  ]);
}

export function mockChatFor(def: CrewMemberDef): ChatFn {
  if (def.name === 'Nova') return async (req) => novaChat(req);
  if (def.name === 'Beep') return (req) => beepChat(req);
  return workerChat(def);
}
