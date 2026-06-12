// Agentic Office server · knowledge base tools for the crew.
// kb_recall before working, kb_save after finishing something reusable.
// Saves are also mirrored into Band's org-scoped memories, best effort.

import type { KnowledgeStore } from '../knowledge.ts';
import type { ExtraTool } from './agent.ts';

export function kbTools(store: KnowledgeStore): ExtraTool[] {
  return [
    {
      def: {
        type: 'function',
        function: {
          name: 'kb_recall',
          description:
            'Search the office knowledge base (the bookshelf) for past work and insights relevant to a query. Always try this before starting non-trivial work.',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string' } },
            required: ['query'],
          },
        },
      },
      exec: async (args) => {
        const query = String(args.query ?? '').trim();
        if (!query) return { text: 'error: query required', ok: false };
        const hits = await store.search(query, 5);
        if (hits.length === 0) return { text: 'nothing relevant on the shelf yet', ok: true };
        return {
          text: hits
            .map(
              (h) =>
                `${h.entry.id} (${h.score.toFixed(2)}, by ${h.entry.agent}) ${h.entry.title}\n${h.entry.content.slice(0, 240)}`,
            )
            .join('\n---\n'),
          ok: true,
        };
      },
    },
    {
      def: {
        type: 'function',
        function: {
          name: 'kb_save',
          description:
            'Save one concise, reusable insight or deliverable summary to the office knowledge base (the bookshelf).',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              content: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } },
            },
            required: ['title', 'content'],
          },
        },
      },
      exec: async (args, msg, helper) => {
        const title = String(args.title ?? '').trim();
        const content = String(args.content ?? '').trim();
        if (!title || !content) return { text: 'error: title and content required', ok: false };
        const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const entry = await store.save({
          title,
          content,
          tags,
          agent: helper.agentName,
          roomId: msg.roomId,
        });
        // structured context exchange through Band, best effort
        helper.connection
          .storeMemory(`${title}\n${content}`.slice(0, 1000), { tags, source: 'agentic-office-kb' })
          .catch(() => {});
        return { text: `saved ${entry.id}: "${entry.title}"`, ok: true };
      },
    },
  ];
}
