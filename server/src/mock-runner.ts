// Agentic Office server · offline runner for demos and pipeline tests.
// Plays a believable scripted mission so the office animates without
// Gemini auth or network. Enable with RUNNER=mock.

import type { MissionEvent, MissionResult, MissionRunner } from './types.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class MockRunner implements MissionRunner {
  name = 'mock';

  async run({ prompt, onEvent }: { prompt: string; onEvent: (e: MissionEvent) => void }): Promise<MissionResult> {
    const mission = (prompt.match(/MISSION: (.*)/) ?? [])[1] ?? 'the task';
    await sleep(900);
    onEvent({ kind: 'recalled', label: 'find' });
    await sleep(1400);
    const lines = [
      `# Working on: ${mission.slice(0, 60)}\n`,
      'Checked the team knowledge base for prior work...\n',
      'No exact match found, researching fresh.\n',
      'Gathering facts and drafting a solution...\n',
      'Cross-checking the key claims...\n',
      'Writing up the final answer now.\n',
    ];
    for (const line of lines) {
      onEvent({ kind: 'text', text: line });
      await sleep(700);
    }
    onEvent({ kind: 'tool', label: 'google_web_search' });
    await sleep(1200);
    onEvent({ kind: 'saved', label: 'insert-many' });
    await sleep(800);
    const response = `## Mock mission report\n\nThis is the offline mock runner (RUNNER=mock), so no real research happened.\n\nMission received: ${mission}\n\nSwitch RUNNER to gemini (the default) and authenticate Gemini CLI to see real work here.`;
    onEvent({ kind: 'text', text: response });
    return { ok: true, response, memorySaved: true, memoryReused: true };
  }
}
