// Agentic Office server · AI/ML API client (api.aimlapi.com, OpenAI-compatible).
// One client powers every crew member: chat completions with tool calling, plus embeddings
// for the knowledge base. Rate limits are fair-use and unpublished, so all calls go through
// a concurrency semaphore and retry 429/5xx with exponential backoff.

import { CONFIG } from './config.ts';

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: ChatRole;
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ChatTool {
  type: 'function';
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ChatTool[];
  toolChoice?: 'auto' | 'none' | 'required';
  temperature?: number;
  maxTokens?: number;
}

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string;
  usage: { promptTokens: number; completionTokens: number };
}

export class LlmError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
  }
}

export interface LlmClientOptions {
  apiKey?: string;
  baseUrl?: string;
  maxConcurrent?: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  fetchFn?: typeof fetch;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Simple counting semaphore; parallel agents must not burst the fair-use limits. */
class Semaphore {
  private max: number;
  private active = 0;
  private waiters: Array<() => void> = [];

  constructor(max: number) {
    this.max = max;
  }

  async acquire(): Promise<() => void> {
    while (this.active >= this.max) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      this.waiters.shift()?.();
    };
  }
}

interface RawChatResponse {
  choices?: Array<{
    message?: { content?: string | null; tool_calls?: ToolCall[] };
    finish_reason?: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

interface RawEmbeddingResponse {
  data?: Array<{ index?: number; embedding?: number[] }>;
}

export class LlmClient {
  private apiKey: string;
  private baseUrl: string;
  private semaphore: Semaphore;
  private maxAttempts: number;
  private baseBackoffMs: number;
  private fetchFn: typeof fetch;
  /** running token totals, for keeping an eye on the $10 hackathon budget */
  totalUsage = { promptTokens: 0, completionTokens: 0, requests: 0 };

  constructor(opts: LlmClientOptions = {}) {
    this.apiKey = opts.apiKey ?? CONFIG.aimlApiKey;
    this.baseUrl = (opts.baseUrl ?? CONFIG.aimlBaseUrl).replace(/\/+$/, '');
    this.semaphore = new Semaphore(opts.maxConcurrent ?? 4);
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.baseBackoffMs = opts.baseBackoffMs ?? 1000;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const body: Record<string, unknown> = { model: req.model, messages: req.messages };
    if (req.tools?.length) {
      body.tools = req.tools;
      body.tool_choice = req.toolChoice ?? 'auto';
    }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.maxTokens !== undefined) body.max_tokens = req.maxTokens;

    const raw = await this.post<RawChatResponse>('/chat/completions', body);
    const choice = raw.choices?.[0];
    if (!choice) throw new LlmError('AI/ML API returned no choices');
    const usage = {
      promptTokens: raw.usage?.prompt_tokens ?? 0,
      completionTokens: raw.usage?.completion_tokens ?? 0,
    };
    this.totalUsage.promptTokens += usage.promptTokens;
    this.totalUsage.completionTokens += usage.completionTokens;
    this.totalUsage.requests++;
    return {
      content: choice.message?.content ?? '',
      toolCalls: choice.message?.tool_calls ?? [],
      finishReason: choice.finish_reason ?? '',
      usage,
    };
  }

  async embed(input: string[], model = 'text-embedding-3-small'): Promise<number[][]> {
    if (input.length === 0) return [];
    const raw = await this.post<RawEmbeddingResponse>('/embeddings', { model, input });
    const rows = raw.data ?? [];
    if (rows.length !== input.length) {
      throw new LlmError(`AI/ML API embeddings: expected ${input.length} vectors, got ${rows.length}`);
    }
    return rows
      .map((row, i) => ({ index: row.index ?? i, embedding: row.embedding ?? [] }))
      .sort((a, b) => a.index - b.index)
      .map((row) => row.embedding);
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    if (!this.apiKey) {
      throw new LlmError('AIMLAPI_KEY missing in .env (see docs/hackathon/SETUP.md section 2)');
    }
    const release = await this.semaphore.acquire();
    try {
      let lastErr: unknown = new Error('unreachable');
      for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
        if (attempt > 0) {
          await sleep(this.baseBackoffMs * 2 ** (attempt - 1) * (1 + Math.random() * 0.25));
        }
        let res: Response;
        try {
          res = await this.fetchFn(`${this.baseUrl}${path}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        } catch (err) {
          lastErr = err;
          continue;
        }
        if (res.ok) return (await res.json()) as T;
        const text = await res.text().catch(() => '');
        lastErr = this.describeError(res.status, path, text);
        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '');
          if (Number.isFinite(retryAfter) && retryAfter > 0) await sleep(retryAfter * 1000);
          continue;
        }
        break;
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    } finally {
      release();
    }
  }

  private describeError(status: number, path: string, text: string): LlmError {
    const detail = `AI/ML API POST ${path} -> ${status} ${text.slice(0, 300)}`;
    if (status === 401) {
      return new LlmError(`${detail} (key invalid or not enabled; enable it at aimlapi.com/app/keys)`, status);
    }
    if (status === 403) {
      return new LlmError(`${detail} (out of credits or key spend limit reached, not an auth problem)`, status);
    }
    return new LlmError(detail, status);
  }
}

let shared: LlmClient | null = null;

/** App-wide client (one semaphore across the whole crew). */
export function sharedLlm(): LlmClient {
  shared ??= new LlmClient();
  return shared;
}
