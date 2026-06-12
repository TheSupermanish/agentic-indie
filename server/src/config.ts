// Agentic Office server · configuration.
// Reads an optional .env file at the repo root, then environment variables.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, '..', '..');
export const WORKSPACE_DIR = join(here, '..', 'workspace');
export const SERVER_DATA_DIR = join(here, '..', 'data');

function loadDotEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const raw = readFileSync(join(REPO_ROOT, '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      out[m[1]] = v;
    }
  } catch {
    // no .env file, that is fine
  }
  return out;
}

const dotenv = loadDotEnv();
const get = (key: string, fallback = ''): string => process.env[key] ?? dotenv[key] ?? fallback;

export const CONFIG = {
  port: Number(get('PORT', '8123')),
  // local Docker Mongo by default; paste a mongodb+srv:// Atlas URI in .env for the real thing
  mongoUri: get('MONGODB_URI', 'mongodb://localhost:27017'),
  dbName: get('MONGODB_DB', 'agentic_office'),
  // empty means "let Gemini CLI use its default model"; set GEMINI_MODEL to pin one
  geminiModel: get('GEMINI_MODEL', ''),
  // 'gemini' for the real CLI, 'mock' for a scripted offline runner
  runner: get('RUNNER', 'gemini'),
  missionTimeoutMs: Number(get('MISSION_TIMEOUT_MS', '240000')),
  geminiApiKey: get('GEMINI_API_KEY', ''),
  // Band coordination layer: 'mock' = in-process hub, 'live' = app.band.ai
  bandMode: get('BAND_MODE', 'mock'),
  bandRestUrl: get('BAND_REST_URL', 'https://app.band.ai/api/v1'),
  bandWsUrl: get('BAND_WS_URL', 'wss://app.band.ai/api/v1/socket/websocket'),
  // AI/ML API inference: 'mock' = scripted crew (no key needed), 'live' = api.aimlapi.com
  llmMode: get('LLM_MODE', 'mock'),
  aimlApiKey: get('AIMLAPI_KEY', ''),
  aimlBaseUrl: get('AIMLAPI_BASE_URL', 'https://api.aimlapi.com/v1'),
} as const;

/** Per-crew-member Band credentials, e.g. BAND_NOVA_AGENT_ID / BAND_NOVA_API_KEY. */
export function bandCredsFor(name: string): { agentId: string; apiKey: string } | null {
  const prefix = `BAND_${name.toUpperCase()}_`;
  const agentId = get(`${prefix}AGENT_ID`);
  const apiKey = get(`${prefix}API_KEY`);
  return agentId && apiKey ? { agentId, apiKey } : null;
}
