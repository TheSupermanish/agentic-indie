// Agentic Office server · business-file tools for the crew.
// Deliverables (code, copy, briefs, reports) are written as real files into the
// mission's folder and browsable from the office filing cabinet.

import type { FileStore } from '../files.ts';
import type { ExtraTool } from './agent.ts';

export function fileTools(store: FileStore): ExtraTool[] {
  return [
    {
      def: {
        type: 'function',
        function: {
          name: 'file_write',
          description:
            'Write a deliverable (markdown, code, copy...) as a file in this mission\'s business folder. Overwrites the file if it exists.',
          parameters: {
            type: 'object',
            properties: {
              filename: { type: 'string', description: 'e.g. launch-copy.md or pricing.js' },
              content: { type: 'string' },
            },
            required: ['filename', 'content'],
          },
        },
      },
      exec: async (args, msg) => {
        try {
          const saved = store.save(msg.roomId, String(args.filename ?? ''), String(args.content ?? ''));
          return { text: `saved files/${saved.room}/${saved.name} (${saved.size} bytes)`, ok: true };
        } catch (err) {
          return { text: `error: ${err instanceof Error ? err.message : String(err)}`, ok: false };
        }
      },
    },
    {
      def: {
        type: 'function',
        function: {
          name: 'file_list',
          description: 'List the business files saved for this mission.',
          parameters: { type: 'object', properties: {} },
        },
      },
      exec: async (_args, msg) => {
        const files = store.list(msg.roomId);
        if (files.length === 0) return { text: 'no files for this mission yet', ok: true };
        return { text: files.map((f) => `${f.name} (${f.size} bytes)`).join('\n'), ok: true };
      },
    },
  ];
}
