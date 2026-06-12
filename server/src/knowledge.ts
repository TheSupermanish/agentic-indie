// Agentic Office server · knowledge base behind the office bookshelf.
// JSON-file persisted memories with embedding search (AI/ML API
// text-embedding-3-small) and a keyword fallback so mock mode works offline.
// This replaces the MongoDB knowledge base for the indie crew.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface MemoryEntry {
  id: string;
  title: string;
  content: string;
  tags: string[];
  agent: string;
  roomId?: string;
  createdAt: string;
  embedding?: number[];
}

export interface MemoryHit {
  entry: MemoryEntry;
  score: number;
}

export type EmbedFn = (texts: string[]) => Promise<number[][]>;

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);

function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

function keywordScore(queryTokens: string[], entry: MemoryEntry): number {
  if (queryTokens.length === 0) return 0;
  const hay = new Set(tokenize(`${entry.title} ${entry.content} ${entry.tags.join(' ')}`));
  let hits = 0;
  for (const t of queryTokens) if (hay.has(t)) hits++;
  return hits / queryTokens.length;
}

export class KnowledgeStore {
  private entries = new Map<string, MemoryEntry>();
  private file: string | null;
  private embedFn: EmbedFn | null;
  private listeners: Array<(entry: MemoryEntry) => void> = [];
  private saveTimer: NodeJS.Timeout | null = null;
  private seq = 0;

  constructor(file: string | null = null, embedFn: EmbedFn | null = null) {
    this.file = file;
    this.embedFn = embedFn;
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { entries?: MemoryEntry[] };
      for (const entry of raw.entries ?? []) {
        this.entries.set(entry.id, entry);
        const n = Number(entry.id.replace(/^kn-/, ''));
        if (Number.isFinite(n)) this.seq = Math.max(this.seq, n);
      }
    } catch {
      // empty shelf, that is fine
    }
  }

  /** Save a memory; embedding is computed best-effort (a failure never loses the entry). */
  async save(opts: {
    title: string;
    content: string;
    tags?: string[];
    agent: string;
    roomId?: string;
  }): Promise<MemoryEntry> {
    const entry: MemoryEntry = {
      id: `kn-${++this.seq}`,
      title: opts.title.slice(0, 140),
      content: opts.content.slice(0, 4000),
      tags: (opts.tags ?? []).map((t) => t.toLowerCase()).slice(0, 8),
      agent: opts.agent,
      roomId: opts.roomId,
      createdAt: new Date().toISOString(),
    };
    if (this.embedFn) {
      try {
        const [vec] = await this.embedFn([`${entry.title}\n${entry.content}`]);
        entry.embedding = vec;
      } catch {
        // keyword search still finds it
      }
    }
    this.entries.set(entry.id, entry);
    this.emit(entry);
    return entry;
  }

  /** Semantic search when embeddings exist, blended with keyword overlap. */
  async search(query: string, limit = 5): Promise<MemoryHit[]> {
    const queryTokens = tokenize(query);
    let queryVec: number[] | null = null;
    if (this.embedFn && [...this.entries.values()].some((e) => e.embedding?.length)) {
      try {
        [queryVec] = await this.embedFn([query]);
      } catch {
        queryVec = null;
      }
    }
    const hits: MemoryHit[] = [...this.entries.values()].map((entry) => {
      const kw = keywordScore(queryTokens, entry);
      const sem = queryVec && entry.embedding?.length ? cosine(queryVec, entry.embedding) : 0;
      return { entry, score: queryVec ? sem * 0.75 + kw * 0.25 : kw };
    });
    return hits
      .filter((h) => h.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  list(limit = 50): MemoryEntry[] {
    return [...this.entries.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  count(): number {
    return this.entries.size;
  }

  onSave(cb: (entry: MemoryEntry) => void): void {
    this.listeners.push(cb);
  }

  private emit(entry: MemoryEntry): void {
    for (const cb of this.listeners) {
      try {
        cb(entry);
      } catch {
        // observers must never break the shelf
      }
    }
    if (!this.file) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        mkdirSync(dirname(this.file!), { recursive: true });
        writeFileSync(this.file!, JSON.stringify({ entries: this.list(100000) }, null, 2));
      } catch (err) {
        console.error(`knowledge persist failed: ${String(err)}`);
      }
    }, 200);
    this.saveTimer.unref?.();
  }
}
