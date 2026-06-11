// Agentic Office server · the real runner: spawns Gemini CLI headless with the
// MongoDB MCP server attached, and translates its stream-json events into
// office mission events.
//
// gemini -p "<mission>" --output-format stream-json --approval-mode yolo \
//        --allowed-mcp-server-names mongodb [-m model]
//
// The project-scope MCP config lives in server/workspace/.gemini/settings.json
// (trusted, so headless tool calls do not block on confirmations).

import { spawn } from 'node:child_process';
import { CONFIG, WORKSPACE_DIR } from './config.ts';
import type { MissionEvent, MissionResult, MissionRunner } from './types.ts';

function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function pickText(obj: Record<string, unknown>): string {
  // stream-json shapes vary a little between CLI versions; check the usual spots
  for (const key of ['text', 'content', 'response', 'delta', 'message']) {
    const v = obj[key];
    if (typeof v === 'string' && v.length > 0) return v;
    if (v && typeof v === 'object') {
      const inner = pickText(v as Record<string, unknown>);
      if (inner) return inner;
    }
  }
  return '';
}

function pickToolName(obj: Record<string, unknown>): string {
  for (const key of ['name', 'tool_name', 'toolName', 'tool']) {
    const v = obj[key];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  const nested = obj['tool_use'] ?? obj['toolCall'] ?? obj['tool_call'];
  if (nested && typeof nested === 'object') return pickToolName(nested as Record<string, unknown>);
  return 'tool';
}

export class GeminiRunner implements MissionRunner {
  name = 'gemini';

  run({ prompt, onEvent }: { prompt: string; onEvent: (e: MissionEvent) => void }): Promise<MissionResult> {
    return new Promise((resolve) => {
      const args = [
        '-p', prompt,
        '--output-format', 'stream-json',
        '--approval-mode', 'yolo',
        '--allowed-mcp-server-names', 'mongodb',
      ];
      if (CONFIG.geminiModel) args.push('-m', CONFIG.geminiModel);

      const child = spawn('gemini', args, {
        cwd: WORKSPACE_DIR,
        env: {
          ...process.env,
          MDB_MCP_CONNECTION_STRING: CONFIG.mongoUri,
          ...(CONFIG.geminiApiKey ? { GEMINI_API_KEY: CONFIG.geminiApiKey } : {}),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let assistantText = '';
      let finalResponse = '';
      let stderrTail = '';
      let memorySaved = false;
      let memoryReused = false;
      let stats: unknown;
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        onEvent({ kind: 'warn', label: 'mission timed out' });
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5000);
      }, CONFIG.missionTimeoutMs);

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = asString(evt['type']);

        if (type === 'message') {
          const role = asString(evt['role']) || 'assistant';
          const text = pickText(evt);
          if (role === 'assistant' && text) {
            assistantText += text;
            onEvent({ kind: 'text', text });
          }
        } else if (type === 'tool_use' || type === 'tool_call') {
          const name = pickToolName(evt);
          const lower = name.toLowerCase();
          if (lower.includes('insert')) {
            memorySaved = true;
            onEvent({ kind: 'saved', label: name });
          } else if (lower.includes('find') || lower.includes('aggregate') || lower.includes('count')) {
            memoryReused = true; // they at least consulted the knowledge base
            onEvent({ kind: 'recalled', label: name });
          } else {
            onEvent({ kind: 'tool', label: name });
          }
        } else if (type === 'tool_result') {
          // too chatty to surface fully; keep the stream lean
        } else if (type === 'error') {
          onEvent({ kind: 'warn', label: pickText(evt) || 'runner warning' });
        } else if (type === 'result') {
          finalResponse = pickText(evt);
          stats = evt['stats'];
        }
      };

      let buf = '';
      child.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let idx = buf.indexOf('\n');
        while (idx >= 0) {
          handleLine(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
          idx = buf.indexOf('\n');
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: false,
          response: '',
          error: `failed to launch gemini CLI: ${err.message}`,
          memorySaved,
          memoryReused,
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (buf) handleLine(buf);
        const response = finalResponse || assistantText;
        if (code === 0 && response) {
          resolve({ ok: true, response, memorySaved, memoryReused, stats });
        } else {
          resolve({
            ok: false,
            response,
            error: `gemini exited with code ${code}${stderrTail ? `: ${stderrTail.slice(-400)}` : ''}`,
            memorySaved,
            memoryReused,
            stats,
          });
        }
      });
    });
  }
}
