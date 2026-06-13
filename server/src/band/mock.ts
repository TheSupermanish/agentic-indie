// Agentic Office server · in-process Band mock (BAND_MODE=mock).
// Mirrors the live platform semantics that matter for correctness: rooms, participants,
// @mention-only delivery, per-recipient processing lifecycle, and the events audit trail.
// The hub also plays the part of the Band web UI: it sees everything (transcript), which
// powers the offline demo and tests.

import type {
  BandConnection,
  BandEvent,
  IncomingMessage,
  Mention,
  MessageHandler,
  MessageHandlerContext,
  Participant,
  Peer,
  RoomInfo,
  TrafficEntry,
} from './types.ts';

export interface MockAgentDef {
  name: string;
  description?: string;
}

export type DeliveryStatus = 'delivered' | 'processing' | 'processed' | 'failed';

export interface TranscriptEntry {
  id: string;
  roomId: string;
  at: string;
  kind: 'message' | 'event';
  /** 'text' for messages, BandEventType for events */
  messageType: string;
  content: string;
  senderId: string;
  senderName: string;
  senderType: string;
  mentions: Mention[];
  metadata?: Record<string, unknown>;
}

interface MockRoom {
  id: string;
  title: string;
  taskId?: string;
  participants: Set<string>;
  participantNames: Map<string, string>;
  transcript: TranscriptEntry[];
}

const now = () => new Date().toISOString();

export class MockBandHub {
  /** org-scoped memory mirror, observable in tests and the offline demo */
  readonly memories: Array<{ agent: string; content: string; metadata: Record<string, unknown>; at: string }> = [];
  private agents = new Map<string, MockBandConnection>();
  private rooms = new Map<string, MockRoom>();
  /** messageId -> recipientId -> status */
  private deliveries = new Map<string, Map<string, DeliveryStatus>>();
  private transcriptListeners: Array<(e: TranscriptEntry) => void> = [];
  private seq = 0;
  // a per-process token so mock room ids never collide with cards/files persisted
  // by an earlier run (live Band hands out unique UUIDs, so this mimics that)
  private roomPrefix = `room-${Date.now().toString(36)}`;

  register(def: MockAgentDef): MockBandConnection {
    const agentId = `mock-${def.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (this.agents.has(agentId)) throw new Error(`mock band: agent already registered: ${def.name}`);
    const conn = new MockBandConnection(this, agentId, def);
    this.agents.set(agentId, conn);
    return conn;
  }

  /** Everything that happens in every room, as the Band web UI would see it. */
  onTranscript(cb: (e: TranscriptEntry) => void): void {
    this.transcriptListeners.push(cb);
  }

  transcript(roomId: string): TranscriptEntry[] {
    return [...this.room(roomId).transcript];
  }

  deliveryStatus(messageId: string): Record<string, DeliveryStatus> {
    return Object.fromEntries(this.deliveries.get(messageId) ?? []);
  }

  /** Human-side helpers: stand-ins for the app.band.ai web UI. */
  humanCreateRoom(title = ''): RoomInfo {
    return this.makeRoom(title, undefined);
  }

  humanAddParticipant(roomId: string, agentId: string): void {
    const room = this.room(roomId);
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`mock band: unknown agent ${agentId}`);
    room.participants.add(agentId);
    room.participantNames.set(agentId, agent.name);
  }

  /** Humans need no participant entry to speak (the room owner is implicitly present). */
  humanMessage(roomId: string, senderName: string, content: string, mentions: Mention[]): string {
    return this.routeMessage(this.room(roomId), {
      senderId: `user-${senderName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      senderName,
      senderType: 'User',
      content,
      mentions,
      enforceSenderIsParticipant: false,
    });
  }

  // --- connection-facing internals ---

  createRoomFor(creatorId: string, taskId?: string): RoomInfo {
    return this.makeRoom('', taskId, creatorId);
  }

  addParticipant(actorId: string, roomId: string, participantId: string): void {
    const room = this.room(roomId);
    if (!room.participants.has(actorId)) {
      throw new Error(`mock band: ${actorId} is not a participant of ${roomId}`);
    }
    this.humanAddParticipant(roomId, participantId);
  }

  agentMessage(senderId: string, roomId: string, content: string, mentions: Mention[]): string {
    const sender = this.agents.get(senderId);
    if (!sender) throw new Error(`mock band: unknown sender ${senderId}`);
    return this.routeMessage(this.room(roomId), {
      senderId,
      senderName: sender.name,
      senderType: 'Agent',
      content,
      mentions,
      enforceSenderIsParticipant: true,
    });
  }

  postEvent(senderId: string, roomId: string, event: BandEvent): void {
    const room = this.room(roomId);
    const sender = this.agents.get(senderId);
    if (!sender) throw new Error(`mock band: unknown sender ${senderId}`);
    if (!room.participants.has(senderId)) {
      throw new Error(`mock band: ${sender.name} is not a participant of ${roomId}`);
    }
    // events go to the audit trail only, never to agents
    this.record(room, {
      id: `e${++this.seq}`,
      roomId: room.id,
      at: now(),
      kind: 'event',
      messageType: event.messageType,
      content: event.content,
      senderId,
      senderName: sender.name,
      senderType: 'Agent',
      mentions: [],
      metadata: event.metadata,
    });
  }

  peersFor(agentId: string, notInChat?: string): Peer[] {
    const exclude = notInChat ? this.room(notInChat).participants : new Set<string>();
    return [...this.agents.values()]
      .filter((a) => a.agentId !== agentId && !exclude.has(a.agentId))
      .map((a) => ({
        id: a.agentId,
        name: a.name,
        handle: `mock/${a.name.toLowerCase()}`,
        type: 'Agent',
        description: a.description,
      }));
  }

  participantsOf(roomId: string): Participant[] {
    const room = this.room(roomId);
    return [...room.participants].map((id) => ({
      id,
      name: room.participantNames.get(id),
      type: this.agents.has(id) ? 'Agent' : 'User',
      role: 'member',
    }));
  }

  roomsFor(agentId: string): RoomInfo[] {
    return [...this.rooms.values()]
      .filter((r) => r.participants.has(agentId))
      .map((r) => ({ id: r.id, title: r.title, taskId: r.taskId }));
  }

  /** Live semantics: an agent's context = its own messages + messages mentioning it. */
  contextFor(agentId: string, roomId: string): IncomingMessage[] {
    return this.room(roomId)
      .transcript.filter(
        (e) =>
          e.kind === 'message' &&
          (e.senderId === agentId || e.mentions.some((m) => m.id === agentId)),
      )
      .map((e) => this.toIncoming(e));
  }

  setStatus(messageId: string, recipientId: string, status: DeliveryStatus): void {
    const perRecipient = this.deliveries.get(messageId);
    const current = perRecipient?.get(recipientId);
    if (!perRecipient || !current) {
      throw new Error(`mock band: no delivery of ${messageId} to ${recipientId}`);
    }
    const allowed: Record<DeliveryStatus, DeliveryStatus[]> = {
      delivered: ['processing'],
      processing: ['processed', 'failed', 'processing'],
      processed: [],
      failed: ['processing'],
    };
    if (!allowed[current].includes(status)) {
      throw new Error(`mock band: illegal status ${current} -> ${status} for ${messageId}`);
    }
    perRecipient.set(recipientId, status);
  }

  // --- private ---

  private makeRoom(title: string, taskId?: string, creatorId?: string): RoomInfo {
    const id = `${this.roomPrefix}-${++this.seq}`;
    const room: MockRoom = {
      id,
      title,
      taskId,
      participants: new Set(),
      participantNames: new Map(),
      transcript: [],
    };
    this.rooms.set(id, room);
    if (creatorId) {
      const creator = this.agents.get(creatorId);
      room.participants.add(creatorId);
      if (creator) room.participantNames.set(creatorId, creator.name);
    }
    return { id, title: room.title, taskId };
  }

  private room(roomId: string): MockRoom {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`mock band: unknown room ${roomId}`);
    return room;
  }

  private routeMessage(
    room: MockRoom,
    msg: {
      senderId: string;
      senderName: string;
      senderType: string;
      content: string;
      mentions: Mention[];
      enforceSenderIsParticipant: boolean;
    },
  ): string {
    if (msg.enforceSenderIsParticipant && !room.participants.has(msg.senderId)) {
      throw new Error(`mock band: ${msg.senderName} is not a participant of ${room.id}`);
    }
    for (const mention of msg.mentions) {
      if (!room.participants.has(mention.id)) {
        throw new Error(`mock band: mentioned ${mention.id} is not a participant of ${room.id}`);
      }
      if (mention.id === msg.senderId) {
        throw new Error('mock band: agents cannot mention themselves');
      }
    }
    if (!room.title) room.title = msg.content.slice(0, 60); // live: title from first message
    const entry: TranscriptEntry = {
      id: `m${++this.seq}`,
      roomId: room.id,
      at: now(),
      kind: 'message',
      messageType: 'text',
      content: msg.content,
      senderId: msg.senderId,
      senderName: msg.senderName,
      senderType: msg.senderType,
      mentions: msg.mentions,
    };
    this.record(room, entry);
    // mention-only delivery, agents never receive their own messages
    const perRecipient = new Map<string, DeliveryStatus>();
    this.deliveries.set(entry.id, perRecipient);
    for (const mention of msg.mentions) {
      const recipient = this.agents.get(mention.id);
      if (!recipient || mention.id === msg.senderId) continue;
      perRecipient.set(mention.id, 'delivered');
      recipient.deliver(this.toIncoming(entry));
    }
    return entry.id;
  }

  private record(room: MockRoom, entry: TranscriptEntry): void {
    room.transcript.push(entry);
    for (const cb of this.transcriptListeners) {
      try {
        cb(entry);
      } catch {
        // observers must never break the hub
      }
    }
  }

  private toIncoming(entry: TranscriptEntry): IncomingMessage {
    return {
      id: entry.id,
      roomId: entry.roomId,
      content: entry.content,
      senderId: entry.senderId,
      senderName: entry.senderName,
      senderType: entry.senderType,
      mentions: entry.mentions,
      insertedAt: entry.at,
    };
  }
}

export class MockBandConnection implements BandConnection {
  readonly agentId: string;
  readonly name: string;
  readonly description: string;
  private hub: MockBandHub;
  private handler: MessageHandler | null = null;
  private taps: Array<(t: TrafficEntry) => void> = [];
  private queue: Promise<void> = Promise.resolve();
  private backlog: IncomingMessage[] = [];

  constructor(hub: MockBandHub, agentId: string, def: MockAgentDef) {
    this.hub = hub;
    this.agentId = agentId;
    this.name = def.name;
    this.description = def.description ?? '';
  }

  async whoami(): Promise<{ id: string; name: string }> {
    return { id: this.agentId, name: this.name };
  }

  async start(handler: MessageHandler): Promise<void> {
    this.handler = handler;
    const pending = this.backlog.splice(0);
    for (const msg of pending) this.enqueue(msg);
  }

  async stop(): Promise<void> {
    this.handler = null;
    await this.queue.catch(() => {});
  }

  onTraffic(cb: (t: TrafficEntry) => void): void {
    this.taps.push(cb);
  }

  async createRoom(taskId?: string): Promise<RoomInfo> {
    return this.hub.createRoomFor(this.agentId, taskId);
  }

  async sendMessage(roomId: string, content: string, mentions: Mention[]): Promise<void> {
    this.hub.agentMessage(this.agentId, roomId, content, mentions);
    this.tap({
      at: now(),
      agent: this.name,
      roomId,
      direction: 'out',
      kind: 'message',
      messageType: 'text',
      content,
      senderId: this.agentId,
      senderName: this.name,
      senderType: 'Agent',
      mentions,
    });
  }

  async postEvent(roomId: string, event: BandEvent): Promise<void> {
    this.hub.postEvent(this.agentId, roomId, event);
    this.tap({
      at: now(),
      agent: this.name,
      roomId,
      direction: 'out',
      kind: 'event',
      messageType: event.messageType,
      content: event.content,
      senderId: this.agentId,
      senderName: this.name,
      senderType: 'Agent',
      mentions: [],
    });
  }

  async listRooms(): Promise<RoomInfo[]> {
    return this.hub.roomsFor(this.agentId);
  }

  async listParticipants(roomId: string): Promise<Participant[]> {
    return this.hub.participantsOf(roomId);
  }

  async addParticipant(roomId: string, participantId: string): Promise<void> {
    this.hub.addParticipant(this.agentId, roomId, participantId);
  }

  async lookupPeers(notInChat?: string): Promise<Peer[]> {
    return this.hub.peersFor(this.agentId, notInChat);
  }

  async getContext(roomId: string): Promise<IncomingMessage[]> {
    return this.hub.contextFor(this.agentId, roomId);
  }

  async setActivity(): Promise<void> {
    // no working indicator in mock mode
  }

  async storeMemory(content: string, metadata: Record<string, unknown> = {}): Promise<void> {
    this.hub.memories.push({ agent: this.name, content, metadata, at: now() });
  }

  /** hub-internal: a message mentioning this agent arrives */
  deliver(msg: IncomingMessage): void {
    if (!this.handler) {
      this.backlog.push(msg);
      return;
    }
    this.enqueue(msg);
  }

  private enqueue(msg: IncomingMessage): void {
    this.queue = this.queue.then(() => this.process(msg)).catch(() => {});
  }

  private async process(msg: IncomingMessage): Promise<void> {
    const handler = this.handler;
    if (!handler) {
      this.backlog.push(msg);
      return;
    }
    this.tap({
      at: now(),
      agent: this.name,
      roomId: msg.roomId,
      direction: 'in',
      kind: 'message',
      messageType: 'text',
      content: msg.content,
      senderId: msg.senderId,
      senderName: msg.senderName,
      senderType: msg.senderType,
      messageId: msg.id,
      mentions: msg.mentions,
    });
    this.hub.setStatus(msg.id, this.agentId, 'processing');
    const ctx: MessageHandlerContext = {
      send: (content, mentions) => this.sendMessage(msg.roomId, content, mentions),
      postEvent: (event) => this.postEvent(msg.roomId, event),
    };
    try {
      await handler(msg, ctx);
      this.hub.setStatus(msg.id, this.agentId, 'processed');
    } catch {
      this.hub.setStatus(msg.id, this.agentId, 'failed');
    }
  }

  private tap(entry: TrafficEntry): void {
    for (const cb of this.taps) {
      try {
        cb(entry);
      } catch {
        // a broken tap must never break the agent loop
      }
    }
  }
}
