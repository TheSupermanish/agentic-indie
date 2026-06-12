// Agentic Office server · crew agent: one Band connection + one LLM tool loop.
// On every @mention the agent reasons with its role model (via AI/ML API or the
// scripted mock) and acts through tools: send_message, lookup_peers,
// add_participant, post_thought. The reply itself goes through Band, so the
// coordination IS the conversation.

import type { ChatMessage, ChatRequest, ChatResult, ChatTool, ToolCall } from '../llm.ts';
import type {
  BandConnection,
  IncomingMessage,
  Mention,
  MessageHandlerContext,
  Participant,
} from '../band/types.ts';
import type { CrewMemberDef } from './roles.ts';

export type ChatFn = (req: ChatRequest) => Promise<ChatResult>;

const TOOLS: ChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'send_message',
      description:
        'Send a message into the current room. The ONLY way anyone hears you. Mentions are recipient names; they must already be in the room.',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'Message text, starting with @RecipientName' },
          mentions: { type: 'array', items: { type: 'string' }, description: 'Recipient names' },
        },
        required: ['content', 'mentions'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_peers',
      description: 'List crew members who are NOT yet in this room (name and role description).',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_participant',
      description: 'Recruit a crew member into the current room by name so they can be mentioned.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'post_thought',
      description: 'Narrate progress to the human audit trail. Does not reach other agents.',
      parameters: {
        type: 'object',
        properties: { content: { type: 'string' } },
        required: ['content'],
      },
    },
  },
];

const HISTORY_LINES = 80;
const LINE_CLIP = 600;

/** Identity and connection of the agent executing a tool call. */
export interface ToolHelper {
  agentName: string;
  connection: BandConnection;
}

/** A domain tool (kanban, knowledge base, files...) injected next to the Band tools. */
export interface ExtraTool {
  def: ChatTool;
  exec(
    args: Record<string, unknown>,
    msg: IncomingMessage,
    helper: ToolHelper,
  ): Promise<{ text: string; ok: boolean }>;
}

export interface CrewAgentOptions {
  def: CrewMemberDef;
  connection: BandConnection;
  chat: ChatFn;
  extraTools?: ExtraTool[];
  log?: (line: string) => void;
  maxIterations?: number;
}

export class CrewAgent {
  readonly def: CrewMemberDef;
  readonly connection: BandConnection;
  private chat: ChatFn;
  private log: (line: string) => void;
  private maxIterations: number;
  private tools: ChatTool[];
  private extraByName: Map<string, ExtraTool>;
  /** what this agent has seen per room (its mentions + its own sends), rendered as lines */
  private history = new Map<string, string[]>();

  constructor(opts: CrewAgentOptions) {
    this.def = opts.def;
    this.connection = opts.connection;
    this.chat = opts.chat;
    this.log = opts.log ?? (() => {});
    this.maxIterations = opts.maxIterations ?? 6;
    const extras = opts.extraTools ?? [];
    this.tools = [...TOOLS, ...extras.map((e) => e.def)];
    this.extraByName = new Map(extras.map((e) => [e.def.function.name, e]));
  }

  async start(): Promise<void> {
    this.connection.onTraffic((t) => {
      if (t.kind !== 'message') return;
      const lines = this.history.get(t.roomId) ?? [];
      lines.push(`${t.senderName}: ${t.content.slice(0, LINE_CLIP)}`);
      if (lines.length > HISTORY_LINES) lines.splice(0, lines.length - HISTORY_LINES);
      this.history.set(t.roomId, lines);
    });
    await this.connection.start((msg, ctx) => this.handle(msg, ctx));
  }

  stop(): Promise<void> {
    return this.connection.stop();
  }

  private async handle(msg: IncomingMessage, ctx: MessageHandlerContext): Promise<void> {
    let participants = await this.connection.listParticipants(msg.roomId);
    // the incoming message is already the last history line (tapped before the handler runs)
    const earlier = (this.history.get(msg.roomId) ?? []).slice(0, -1);
    const messages: ChatMessage[] = [
      { role: 'system', content: this.def.system },
      {
        role: 'user',
        content:
          `Participants in this room: ${participants.map((p) => p.name ?? p.id).join(', ')}.\n` +
          (earlier.length ? `Earlier in this room:\n${earlier.join('\n')}\n\n` : '') +
          `New message from ${msg.senderName}${msg.senderType === 'User' ? ' (human)' : ''}:\n${msg.content}\n\n` +
          'Act now using tools. Finish with exactly one send_message.',
      },
    ];

    let sent = false;
    for (let i = 0; i < this.maxIterations; i++) {
      const result = await this.chat({
        model: this.def.model,
        messages,
        tools: this.tools,
        toolChoice: 'auto',
        temperature: 0.4,
        maxTokens: 1600,
      });
      if (result.toolCalls.length === 0) {
        // the model spoke without the tool; deliver its text so the flow never stalls silently
        if (!sent && result.content.trim()) {
          await this.fallbackSend(msg, ctx, participants, result.content.trim());
          sent = true;
        }
        break;
      }
      messages.push({ role: 'assistant', content: result.content || null, tool_calls: result.toolCalls });
      for (const call of result.toolCalls) {
        const output = await this.execTool(call, msg, ctx, participants);
        if (output.refreshParticipants) {
          participants = await this.connection.listParticipants(msg.roomId);
        }
        if (call.function.name === 'send_message' && output.ok) sent = true;
        messages.push({ role: 'tool', content: output.text, tool_call_id: call.id });
      }
      if (sent && result.toolCalls.some((c) => c.function.name === 'send_message')) break;
    }
    if (!sent) {
      this.log(`crew ${this.def.name}: produced no reply for ${msg.id} in ${msg.roomId}`);
      await ctx.postEvent({
        content: `${this.def.name} could not produce a reply`,
        messageType: 'error',
      });
    }
  }

  private async execTool(
    call: ToolCall,
    msg: IncomingMessage,
    ctx: MessageHandlerContext,
    participants: Participant[],
  ): Promise<{ text: string; ok: boolean; refreshParticipants?: boolean }> {
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>;
    } catch {
      return { text: 'error: tool arguments were not valid JSON', ok: false };
    }
    try {
      switch (call.function.name) {
        case 'send_message': {
          const content = String(args.content ?? '').trim();
          const names = Array.isArray(args.mentions) ? args.mentions.map(String) : [];
          if (!content || names.length === 0) {
            return { text: 'error: content and at least one mention name are required', ok: false };
          }
          const resolved: Mention[] = [];
          for (const name of names) {
            const p = participants.find((x) => (x.name ?? '').toLowerCase() === name.toLowerCase());
            if (!p) {
              const known = participants.map((x) => x.name ?? x.id).join(', ');
              return {
                text: `error: "${name}" is not in this room (participants: ${known}). Use lookup_peers + add_participant first.`,
                ok: false,
              };
            }
            if (p.id === this.connection.agentId) continue; // never mention yourself
            resolved.push({ id: p.id, name: p.name });
          }
          if (resolved.length === 0) return { text: 'error: no valid recipients (you cannot mention yourself)', ok: false };
          await ctx.send(content, resolved);
          return { text: `sent to ${resolved.map((m) => m.name).join(', ')}`, ok: true };
        }
        case 'lookup_peers': {
          const peers = await this.connection.lookupPeers(msg.roomId);
          if (peers.length === 0) return { text: 'everyone is already in this room', ok: true };
          return {
            text: peers.map((p) => `${p.name}: ${p.description ?? 'no description'}`).join('\n'),
            ok: true,
          };
        }
        case 'add_participant': {
          const name = String(args.name ?? '').trim();
          const peers = await this.connection.lookupPeers(msg.roomId);
          const peer = peers.find((p) => p.name.toLowerCase() === name.toLowerCase());
          if (!peer) {
            return {
              text: `error: no recruitable peer named "${name}" (available: ${peers.map((p) => p.name).join(', ') || 'none'})`,
              ok: false,
            };
          }
          await this.connection.addParticipant(msg.roomId, peer.id);
          return { text: `added ${peer.name} to the room`, ok: true, refreshParticipants: true };
        }
        case 'post_thought': {
          await ctx.postEvent({ content: String(args.content ?? ''), messageType: 'thought' });
          return { text: 'noted', ok: true };
        }
        default: {
          const extra = this.extraByName.get(call.function.name);
          if (extra) {
            return await extra.exec(args, msg, { agentName: this.def.name, connection: this.connection });
          }
          return { text: `error: unknown tool ${call.function.name}`, ok: false };
        }
      }
    } catch (err) {
      return { text: `error: ${err instanceof Error ? err.message : String(err)}`, ok: false };
    }
  }

  /** Deliver loose model text to a sensible recipient so missions never stall silently. */
  private async fallbackSend(
    msg: IncomingMessage,
    ctx: MessageHandlerContext,
    participants: Participant[],
    content: string,
  ): Promise<void> {
    const isParticipant = (id: string) => participants.some((p) => p.id === id);
    let target: Mention | null = null;
    if (msg.senderId !== this.connection.agentId && isParticipant(msg.senderId)) {
      target = { id: msg.senderId, name: msg.senderName };
    } else {
      const other = participants.find((p) => p.id !== this.connection.agentId);
      if (other) target = { id: other.id, name: other.name };
    }
    if (!target) {
      this.log(`crew ${this.def.name}: no recipient for fallback reply in ${msg.roomId}`);
      return;
    }
    const prefix = content.startsWith('@') ? '' : `@${target.name ?? 'there'} `;
    await ctx.send(`${prefix}${content}`, [target]);
  }
}
