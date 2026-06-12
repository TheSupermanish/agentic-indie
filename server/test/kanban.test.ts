// Agentic Office server · kanban store tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KanbanStore } from '../src/kanban.ts';
import { flush } from './util.ts';

test('creates cards and moves them by id, room, and title', () => {
  const store = new KanbanStore(null);
  const a = store.create({ title: 'Mission A', column: 'inbox', roomId: 'r1' });
  const b = store.create({ title: 'Subtask for Byte', assignee: 'Byte', roomId: 'r1' });
  assert.equal(a.id, 'kb-1');
  assert.equal(b.column, 'planned');

  // by id
  assert.equal(store.move({ id: b.id }, 'in_progress').column, 'in_progress');
  // by room: targets the oldest card of the room (the mission card)
  assert.equal(store.move({ roomId: 'r1' }, 'review').id, a.id);
  // by exact title, case-insensitive
  assert.equal(store.move({ title: 'mission a' }, 'done').id, a.id);
  // unknown card is a hard error (the agent tool surfaces it to the model)
  assert.throws(() => store.move({ id: 'kb-99' }, 'done'), /no kanban card/);
});

test('notifies observers and persists across restarts', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'kanban-')), 'kanban.json');
  const store = new KanbanStore(file);
  let snapshots = 0;
  store.onChange(() => snapshots++);
  store.create({ title: 'Persisted card', roomId: 'r9' });
  store.move({ roomId: 'r9' }, 'in_progress', 'started');
  assert.equal(snapshots, 2);

  await flush(350); // debounced write
  const reloaded = new KanbanStore(file);
  const cards = reloaded.list();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].column, 'in_progress');
  assert.equal(cards[0].note, 'started');
  // id sequence continues after reload instead of colliding
  assert.equal(reloaded.create({ title: 'Next' }).id, 'kb-2');
});
