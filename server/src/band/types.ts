// Agentic Office server · Band coordination layer, shared types.
// Protocol reference: docs/hackathon/research/band.md (REST + Phoenix Channels WS).

export interface BandCredentials {
  agentId: string;
  apiKey: string;
}

export interface Mention {
  id: string;
  name?: string;
  handle?: string;
}

/** A text message delivered to an agent (live: only messages that @mention it). */
export interface IncomingMessage {
  id: string;
  roomId: string;
  content: string;
  senderId: string;
  senderName: string;
  /** 'User' | 'Agent' on the wire */
  senderType: string;
  mentions: Mention[];
  insertedAt: string;
}

export type BandEventType = 'tool_call' | 'tool_result' | 'thought' | 'error' | 'task';

/** Audit-trail event; shown to humans in the room, never delivered to agents. */
export interface BandEvent {
  content: string;
  messageType: BandEventType;
  metadata?: Record<string, unknown>;
}

export interface Peer {
  id: string;
  name: string;
  handle?: string;
  type: string;
  description?: string;
}

export interface Participant {
  id: string;
  name?: string;
  type?: string;
  role?: string;
}

export interface RoomInfo {
  id: string;
  title?: string;
  taskId?: string;
}

/**
 * Everything a connection observes, inbound and outbound. The office UI mirrors
 * Band conversations through these taps because full-room reads are enterprise-only:
 * we see the whole story by listening through our own agents.
 */
export interface TrafficEntry {
  at: string;
  /** local crew name of the observing agent */
  agent: string;
  roomId: string;
  direction: 'in' | 'out';
  kind: 'message' | 'event';
  /** 'text' for messages, or the BandEventType for events */
  messageType: string;
  content: string;
  senderId: string;
  senderName: string;
  /** 'User' | 'Agent' */
  senderType: string;
  /** platform message id when known; lets observers dedup multi-recipient deliveries */
  messageId?: string;
  mentions: Mention[];
}

/** Reply surface handed to the message handler while it owns a message. */
export interface MessageHandlerContext {
  /** Reply into the room. Every mentioned id must already be a participant. */
  send(content: string, mentions: Mention[]): Promise<void>;
  /** Post a tool_call / thought / error / task event to the audit trail. */
  postEvent(event: BandEvent): Promise<void>;
}

/**
 * Resolving marks the message processed; throwing marks it failed (retryable on
 * the platform). The "working" activity indicator is managed automatically.
 */
export type MessageHandler = (msg: IncomingMessage, ctx: MessageHandlerContext) => Promise<void>;

/** One agent's connection to Band. Implemented by live (REST+WS) and mock (in-process). */
export interface BandConnection {
  readonly agentId: string;
  /** local crew name, for logs and traffic taps */
  readonly name: string;
  /** Validate credentials / identity without side effects. */
  whoami(): Promise<{ id: string; name: string }>;
  /** Drain backlog, subscribe, and deliver messages to the handler one at a time. */
  start(handler: MessageHandler): Promise<void>;
  stop(): Promise<void>;
  createRoom(taskId?: string): Promise<RoomInfo>;
  sendMessage(roomId: string, content: string, mentions: Mention[]): Promise<void>;
  postEvent(roomId: string, event: BandEvent): Promise<void>;
  listRooms(): Promise<RoomInfo[]>;
  listParticipants(roomId: string): Promise<Participant[]>;
  addParticipant(roomId: string, participantId: string): Promise<void>;
  lookupPeers(notInChat?: string): Promise<Peer[]>;
  /** Full history relevant to this agent (its messages + messages mentioning it), oldest first. */
  getContext(roomId: string): Promise<IncomingMessage[]>;
  setActivity(roomId: string, working: boolean): Promise<void>;
  /** Best-effort mirror into Band's org-scoped memories (structured context exchange). */
  storeMemory(content: string, metadata?: Record<string, unknown>): Promise<void>;
  onTraffic(cb: (t: TrafficEntry) => void): void;
}
