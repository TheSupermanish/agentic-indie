// Agentic Office server · business file store tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore } from '../src/files.ts';

const fresh = () => new FileStore(mkdtempSync(join(tmpdir(), 'files-')));

test('saves, lists, and reads mission deliverables', () => {
  const store = fresh();
  const saved = store.save('room-7', 'launch-copy.md', '# Six tiny agents\nOne real company.');
  assert.equal(saved.room, 'room-7');
  assert.ok(saved.size > 0);

  store.save('room-7', 'pricing.js', 'export const price = 9;');
  store.save('room-8', 'other.md', 'different mission');

  assert.deepEqual(store.list('room-7').map((f) => f.name).sort(), ['launch-copy.md', 'pricing.js']);
  assert.equal(store.list().length, 3);
  assert.match(store.read('room-7', 'launch-copy.md'), /Six tiny agents/);
});

test('rejects traversal and junk filenames', () => {
  const store = fresh();
  for (const bad of ['../evil.md', '..', '.env', 'a/b.md', 'nul\0.md', 'x'.repeat(90) + '.md', '']) {
    assert.throws(() => store.save('room-1', bad, 'x'), /invalid filename|escapes/, `should reject ${JSON.stringify(bad)}`);
  }
  assert.throws(() => store.read('room-1', '../../etc/passwd'), /invalid filename|escapes/);
  assert.throws(() => store.save('room-1', 'big.md', 'x'.repeat(100_001)), /too large/);
});

test('notifies observers on save', () => {
  const store = fresh();
  const seen: string[] = [];
  store.onSave((f) => seen.push(`${f.room}/${f.name}`));
  store.save('room-2', 'note.md', 'hello');
  assert.deepEqual(seen, ['room-2/note.md']);
});
