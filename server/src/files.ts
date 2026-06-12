// Agentic Office server · business files behind the office filing cabinet.
// Crew deliverables written as plain text files under a per-mission folder.
// Filenames are strictly sanitized; reads never escape the root.

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface BusinessFile {
  room: string;
  name: string;
  size: number;
  modifiedAt: string;
}

const MAX_CONTENT = 100_000;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

const sanitizeRoom = (roomId: string): string =>
  roomId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60) || 'room';

export class FileStore {
  private root: string;
  private listeners: Array<(file: BusinessFile) => void> = [];

  constructor(root: string) {
    this.root = resolve(root);
  }

  save(roomId: string, name: string, content: string): BusinessFile {
    if (!NAME_RE.test(name) || name.includes('..')) {
      throw new Error(`invalid filename "${name}" (letters, digits, dot, dash, underscore; max 80 chars)`);
    }
    if (content.length > MAX_CONTENT) {
      throw new Error(`file too large (${content.length} chars, max ${MAX_CONTENT})`);
    }
    const room = sanitizeRoom(roomId);
    const dir = join(this.root, room);
    const file = resolve(dir, name);
    if (!file.startsWith(this.root)) throw new Error('path escapes the files root');
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, content, 'utf8');
    const saved: BusinessFile = {
      room,
      name,
      size: Buffer.byteLength(content),
      modifiedAt: new Date().toISOString(),
    };
    for (const cb of this.listeners) {
      try {
        cb(saved);
      } catch {
        // observers must never break the cabinet
      }
    }
    return saved;
  }

  list(roomId?: string): BusinessFile[] {
    const out: BusinessFile[] = [];
    let rooms: string[];
    try {
      rooms = roomId ? [sanitizeRoom(roomId)] : readdirSync(this.root);
    } catch {
      return out;
    }
    for (const room of rooms) {
      const dir = join(this.root, room);
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        try {
          const st = statSync(join(dir, name));
          if (!st.isFile()) continue;
          out.push({ room, name, size: st.size, modifiedAt: st.mtime.toISOString() });
        } catch {
          // raced deletion, skip
        }
      }
    }
    return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  read(roomId: string, name: string): string {
    if (!NAME_RE.test(name)) throw new Error('invalid filename');
    const file = resolve(this.root, sanitizeRoom(roomId), name);
    if (!file.startsWith(this.root)) throw new Error('path escapes the files root');
    return readFileSync(file, 'utf8');
  }

  onSave(cb: (file: BusinessFile) => void): void {
    this.listeners.push(cb);
  }
}
