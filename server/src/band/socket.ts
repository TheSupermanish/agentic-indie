// Agentic Office server · Phoenix Channels v2 WebSocket client for the Band Subscriptions API.
// Frames are JSON arrays: [join_ref, ref, topic, event, payload]. Requirements from the docs:
// vsn=2.0.0 in the URL, heartbeat every 30s (45s idle timeout), one connection per agent.

import { WebSocket, type RawData } from 'ws';

export interface PhoenixSocketOptions {
  /** full ws(s) URL including api_key and vsn=2.0.0 query params */
  url: string;
  /** every server-initiated event (not phx_reply) */
  onEvent: (topic: string, event: string, payload: unknown) => void;
  /** fires after each (re)connect, once tracked topics have been re-joined */
  onConnect?: () => void;
  heartbeatMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  log?: (line: string) => void;
}

type Frame = [string | null, string | null, string, string, unknown];

export class PhoenixSocket {
  private opts: PhoenixSocketOptions;
  private ws: WebSocket | null = null;
  private topics = new Set<string>();
  private ref = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private attempts = 0;
  private closed = false;

  constructor(opts: PhoenixSocketOptions) {
    this.opts = opts;
  }

  connect(): void {
    this.closed = false;
    this.open();
  }

  /** Track a topic and join it now (or on the next connect). Safe to call repeatedly. */
  join(topic: string): void {
    if (this.topics.has(topic)) return;
    this.topics.add(topic);
    if (this.ws?.readyState === WebSocket.OPEN) this.sendJoin(topic);
  }

  close(): void {
    this.closed = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
  }

  private open(): void {
    const ws = new WebSocket(this.opts.url);
    this.ws = ws;
    ws.on('open', () => {
      this.attempts = 0;
      this.startHeartbeat();
      for (const topic of this.topics) this.sendJoin(topic);
      this.opts.onConnect?.();
    });
    ws.on('message', (data: RawData) => this.handleFrame(data));
    ws.on('error', (err: Error) => this.opts.log?.(`band ws error: ${err.message}`));
    ws.on('close', () => {
      this.stopHeartbeat();
      this.scheduleReconnect();
    });
  }

  private handleFrame(data: RawData): void {
    let frame: Frame;
    try {
      frame = JSON.parse(data.toString()) as Frame;
    } catch {
      this.opts.log?.(`band ws: unparseable frame ${String(data).slice(0, 120)}`);
      return;
    }
    if (!Array.isArray(frame) || frame.length < 5) return;
    const [, , topic, event, payload] = frame;
    if (event === 'phx_reply') {
      const status = (payload as { status?: string } | null)?.status;
      if (status !== 'ok') this.opts.log?.(`band ws: ${topic} reply ${JSON.stringify(payload)}`);
      return;
    }
    if (event === 'phx_error' || event === 'phx_close') {
      // channel crashed or closed server-side; rejoin if we still track it
      if (this.topics.has(topic) && this.ws?.readyState === WebSocket.OPEN) this.sendJoin(topic);
      return;
    }
    this.opts.onEvent(topic, event, payload);
  }

  private sendJoin(topic: string): void {
    const ref = String(++this.ref);
    this.send([ref, ref, topic, 'phx_join', {}]);
  }

  private send(frame: Frame): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(frame));
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send([null, String(++this.ref), 'phoenix', 'heartbeat', {}]);
    }, this.opts.heartbeatMs ?? 30_000);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    const base = this.opts.baseBackoffMs ?? 1000;
    const max = this.opts.maxBackoffMs ?? 30_000;
    const delay = Math.min(base * 2 ** this.attempts, max) * (1 + Math.random() * 0.25);
    this.attempts++;
    this.opts.log?.(`band ws: reconnecting in ${Math.round(delay)}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) this.open();
    }, delay);
    this.reconnectTimer.unref?.();
  }
}
