// Agentic Office server · crew runtime: boots the six crew agents plus Frontdesk,
// wires their Band traffic into one observable stream, and exposes missions.

import { CONFIG } from '../config.ts';
import { createBandConnection, type MockBandHub } from '../band/index.ts';
import type { TrafficEntry } from '../band/types.ts';
import { FileStore } from '../files.ts';
import { KanbanStore } from '../kanban.ts';
import { KnowledgeStore } from '../knowledge.ts';
import { sharedLlm } from '../llm.ts';
import { CrewAgent, type ChatFn } from './agent.ts';
import { Frontdesk, type Mission } from './frontdesk.ts';
import { kanbanTools } from './kanban-tools.ts';
import { fileTools } from './file-tools.ts';
import { kbTools } from './kb-tools.ts';
import { mockChatFor } from './mock-llm.ts';
import { CREW, FRONTDESK_DESCRIPTION, FRONTDESK_NAME, type CrewMemberDef } from './roles.ts';

export type { Mission } from './frontdesk.ts';

const ROOM_LOG_CAP = 300;

export interface CrewRuntimeOptions {
  /** tests: isolated mock hub instead of the shared one */
  hub?: MockBandHub;
  /** tests / overrides: ChatFn factory per crew member */
  chatFor?: (def: CrewMemberDef) => ChatFn;
  /** kanban persistence path; default null = memory only (the server passes a real path) */
  kanbanFile?: string | null;
  /** knowledge base persistence path; default null = memory only */
  knowledgeFile?: string | null;
  /** business files root directory (required; tests pass a temp dir) */
  filesRoot: string;
  missionTimeoutMs?: number;
  log?: (line: string) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class CrewRuntime {
  readonly agents: CrewAgent[] = [];
  readonly kanban: KanbanStore;
  readonly knowledge: KnowledgeStore;
  readonly files: FileStore;
  private frontdesk: Frontdesk;
  private trafficListeners: Array<(t: TrafficEntry) => void> = [];
  private missionListeners: Array<(m: Mission) => void> = [];
  private seenHumanMessages = new Set<string>();
  private roomLogs = new Map<string, TrafficEntry[]>();
  private log: (line: string) => void;

  constructor(opts: CrewRuntimeOptions) {
    this.log = opts.log ?? ((line) => console.log(line));
    this.kanban = new KanbanStore(opts.kanbanFile ?? null);
    this.knowledge = new KnowledgeStore(
      opts.knowledgeFile ?? null,
      CONFIG.llmMode === 'live' ? (texts) => sharedLlm().embed(texts) : null,
    );
    this.files = new FileStore(opts.filesRoot);
    const tools = [...kanbanTools(this.kanban), ...kbTools(this.knowledge), ...fileTools(this.files)];
    const chatFor =
      opts.chatFor ??
      (CONFIG.llmMode === 'live'
        ? (def: CrewMemberDef): ChatFn => (req) => sharedLlm().chat(req)
        : mockChatFor);

    for (const def of CREW) {
      const connection = createBandConnection(def.name, {
        description: def.description,
        hub: opts.hub,
        log: this.log,
      });
      this.watchTraffic(connection.onTraffic.bind(connection));
      this.agents.push(
        new CrewAgent({ def, connection, chat: chatFor(def), extraTools: tools, log: this.log }),
      );
    }

    const frontdeskConn = createBandConnection(FRONTDESK_NAME, {
      description: FRONTDESK_DESCRIPTION,
      hub: opts.hub,
      log: this.log,
    });
    this.watchTraffic(frontdeskConn.onTraffic.bind(frontdeskConn));
    this.frontdesk = new Frontdesk(frontdeskConn, {
      timeoutMs: opts.missionTimeoutMs ?? CONFIG.missionTimeoutMs,
      kanban: this.kanban,
      onUpdate: (mission) => {
        for (const cb of this.missionListeners) cb(mission);
      },
    });
  }

  async start(): Promise<void> {
    for (const agent of this.agents) {
      await agent.start();
      // live WS connections get a stagger so seven sockets do not race the gateway
      if (CONFIG.bandMode === 'live') await sleep(150);
    }
    await this.frontdesk.start();
  }

  async stop(): Promise<void> {
    await Promise.all([...this.agents.map((a) => a.stop()), this.frontdesk.stop()]);
  }

  startMission(text: string): Promise<Mission> {
    return this.frontdesk.startMission(text);
  }

  /**
   * Populate an empty board with a realistic studio backlog so the whiteboard
   * shows the workflow at a glance. No-op once the board has any cards (so it
   * does not fight persisted state or duplicate on restart).
   */
  seedDemoBoard(): void {
    if (this.kanban.list().length > 0) return;
    const seed: Array<{ title: string; column: 'inbox' | 'planned' | 'in_progress' | 'review'; assignee?: string }> = [
      { title: 'Investigate sign-up drop-off after the pricing page', column: 'inbox' },
      { title: 'Refresh the brand voice guidelines', column: 'inbox' },
      { title: 'Competitor teardown for the launch', column: 'planned', assignee: 'Mochi' },
      { title: 'Rewrite the pricing page copy', column: 'planned', assignee: 'Tofu' },
      { title: 'Onboarding email sequence (3 emails)', column: 'in_progress', assignee: 'Tofu' },
      { title: 'Ship the usage-analytics dashboard', column: 'in_progress', assignee: 'Byte' },
      { title: 'Homepage hero copy', column: 'review', assignee: 'Beep' },
    ];
    for (const card of seed) this.kanban.create(card);
  }

  missions(): Mission[] {
    return this.frontdesk.list();
  }

  /** Everything the office has observed in one room, for the per-task chat panel. */
  roomLog(roomId: string): TrafficEntry[] {
    return this.roomLogs.get(roomId) ?? [];
  }

  /** Human chat from the office UI, relayed into the room via Frontdesk. */
  sendHumanMessage(roomId: string, text: string): Promise<boolean> {
    return this.frontdesk.sendToRoom(roomId, text);
  }

  roster(): Array<{ name: string; role: string; officeAgentId: number; model: string }> {
    return CREW.map((m) => ({ name: m.name, role: m.role, officeAgentId: m.officeAgentId, model: m.model }));
  }

  onTraffic(cb: (t: TrafficEntry) => void): void {
    this.trafficListeners.push(cb);
  }

  onMission(cb: (m: Mission) => void): void {
    this.missionListeners.push(cb);
  }

  /**
   * Every message/event is sent by exactly one of our agents, so out-taps cover the
   * whole story without duplicates. In-taps are only forwarded for human senders
   * (messages typed in the Band web UI), deduped by platform message id.
   */
  private watchTraffic(onTraffic: (cb: (t: TrafficEntry) => void) => void): void {
    onTraffic((t) => {
      if (t.direction === 'in') {
        if (t.senderType !== 'User') return;
        // one human message mentioning two agents taps in on two connections
        const key = t.messageId ?? `${t.roomId}:${t.at}:${t.content}`;
        if (this.seenHumanMessages.has(key)) return;
        this.seenHumanMessages.add(key);
        if (this.seenHumanMessages.size > 500) {
          const oldest = this.seenHumanMessages.values().next().value;
          if (oldest !== undefined) this.seenHumanMessages.delete(oldest);
        }
      }
      const log = this.roomLogs.get(t.roomId) ?? [];
      log.push(t);
      if (log.length > ROOM_LOG_CAP) log.splice(0, log.length - ROOM_LOG_CAP);
      this.roomLogs.set(t.roomId, log);
      for (const cb of this.trafficListeners) cb(t);
    });
  }
}
