// Agentic Office server · tests for the AI/ML API client (injected fetch, no network).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LlmClient, LlmError } from '../src/llm.ts';

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(responses: Array<() => Response>, captured: Captured[] = []): typeof fetch {
  let i = 0;
  return (async (url: unknown, init?: RequestInit) => {
    captured.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    const make = responses[Math.min(i, responses.length - 1)];
    i++;
    return make();
  }) as typeof fetch;
}

const chatResponse = (content: string) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content, tool_calls: [] }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    }),
    { status: 200 },
  );

test('chat sends an OpenAI-compatible request and parses the result', async () => {
  const captured: Captured[] = [];
  const client = new LlmClient({
    apiKey: 'aiml-key',
    baseUrl: 'https://api.aimlapi.com/v1',
    fetchFn: fakeFetch([() => chatResponse('hello office')], captured),
  });
  const result = await client.chat({
    model: 'anthropic/claude-sonnet-4.6',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [{ type: 'function', function: { name: 'move_card', parameters: { type: 'object' } } }],
    toolChoice: 'auto',
    temperature: 0.4,
    maxTokens: 900,
  });

  assert.equal(captured[0].url, 'https://api.aimlapi.com/v1/chat/completions');
  assert.equal(captured[0].headers.Authorization, 'Bearer aiml-key');
  assert.equal(captured[0].body.model, 'anthropic/claude-sonnet-4.6');
  assert.equal(captured[0].body.tool_choice, 'auto');
  assert.equal(captured[0].body.max_tokens, 900);
  assert.equal(captured[0].body.temperature, 0.4);
  assert.equal(result.content, 'hello office');
  assert.equal(result.finishReason, 'stop');
  assert.deepEqual(client.totalUsage, { promptTokens: 11, completionTokens: 7, requests: 1 });
});

test('parses tool calls', async () => {
  const client = new LlmClient({
    apiKey: 'k',
    fetchFn: fakeFetch([
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    { id: 'c1', type: 'function', function: { name: 'recall', arguments: '{"q":"cats"}' } },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200 },
        ),
    ]),
  });
  const result = await client.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].function.name, 'recall');
  assert.equal(result.finishReason, 'tool_calls');
});

test('retries 429 then succeeds', async () => {
  const captured: Captured[] = [];
  const client = new LlmClient({
    apiKey: 'k',
    baseBackoffMs: 1,
    fetchFn: fakeFetch(
      [() => new Response('slow down', { status: 429 }), () => chatResponse('ok')],
      captured,
    ),
  });
  const result = await client.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.content, 'ok');
  assert.equal(captured.length, 2);
});

test('401 fails fast with the enable-your-key hint', async () => {
  const captured: Captured[] = [];
  const client = new LlmClient({
    apiKey: 'k',
    baseBackoffMs: 1,
    fetchFn: fakeFetch([() => new Response('unauthorized', { status: 401 })], captured),
  });
  await assert.rejects(
    client.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'x' }] }),
    (err: unknown) => {
      assert.ok(err instanceof LlmError);
      assert.equal(err.status, 401);
      assert.match(err.message, /enable/);
      return true;
    },
  );
  assert.equal(captured.length, 1, '401 must not be retried');
});

test('missing key fails with a setup pointer before any network call', async () => {
  const captured: Captured[] = [];
  const client = new LlmClient({ apiKey: '', fetchFn: fakeFetch([() => chatResponse('x')], captured) });
  await assert.rejects(
    client.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'x' }] }),
    /AIMLAPI_KEY missing/,
  );
  assert.equal(captured.length, 0);
});

test('embeddings preserve input order via the index field', async () => {
  const client = new LlmClient({
    apiKey: 'k',
    fetchFn: fakeFetch([
      () =>
        new Response(
          JSON.stringify({
            data: [
              { index: 1, embedding: [0.2] },
              { index: 0, embedding: [0.1] },
            ],
          }),
          { status: 200 },
        ),
    ]),
  });
  const vectors = await client.embed(['first', 'second']);
  assert.deepEqual(vectors, [[0.1], [0.2]]);
});

test('semaphore caps concurrent requests', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const slowFetch = (async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 20));
    inFlight--;
    return chatResponse('done');
  }) as typeof fetch;
  const client = new LlmClient({ apiKey: 'k', maxConcurrent: 2, fetchFn: slowFetch });
  await Promise.all(
    Array.from({ length: 6 }, () =>
      client.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'x' }] }),
    ),
  );
  assert.ok(maxInFlight <= 2, `expected at most 2 in flight, saw ${maxInFlight}`);
});
