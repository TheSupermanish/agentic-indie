// Agentic Office server · knowledge base tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KnowledgeStore, type EmbedFn } from '../src/knowledge.ts';
import { flush } from './util.ts';

test('keyword search works without any embedding function', async () => {
  const store = new KnowledgeStore(null, null);
  await store.save({ title: 'Launch copy tone', content: 'Playful, concrete pitch beats abstract claims', tags: ['copy'], agent: 'Tofu' });
  await store.save({ title: 'Deploy checklist', content: 'No-cache headers so stale CSS never outlives a deploy', tags: ['ops'], agent: 'Byte' });

  const hits = await store.search('what tone for launch copy?');
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].entry.title, 'Launch copy tone');
  assert.equal((await store.search('quantum blockchains')).length, 0);
});

test('embedding search ranks by cosine similarity and blends keywords', async () => {
  // toy embedding: [cat-ness, ops-ness]
  const fakeEmbed: EmbedFn = async (texts) =>
    texts.map((t) => [/cat|kitten/i.test(t) ? 1 : 0.01, /deploy|cache/i.test(t) ? 1 : 0.01]);
  const store = new KnowledgeStore(null, fakeEmbed);
  await store.save({ title: 'Kitten onboarding', content: 'All about cats', agent: 'Mochi' });
  await store.save({ title: 'Cache rules', content: 'Deploy with no-cache', agent: 'Byte' });

  const hits = await store.search('how do we handle a deploy?');
  assert.equal(hits[0].entry.title, 'Cache rules');
  const catHits = await store.search('kitten facts');
  assert.equal(catHits[0].entry.title, 'Kitten onboarding');
});

test('a failing embedder never loses the entry', async () => {
  const broken: EmbedFn = async () => {
    throw new Error('429 slow down');
  };
  const store = new KnowledgeStore(null, broken);
  const entry = await store.save({ title: 'Survivor', content: 'still findable by keywords', agent: 'Nova' });
  assert.equal(entry.embedding, undefined);
  assert.equal((await store.search('findable keywords survivor'))[0]?.entry.id, entry.id);
});

test('persists across restarts and keeps the id sequence', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'knowledge-')), 'knowledge.json');
  const store = new KnowledgeStore(file, null);
  let saves = 0;
  store.onSave(() => saves++);
  await store.save({ title: 'First', content: 'one', agent: 'Nova' });
  assert.equal(saves, 1);
  await flush(350);

  const reloaded = new KnowledgeStore(file, null);
  assert.equal(reloaded.count(), 1);
  assert.equal((await reloaded.save({ title: 'Second', content: 'two', agent: 'Beep' })).id, 'kn-2');
});
