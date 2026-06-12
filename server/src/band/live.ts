// Agentic Office server · live Band connection for one agent.
// Canonical loop from the docs: drain GET /messages/next per room until 204, subscribe over
// WS, then per incoming @mention: POST /processing -> handler -> POST /processed (or /failed).
// Messages are handled one at a time per agent so a crew member never talks over itself.

import { BandRest } from './rest.ts';
import { PhoenixSocket } from './socket.ts';
import type {
  BandConnection,
  BandCredentials,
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
import { parseRawMessage, type RawMessage } from './rest.ts';

export interface LiveBandOptions {
  /** local crew name (Nova, Mochi, ...) */
  name: string;
  creds: BandCredentials;
  /** e.g. https://app.band.ai/api/v1 */
  restUrl: string;
  /** e.g. wss://app.band.ai/api/v1/socket/websocket (no query params) */
  wsUrl: string;
  log?: (line: string) => void;
  /** test hooks */
  baseBackoffMs?: number;
  heartbeatMs?: number;
}

const MAX_SEEN = 1000;

export class LiveBandConnection implements BandConnection {
  readonly name: string;
  readonly agentId: string;
  private rest: BandRest;
  private opts: LiveBandOptions;
  private socket: PhoenixSocket | null = null;
  private handler: MessageHandler | null = null;
  private taps: Array<(t: TrafficEntry) => void> = [];
  private queue: Promise<void> = Promise.resolve();
  private watchedRooms = new Set<string>();
  private draining = new Set<string>();
  private seenIds = new Set<string>();

  constructor(opts: LiveBandOptions) {
    this.opts = opts;
    this.name = opts.name;
    this.agentId = opts.creds.agentId;
    this.rest = new BandRest({ apiKey: opts.creds.apiKey, baseUrl: opts.restUrl });
  }

  async whoami(): Promise<{ id: string; name: string }> {
    return this.rest.me();
  }

  async start(handler: MessageHandler): Promise<void> {
    this.handler = handler;
    await this.whoami(); // fail fast on bad credentials
    const url = `${this.opts.wsUrl}?api_key=${encodeURIComponent(this.opts.creds.apiKey)}&vsn=2.0.0`;
    this.socket = new PhoenixSocket({
      url,
      onEvent: (topic, event, payload) => this.onSocketEvent(topic, event, payload),
      onConnect: () => void this.syncRooms(),
      log: this.opts.log,
      baseBackoffMs: this.opts.baseBackoffMs,
      heartbeatMs: this.opts.heartbeatMs,
    });
    this.socket.join(`agent_rooms:${this.agentId}`);
    this.socket.connect();
  }

  async stop(): Promise<void> {
    this.socket?.close();
    this.socket = null;
    this.handler = null;
    await this.queue.catch(() => {});
  }

  onTraffic(cb: (t: TrafficEntry) => void): void {
    this.taps.push(cb);
  }

  async createRoom(taskId?: string): Promise<RoomInfo> {
    const room = await this.rest.createChat(taskId);
    this.watchRoom(room.id);
    return room;
  }

  async sendMessage(roomId: string, content: string, mentions: Mention[]): Promise<void> {
    await this.rest.sendMessage(roomId, content, mentions);
    this.tap({
      at: new Date().toISOString(),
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
    await this.rest.postEvent(roomId, event);
    this.tap({
      at: new Date().toISOString(),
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

  listRooms(): Promise<RoomInfo[]> {
    return this.rest.listChats();
  }

  listParticipants(roomId: string): Promise<Participant[]> {
    return this.rest.participants(roomId);
  }

  async addParticipant(roomId: string, participantId: string): Promise<void> {
    await this.rest.addParticipant(roomId, participantId);
  }

  lookupPeers(notInChat?: string): Promise<Peer[]> {
    return this.rest.peers(notInChat);
  }

  getContext(roomId: string): Promise<IncomingMessage[]> {
    return this.rest.context(roomId);
  }

  async setActivity(roomId: string, working: boolean): Promise<void> {
    await this.rest.activity(roomId, working);
  }

  async storeMemory(content: string, metadata?: Record<string, unknown>): Promise<void> {
    await this.rest.createMemory(content, metadata);
  }

  // --- internals ---

  private onSocketEvent(topic: string, event: string, payload: unknown): void {
    if (event === 'message_created' && topic.startsWith('chat_room:')) {
      const roomId = topic.slice('chat_room:'.length);
      this.enqueue(parseRawMessage(payload as RawMessage, roomId));
      return;
    }
    if (event === 'room_added') {
      const p = payload as { room_id?: string; id?: string };
      const roomId = p.room_id ?? p.id;
      if (roomId) this.watchRoom(roomId);
    }
  }

  /** Join the room channel and drain its backlog. Idempotent; rerun on every reconnect. */
  private watchRoom(roomId: string): void {
    this.watchedRooms.add(roomId);
    this.socket?.join(`chat_room:${roomId}`);
    void this.drainRoom(roomId);
  }

  private async syncRooms(): Promise<void> {
    try {
      const rooms = await this.rest.listChats();
      // rooms watched before a reconnect also need a rejoin and a fresh drain
      const ids = new Set([...rooms.map((r) => r.id), ...this.watchedRooms]);
      for (const roomId of ids) this.watchRoom(roomId);
    } catch (err) {
      this.opts.log?.(`band ${this.name}: room sync failed: ${String(err)}`);
    }
  }

  private async drainRoom(roomId: string): Promise<void> {
    if (this.draining.has(roomId)) return;
    this.draining.add(roomId);
    try {
      for (;;) {
        const msg = await this.rest.nextMessage(roomId);
        if (!msg) return;
        this.enqueue(msg);
      }
    } catch (err) {
      this.opts.log?.(`band ${this.name}: drain ${roomId} failed: ${String(err)}`);
    } finally {
      this.draining.delete(roomId);
    }
  }

  private enqueue(msg: IncomingMessage): void {
    if (this.seenIds.has(msg.id)) return; // drain + live WS can overlap
    this.seenIds.add(msg.id);
    if (this.seenIds.size > MAX_SEEN) {
      const oldest = this.seenIds.values().next().value;
      if (oldest !== undefined) this.seenIds.delete(oldest);
    }
    this.queue = this.queue.then(() => this.process(msg)).catch(() => {});
  }

  private async process(msg: IncomingMessage): Promise<void> {
    const handler = this.handler;
    if (!handler) return;
    this.tap({
      at: new Date().toISOString(),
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
    try {
      await this.rest.processing(msg.roomId, msg.id);
    } catch (err) {
      this.opts.log?.(`band ${this.name}: processing claim failed for ${msg.id}: ${String(err)}`);
      this.seenIds.delete(msg.id); // let a future backlog drain retry it
      return;
    }
    const working = this.startWorking(msg.roomId);
    const ctx: MessageHandlerContext = {
      send: (content, mentions) => this.sendMessage(msg.roomId, content, mentions),
      postEvent: (event) => this.postEvent(msg.roomId, event),
    };
    try {
      await handler(msg, ctx);
      await this.rest.processed(msg.roomId, msg.id);
    } catch (err) {
      this.opts.log?.(`band ${this.name}: handler failed for ${msg.id}: ${String(err)}`);
      await this.rest.failed(msg.roomId, msg.id, String(err).slice(0, 500)).catch(() => {});
    } finally {
      working.stop();
    }
  }

  /** Keep the "Reasoning..." indicator alive (expires ~10s after the last report). */
  private startWorking(roomId: string): { stop: () => void } {
    void this.rest.activity(roomId, true).catch(() => {});
    const timer = setInterval(() => void this.rest.activity(roomId, true).catch(() => {}), 3000);
    timer.unref?.();
    return {
      stop: () => {
        clearInterval(timer);
        void this.rest.activity(roomId, false).catch(() => {});
      },
    };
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
