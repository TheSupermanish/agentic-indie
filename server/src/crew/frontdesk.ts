// Agentic Office server · Frontdesk: the deterministic bridge between the office
// UI and Band. It opens a room per mission, recruits Nova, posts the brief, and
// waits for the final report addressed back to it. No LLM involved.

import type { BandConnection } from '../band/types.ts';

export type MissionStatus = 'running' | 'done' | 'error';

export interface Mission {
  id: string;
  text: string;
  roomId: string;
  status: MissionStatus;
  createdAt: string;
  finishedAt?: string;
  report?: string;
  error?: string;
}

export interface FrontdeskOptions {
  timeoutMs?: number;
  onUpdate?: (mission: Mission) => void;
}

export class Frontdesk {
  private conn: BandConnection;
  private missionsByRoom = new Map<string, Mission>();
  private timers = new Map<string, NodeJS.Timeout>();
  private timeoutMs: number;
  private onUpdate: (mission: Mission) => void;

  constructor(conn: BandConnection, opts: FrontdeskOptions = {}) {
    this.conn = conn;
    this.timeoutMs = opts.timeoutMs ?? 240_000;
    this.onUpdate = opts.onUpdate ?? (() => {});
  }

  get connection(): BandConnection {
    return this.conn;
  }

  async start(): Promise<void> {
    await this.conn.start(async (msg) => {
      const mission = this.missionsByRoom.get(msg.roomId);
      if (!mission || mission.status !== 'running') return;
      mission.status = 'done';
      mission.report = msg.content;
      mission.finishedAt = new Date().toISOString();
      this.clearTimer(msg.roomId);
      this.onUpdate(mission);
    });
  }

  stop(): Promise<void> {
    for (const roomId of this.timers.keys()) this.clearTimer(roomId);
    return this.conn.stop();
  }

  async startMission(text: string): Promise<Mission> {
    const room = await this.conn.createRoom();
    const peers = await this.conn.lookupPeers(room.id);
    const nova = peers.find((p) => p.name.toLowerCase() === 'nova');
    if (!nova) throw new Error('Frontdesk could not find Nova among Band peers');
    await this.conn.addParticipant(room.id, nova.id);

    const mission: Mission = {
      id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      text,
      roomId: room.id,
      status: 'running',
      createdAt: new Date().toISOString(),
    };
    this.missionsByRoom.set(room.id, mission);
    const timer = setTimeout(() => {
      if (mission.status !== 'running') return;
      mission.status = 'error';
      mission.error = `mission timed out after ${this.timeoutMs}ms`;
      mission.finishedAt = new Date().toISOString();
      this.timers.delete(room.id);
      this.onUpdate(mission);
    }, this.timeoutMs);
    timer.unref?.();
    this.timers.set(room.id, timer);

    await this.conn.sendMessage(
      room.id,
      `New mission from the office:\n"${text}"\n@Nova please coordinate the crew and send the final report back to Frontdesk in this room.`,
      [{ id: nova.id, name: nova.name }],
    );
    this.onUpdate(mission);
    return mission;
  }

  list(): Mission[] {
    return [...this.missionsByRoom.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private clearTimer(roomId: string): void {
    const timer = this.timers.get(roomId);
    if (timer) clearTimeout(timer);
    this.timers.delete(roomId);
  }
}
