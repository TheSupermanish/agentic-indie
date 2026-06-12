// Agentic Office server · Band Request API (REST) client.
// Thin typed wrapper over {baseUrl}/agent with X-API-Key auth and retry on 429/5xx.

import type { BandEvent, IncomingMessage, Mention, Participant, Peer, RoomInfo } from './types.ts';

export interface BandRestOptions {
  apiKey: string;
  /** e.g. https://app.band.ai/api/v1 */
  baseUrl: string;
  maxAttempts?: number;
  baseBackoffMs?: number;
  fetchFn?: typeof fetch;
}

export class BandRestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'BandRestError';
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Raw wire shape of a message (snake_case, mentions inside metadata). */
export interface RawMessage {
  id: string;
  content: string;
  sender_id: string;
  sender_name: string;
  sender_type: string;
  message_type?: string;
  metadata?: { mentions?: Mention[] };
  inserted_at?: string;
}

export function parseRawMessage(raw: RawMessage, roomId: string): IncomingMessage {
  return {
    id: raw.id,
    roomId,
    content: raw.content ?? '',
    senderId: raw.sender_id,
    senderName: raw.sender_name ?? '',
    senderType: raw.sender_type ?? 'Agent',
    mentions: raw.metadata?.mentions ?? [],
    insertedAt: raw.inserted_at ?? new Date().toISOString(),
  };
}

interface RawRoom {
  id: string;
  title?: string;
  task_id?: string;
}

const parseRoom = (raw: RawRoom): RoomInfo => ({ id: raw.id, title: raw.title, taskId: raw.task_id });

export class BandRest {
  private apiKey: string;
  private baseUrl: string;
  private maxAttempts: number;
  private baseBackoffMs: number;
  private fetchFn: typeof fetch;

  constructor(opts: BandRestOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.maxAttempts = opts.maxAttempts ?? 4;
    this.baseBackoffMs = opts.baseBackoffMs ?? 500;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  /** Returns null on 204 No Content. Retries 429/5xx/network errors with backoff. */
  private async request<T>(method: string, path: string, body?: unknown): Promise<T | null> {
    let lastErr: unknown = new Error('unreachable');
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      if (attempt > 0) {
        await sleep(this.baseBackoffMs * 2 ** (attempt - 1) * (1 + Math.random() * 0.25));
      }
      let res: Response;
      try {
        res = await this.fetchFn(`${this.baseUrl}${path}`, {
          method,
          headers: { 'X-API-Key': this.apiKey, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (err) {
        lastErr = err;
        continue;
      }
      if (res.status === 204) return null;
      if (res.ok) return (await res.json()) as T;
      const text = await res.text().catch(() => '');
      lastErr = new BandRestError(`Band ${method} ${path} -> ${res.status} ${text.slice(0, 300)}`, res.status);
      if (res.status !== 429 && res.status < 500) break;
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  /** Like request() but 204/empty is an error (for endpoints that always return data). */
  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.request<T>(method, path, body);
    if (res === null) throw new BandRestError(`Band ${method} ${path} returned no content`, 204);
    return res;
  }

  async me(): Promise<{ id: string; name: string }> {
    const res = await this.json<{ data: { id: string; name: string } }>('GET', '/agent/me');
    return res.data;
  }

  async peers(notInChat?: string): Promise<Peer[]> {
    const q = notInChat ? `?not_in_chat=${encodeURIComponent(notInChat)}` : '';
    const res = await this.json<{ data: Peer[] }>('GET', `/agent/peers${q}`);
    return res.data;
  }

  async listChats(): Promise<RoomInfo[]> {
    const res = await this.json<{ data: RawRoom[] }>('GET', '/agent/chats');
    return res.data.map(parseRoom);
  }

  async createChat(taskId?: string): Promise<RoomInfo> {
    const body = taskId ? { chat: { task_id: taskId } } : {};
    const res = await this.json<{ data: RawRoom }>('POST', '/agent/chats', body);
    return parseRoom(res.data);
  }

  async participants(roomId: string): Promise<Participant[]> {
    const res = await this.json<{ data: Participant[] }>('GET', `/agent/chats/${roomId}/participants`);
    return res.data;
  }

  async addParticipant(roomId: string, participantId: string, role = 'member'): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/participants`, {
      participant: { participant_id: participantId, role },
    });
  }

  /** Backlog drain: one pending message, or null when the backlog is empty (204). */
  async nextMessage(roomId: string): Promise<IncomingMessage | null> {
    const res = await this.request<{ data?: RawMessage } | RawMessage>(
      'GET',
      `/agent/chats/${roomId}/messages/next`,
    );
    if (res === null) return null;
    const raw = 'data' in res && res.data ? res.data : (res as RawMessage);
    return parseRawMessage(raw, roomId);
  }

  async sendMessage(roomId: string, content: string, mentions: Mention[]): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/messages`, { message: { content, mentions } });
  }

  async processing(roomId: string, messageId: string): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/messages/${messageId}/processing`);
  }

  async processed(roomId: string, messageId: string): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/messages/${messageId}/processed`);
  }

  async failed(roomId: string, messageId: string, error: string): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/messages/${messageId}/failed`, { error });
  }

  async postEvent(roomId: string, event: BandEvent): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/events`, {
      event: { content: event.content, message_type: event.messageType, metadata: event.metadata ?? {} },
    });
  }

  async activity(roomId: string, working: boolean): Promise<void> {
    await this.request('POST', `/agent/chats/${roomId}/activity`, { working });
  }

  async context(roomId: string): Promise<IncomingMessage[]> {
    const res = await this.json<{ data: RawMessage[] }>('GET', `/agent/chats/${roomId}/context`);
    return res.data.map((raw) => parseRawMessage(raw, roomId));
  }

  /**
   * Org-scoped memory (no subject_id). The docs show the concept but not the exact
   * payload wrapper, so try the wrapped shape first and fall back to the flat one.
   * Note: the memories API may be unavailable on free tier (402/403/404).
   */
  async createMemory(content: string, metadata?: Record<string, unknown>): Promise<void> {
    const body = { content: content.slice(0, 1000), metadata: metadata ?? {} };
    try {
      await this.request('POST', '/agent/memories', { memory: body });
    } catch (err) {
      if (err instanceof BandRestError && err.status >= 400 && err.status < 500) {
        await this.request('POST', '/agent/memories', body);
        return;
      }
      throw err;
    }
  }
}
