// Agentic Office server · kanban board behind the office whiteboard.
// JSON-file persisted (or memory-only with file=null), updated by crew agents
// through tools and observed by the UI over SSE.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const KANBAN_COLUMNS = ['inbox', 'planned', 'in_progress', 'review', 'done'] as const;
export type KanbanColumn = (typeof KANBAN_COLUMNS)[number];

export const isKanbanColumn = (v: unknown): v is KanbanColumn =>
  typeof v === 'string' && (KANBAN_COLUMNS as readonly string[]).includes(v);

export interface KanbanCard {
  id: string;
  title: string;
  column: KanbanColumn;
  assignee?: string;
  roomId?: string;
  missionId?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KanbanCreate {
  title: string;
  column?: KanbanColumn;
  assignee?: string;
  roomId?: string;
  missionId?: string;
}

/** id wins, then exact title, then "the card of this room" (oldest one). */
export interface KanbanQuery {
  id?: string;
  title?: string;
  roomId?: string;
}

export class KanbanStore {
  private cards = new Map<string, KanbanCard>();
  private file: string | null;
  private listeners: Array<(cards: KanbanCard[]) => void> = [];
  private saveTimer: NodeJS.Timeout | null = null;
  private seq = 0;

  constructor(file: string | null = null) {
    this.file = file;
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { cards?: KanbanCard[] };
      for (const card of raw.cards ?? []) {
        this.cards.set(card.id, card);
        const n = Number(card.id.replace(/^kb-/, ''));
        if (Number.isFinite(n)) this.seq = Math.max(this.seq, n);
      }
    } catch {
      // no board yet, that is fine
    }
  }

  create(opts: KanbanCreate): KanbanCard {
    const now = new Date().toISOString();
    const card: KanbanCard = {
      id: `kb-${++this.seq}`,
      title: opts.title.slice(0, 120),
      column: opts.column ?? 'planned',
      assignee: opts.assignee,
      roomId: opts.roomId,
      missionId: opts.missionId,
      createdAt: now,
      updatedAt: now,
    };
    this.cards.set(card.id, card);
    this.emit();
    return card;
  }

  move(query: KanbanQuery, column: KanbanColumn, note?: string): KanbanCard {
    const card = this.find(query);
    if (!card) {
      throw new Error(
        `no kanban card matches ${JSON.stringify(query)} (cards: ${[...this.cards.values()].map((c) => `${c.id} "${c.title}"`).join(', ') || 'none'})`,
      );
    }
    card.column = column;
    if (note) card.note = note.slice(0, 300);
    card.updatedAt = new Date().toISOString();
    this.emit();
    return card;
  }

  find(query: KanbanQuery): KanbanCard | undefined {
    if (query.id && this.cards.has(query.id)) return this.cards.get(query.id);
    if (query.title) {
      const t = query.title.trim().toLowerCase();
      const byTitle = [...this.cards.values()].find((c) => c.title.toLowerCase() === t);
      if (byTitle) return byTitle;
    }
    if (query.roomId) return this.byRoom(query.roomId)[0];
    return undefined;
  }

  byRoom(roomId: string): KanbanCard[] {
    return this.list().filter((c) => c.roomId === roomId);
  }

  list(): KanbanCard[] {
    return [...this.cards.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  onChange(cb: (cards: KanbanCard[]) => void): void {
    this.listeners.push(cb);
  }

  private emit(): void {
    const snapshot = this.list();
    for (const cb of this.listeners) {
      try {
        cb(snapshot);
      } catch {
        // observers must never break the board
      }
    }
    if (!this.file) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        mkdirSync(dirname(this.file!), { recursive: true });
        writeFileSync(this.file!, JSON.stringify({ cards: this.list() }, null, 2));
      } catch (err) {
        console.error(`kanban persist failed: ${String(err)}`);
      }
    }, 200);
    this.saveTimer.unref?.();
  }
}
