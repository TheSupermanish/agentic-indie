// Agentic Office server · MongoDB access for the shared knowledge base.
// The agents themselves read and write memories through the MongoDB MCP server;
// this module only does housekeeping: indexes, task records, and UI queries.

import { MongoClient, type Db } from 'mongodb';
import { CONFIG } from './config.ts';
import type { Task } from './types.ts';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectMongo(): Promise<{ ok: boolean; error?: string }> {
  try {
    client = new MongoClient(CONFIG.mongoUri, { serverSelectionTimeoutMS: 4000 });
    await client.connect();
    db = client.db(CONFIG.dbName);
    await ensureSetup(db);
    return { ok: true };
  } catch (err) {
    client = null;
    db = null;
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function ensureSetup(database: Db): Promise<void> {
  const memories = database.collection('memories');
  await memories.createIndex(
    { title: 'text', problem: 'text', solution: 'text', tags: 'text' },
    { name: 'memories_text' },
  );
  await memories.createIndex({ createdAt: -1 });
  await database.collection('tasks').createIndex({ createdAt: -1 });
}

export const mongoReady = (): boolean => db !== null;

export async function memoryCount(): Promise<number> {
  if (!db) return 0;
  return db.collection('memories').countDocuments();
}

export async function recentMemories(limit = 12): Promise<unknown[]> {
  if (!db) return [];
  return db
    .collection('memories')
    .find({}, { projection: { title: 1, tags: 1, agent: 1, createdAt: 1, confidence: 1 } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
}

export async function recordTask(task: Task): Promise<void> {
  if (!db) return;
  await db.collection('tasks').updateOne(
    { id: task.id },
    { $set: task },
    { upsert: true },
  );
}

export async function recentTasks(limit = 20): Promise<Task[]> {
  if (!db) return [];
  const rows = await db
    .collection('tasks')
    .find({}, { projection: { _id: 0 } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
  return rows as unknown as Task[];
}
