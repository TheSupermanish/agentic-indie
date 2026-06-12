# AI/ML API (aimlapi.com) research notes

Researched 2026-06-13 for the hackathon (sponsor, $10 credits per person). Goal: use it as the
inference layer for multiple autonomous agents (planning, writing, review, research) in a Node.js
app, plus embeddings for a knowledge base.

## What it is

Unified, OpenAI-compatible API gateway to 400+ models (text/LLM, embeddings, image, video, music,
voice, 3D, vision) from OpenAI, Anthropic, Google, Meta, DeepSeek, Alibaba, xAI, Mistral, and more.
One API key, one base URL, one billing pool of credits across all models.

## Core integration facts

- Base URL: `https://api.aimlapi.com/v1` (OpenAI-compatible)
- Chat completions: `POST https://api.aimlapi.com/v1/chat/completions`
- Embeddings: `POST https://api.aimlapi.com/v1/embeddings`
- Model list (no auth required): `GET https://api.aimlapi.com/models`
- Auth header: `Authorization: Bearer <YOUR_AIMLAPI_KEY>`
- Get a key: sign up at https://aimlapi.com/app/sign-up then https://aimlapi.com/app/keys
  (make sure the key is enabled in the UI; per-key USD spending limits can be set)
- Works with the official OpenAI SDKs (Python and Node.js) by overriding `baseURL`.
  Caveat: video and voice/speech (STT/TTS) models are NOT callable through the OpenAI SDK;
  chat, streaming, embeddings, and image generation are.
- Request/response shapes are the standard OpenAI ones (`messages`, `choices[0].message.content`,
  `usage`, etc.). Docs note params can vary per model, check each model's page for its exact schema.

## Streaming

- Standard OpenAI-style SSE streaming via `stream: true`.
- Docs state all text models support streaming.

## Function / tool calling

- OpenAI-style `tools` array (`{ type: "function", function: { name, description, parameters } }`)
  plus `tool_choice: "auto"`; model returns `tool_calls` with stringified JSON arguments.
- Supported on 40+ models: Claude Opus/Sonnet 4.x, GPT-4o/o1/o3/GPT-5 family, Gemini 2.5/3.x,
  Llama 3.3, DeepSeek, Qwen, Mistral, Grok.
- Standard loop: call with tools -> parse tool_calls -> run function -> append tool result message
  -> call again.

## Current top chat models (exact id strings)

Anthropic Claude:
- `anthropic/claude-opus-4-8`, `anthropic/claude-opus-4-7`
- `anthropic/claude-sonnet-4.6` (also `anthropic/claude-sonnet-4-6-20260218`)
- `anthropic/claude-haiku-4.5` (also `claude-haiku-4-5`)
- Older: `anthropic/claude-opus-4.1`, `anthropic/claude-sonnet-4`, `claude-sonnet-4-5`

OpenAI:
- GPT-5 family up through `openai/gpt-5-5-pro`; `gpt-4o-2024-08-06`, `gpt-4o-mini`,
  `o1`, `openai/o3-2025-04-16`, `o3-mini`, `openai/o3-pro`, `openai/o4-mini-2025-04-16`,
  `openai/gpt-4.1-2025-04-14`, search variants `gpt-4o-search-preview`

Google:
- `google/gemini-2.5-flash`, `google/gemini-2.5-pro`, `google/gemini-3-flash-preview`,
  `google/gemini-3-1-pro-preview`, `google/gemini-3-5-flash`
- Gemma: `google/gemma-3-4b-it` / `-12b-it` / `-27b-it`, `google/gemma-4-31b-it`

Meta Llama:
- `meta-llama/Llama-3.3-70B-Instruct-Turbo`, `meta-llama/llama-3.3-70b-versatile`

DeepSeek:
- `deepseek/deepseek-chat` (aka `deepseek-chat`), `deepseek/deepseek-r1`, `deepseek-reasoner`,
  `deepseek/deepseek-chat-v3.1` ... `deepseek/deepseek-v4-flash`

Others: Qwen (`qwen-plus`, `qwen-turbo`, `alibaba/qwen3-*` up to `alibaba/qwen3.7-plus`),
xAI Grok (`x-ai/grok-3-beta`, `x-ai/grok-4-07-09`, ...), Mistral (`mistralai/mistral-nemo`),
MiniMax (`minimax/m1` ... `minimax/minimax-m3`).

Note: many models have several alias ids (e.g. `anthropic/claude-sonnet-4.5`,
`claude-sonnet-4-5`, `claude-sonnet-4-5-20250929`). Use the id verbatim from
`GET https://api.aimlapi.com/models` to be safe.

## Embeddings

Endpoint: `POST https://api.aimlapi.com/v1/embeddings`
Request: `{ "model": "text-embedding-3-small", "input": "text or array" }` (optional `dimensions`).
Response: OpenAI shape (`data[0].embedding` float array, `usage`).

Available embedding models (id, developer, context):
- `text-embedding-3-small` (OpenAI, 8K) <- best default for our KB, $0.026 / 1M tokens
- `text-embedding-3-large` (OpenAI, 8K)
- `text-embedding-ada-002` (OpenAI, 8K, $0.13 / 1M)
- `voyage-2` (4K), `voyage-large-2` (16K), `voyage-large-2-instruct` (16K), `voyage-code-2` (16K),
  `voyage-law-2` (16K), `voyage-finance-2` (32K), `voyage-multilingual-2` (32K)
- `alibaba/qwen-text-embedding-v3`, `alibaba/qwen-text-embedding-v4` (32K)
- `text-multilingual-embedding-002` (Google, 2K)

## Pricing and how far $10 goes

Credits: 2,000,000 credits = $1, so $10 = 20M credits. Pay-as-you-go, billed per input/output token.
Observed prices run about 1.3x the upstream provider list price (e.g. Claude Sonnet 4.6 at
$3.90/$19.50 vs Anthropic's $3/$15; text-embedding-3-small $0.026 vs OpenAI's $0.02).

Sample prices (per 1M tokens, input / output):
- GPT-5.5 Pro: $39 / $234 (avoid on hackathon budget)
- GPT-5 Chat: $1.625 / $13
- GPT-5 Nano: $0.065 / $0.52
- Claude Opus 4.8: $6.50 / $32.50
- Claude Sonnet 4.6: $3.90 / $19.50
- Claude Haiku 4.5: $1.30 / $6.50
- Gemini 3 Flash: $0.65 / $3.90
- Gemini 3.5 Flash: $3.25 / $23.40
- DeepSeek V4 Pro: $2.262 / $4.524
- Qwen 3.7 Plus: $0.52 / $2.08
- text-embedding-3-small: $0.026 / 1M tokens

Back-of-envelope for a typical agent turn of ~2K input + ~500 output tokens:
- Claude Sonnet 4.6: ~$0.0175/turn -> ~570 turns on $10
- Claude Haiku 4.5: ~$0.0059/turn -> ~1,700 turns
- Gemini 3 Flash: ~$0.0033/turn -> ~3,000 turns
- GPT-5 Nano: ~$0.00039/turn -> ~25,000 turns
- Embeddings are effectively free: $10 buys ~385M tokens with text-embedding-3-small.

Strategy: route planner/reviewer agents to a strong model (Claude Sonnet 4.6 or GPT-5 Chat),
worker/research agents to cheap fast models (Gemini 3 Flash, GPT-5 Nano, DeepSeek, Haiku 4.5),
and use text-embedding-3-small for the KB.

## Rate limits

- No published RPM/TPM numbers. Fair-use policy; 429 "Too Many Requests" on burst or concurrency
  overruns. Docs advise retries with backoff and request queueing. With several agents running in
  parallel, put a small concurrency limiter + exponential backoff in front of all calls.
- 401: missing/invalid/disabled key. 403: out of credits or per-key USD limit hit.

## Minimal Node.js examples

OpenAI SDK (recommended; `npm install openai`):

```js
import OpenAI from "openai";

const api = new OpenAI({
  apiKey: process.env.AIMLAPI_KEY,
  baseURL: "https://api.aimlapi.com/v1",
});

// Chat (any model id works here: Claude, GPT, Gemini, DeepSeek...)
const res = await api.chat.completions.create({
  model: "anthropic/claude-sonnet-4.6",
  messages: [
    { role: "system", content: "You are the planning agent." },
    { role: "user", content: "Break this feature into tasks: ..." },
  ],
  temperature: 0.7,
  max_tokens: 1024,
});
console.log(res.choices[0].message.content);

// Streaming
const stream = await api.chat.completions.create({
  model: "google/gemini-3-flash-preview",
  messages: [{ role: "user", content: "Summarize this doc: ..." }],
  stream: true,
});
for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? "");
}

// Embeddings for the knowledge base
const emb = await api.embeddings.create({
  model: "text-embedding-3-small",
  input: ["chunk one", "chunk two"],
});
console.log(emb.data[0].embedding.length);
```

Raw fetch (no SDK):

```js
const response = await fetch("https://api.aimlapi.com/v1/chat/completions", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.AIMLAPI_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "deepseek/deepseek-chat",
    messages: [{ role: "user", content: "Review this PR diff: ..." }],
    temperature: 0.3,
    max_tokens: 512,
  }),
});
const data = await response.json();
console.log(data.choices[0].message.content);
```

Tool calling (OpenAI shape):

```js
const res = await api.chat.completions.create({
  model: "gpt-4o-2024-08-06",
  messages,
  tools: [{
    type: "function",
    function: {
      name: "search_knowledge_base",
      description: "Semantic search over the team KB",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  }],
  tool_choice: "auto",
});
const calls = res.choices[0].message.tool_calls; // arguments are stringified JSON
```

## Gotchas

- ~30% price markup over going direct to providers; fine for $10 hackathon credits, just budget.
- No published rate limit numbers; expect 429s under multi-agent parallelism, add a queue/backoff.
- Model id aliases vary (slash-prefixed vs bare); validate against `GET /models`.
- Params differ per model ("check the API schema on each model's page"); reasoning models
  (o1/o3, deepseek-reasoner) may ignore or reject `temperature`/`max_tokens` style params.
- OpenAI SDK path does not cover video or voice (STT/TTS) models; use raw REST for those.
- 403 means credits exhausted (or per-key USD limit), not auth failure; watch balance via the
  dashboard Usage/Logs, there is also an account balance service endpoint
  (https://docs.aimlapi.com/api-references/service-endpoints/account-balance.md).
- Key must be enabled in the dashboard UI; new keys can be created at https://aimlapi.com/app/keys.
- Minimum self-serve top-up is $20 if we outgrow the sponsored $10.

## Sources

- https://docs.aimlapi.com
- https://docs.aimlapi.com/quickstart/simple-model.md
- https://docs.aimlapi.com/quickstart/supported-sdks.md
- https://docs.aimlapi.com/api-references/text-models-llm.md
- https://docs.aimlapi.com/api-references/embedding-models.md
- https://docs.aimlapi.com/api-references/model-database.md
- https://docs.aimlapi.com/api-references/service-endpoints/complete-model-list.md
- https://docs.aimlapi.com/capabilities/function-calling.md
- https://docs.aimlapi.com/capabilities/streaming-mode.md
- https://docs.aimlapi.com/errors-and-messages/errors-with-status-code-4xx.md
- https://docs.aimlapi.com/faq/openai-sdk-doesnt-work.md
- https://docs.aimlapi.com/faq/can-i-use-api-in-nodejs.md
- https://aimlapi.com/ai-ml-api-pricing
- https://help.aimlapi.com/article/40-starter-guide
