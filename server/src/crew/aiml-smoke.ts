// Agentic Office server · AI/ML API smoke test.
// Validates that every model the crew uses exists in the live catalog, and (if a
// key is configured) that the key actually works for a chat + an embedding call.
// Run: npm run aiml:smoke

import { CONFIG } from '../config.ts';
import { LlmClient } from '../llm.ts';
import { CREW } from './roles.ts';

const EMBED_MODEL = 'text-embedding-3-small';
const wanted = [...new Set([...CREW.map((m) => m.model), EMBED_MODEL])];

console.log(`AI/ML API smoke test against ${CONFIG.aimlBaseUrl}\n`);

// 1. catalog check (no key needed): GET {host}/models
const catalogUrl = CONFIG.aimlBaseUrl.replace(/\/v1\/?$/, '') + '/models';
let catalog = new Set<string>();
try {
  const res = await fetch(catalogUrl, { signal: AbortSignal.timeout(20000) });
  const data = (await res.json()) as { data?: unknown[] } | unknown[];
  const items = Array.isArray(data) ? data : (data.data ?? []);
  for (const m of items as Array<Record<string, unknown>>) {
    for (const k of ['id', 'name', 'slug']) {
      if (typeof m?.[k] === 'string') catalog.add(m[k] as string);
    }
  }
  console.log(`catalog: ${catalog.size} models\n`);
} catch (err) {
  console.log(`could not fetch catalog (${String(err)}); skipping ID validation\n`);
}

let allKnown = true;
console.log('crew model IDs:');
for (const id of wanted) {
  const ok = catalog.size === 0 || catalog.has(id);
  if (!ok) allKnown = false;
  console.log(`  ${ok ? '+' : '!'} ${id}${ok ? '' : '  <-- NOT in catalog'}`);
}

// 2. live key check (chat + embedding) if a key is configured
if (!CONFIG.aimlApiKey) {
  console.log('\nAIMLAPI_KEY not set: skipping live calls. Set it in .env to verify the key (SETUP.md section 2).');
  process.exit(allKnown ? 0 : 1);
}

const client = new LlmClient({ maxAttempts: 2 });
let liveOk = true;
const chatModel = CREW[0].model;
try {
  const r = await client.chat({
    model: chatModel,
    messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
    maxTokens: 16,
  });
  console.log(`\nchat (${chatModel}): ok -> "${r.content.trim().slice(0, 40)}" (${r.usage.promptTokens}+${r.usage.completionTokens} tok)`);
} catch (err) {
  liveOk = false;
  console.log(`\nchat (${chatModel}): FAILED ${String(err)}`);
}
try {
  const [vec] = await client.embed(['hello office'], EMBED_MODEL);
  console.log(`embedding (${EMBED_MODEL}): ok -> ${vec.length} dims`);
} catch (err) {
  liveOk = false;
  console.log(`embedding (${EMBED_MODEL}): FAILED ${String(err)}`);
}

console.log(liveOk && allKnown ? '\nAI/ML API is ready.' : '\nAI/ML API has problems above.');
process.exit(liveOk && allKnown ? 0 : 1);
