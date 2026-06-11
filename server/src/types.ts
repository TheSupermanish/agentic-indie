// Agentic Office server · shared types.

export type TaskStatus = 'queued' | 'running' | 'done' | 'error';

export interface Task {
  id: string;
  text: string;
  status: TaskStatus;
  agentId: number;
  agentName: string;
  createdAt: string;
  finishedAt?: string;
  response?: string;
  error?: string;
  memorySaved?: boolean;
  memoryReused?: boolean;
}

export interface MissionEvent {
  kind: 'tool' | 'text' | 'thought' | 'saved' | 'recalled' | 'warn';
  /** short human label, e.g. "find on memories" */
  label?: string;
  /** streamed text chunk */
  text?: string;
}

export interface MissionResult {
  ok: boolean;
  response: string;
  error?: string;
  memorySaved: boolean;
  memoryReused: boolean;
  stats?: unknown;
}

export interface MissionRunner {
  run(opts: {
    prompt: string;
    onEvent: (e: MissionEvent) => void;
  }): Promise<MissionResult>;
  name: string;
}

// keep in sync with AGENT_DEFS in shared/sim.js
export const AGENTS = [
  { id: 0, name: 'Mochi', role: 'Researcher' },
  { id: 1, name: 'Byte', role: 'Engineer' },
  { id: 2, name: 'Pixel', role: 'ML Engineer' },
  { id: 3, name: 'Tofu', role: 'Designer' },
  { id: 4, name: 'Nova', role: 'PM' },
  { id: 5, name: 'Beep', role: 'Data Scientist' },
] as const;
