// Agentic Office server · kanban tools exposed to every crew agent.
// Cards usually belong to the mission room the agent is speaking in, so
// kanban_move works without an id: it targets this room's card.

import { isKanbanColumn, KANBAN_COLUMNS, type KanbanStore } from '../kanban.ts';
import type { ExtraTool } from './agent.ts';

export function kanbanTools(store: KanbanStore): ExtraTool[] {
  return [
    {
      def: {
        type: 'function',
        function: {
          name: 'kanban_create',
          description: 'Add a task card to the office kanban board (the whiteboard).',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              assignee: { type: 'string', description: 'crew member name' },
              column: { type: 'string', enum: [...KANBAN_COLUMNS] },
            },
            required: ['title'],
          },
        },
      },
      exec: async (args, msg) => {
        const title = String(args.title ?? '').trim();
        if (!title) return { text: 'error: title required', ok: false };
        const column = isKanbanColumn(args.column) ? args.column : 'planned';
        const card = store.create({
          title,
          column,
          assignee: typeof args.assignee === 'string' ? args.assignee : undefined,
          roomId: msg.roomId,
        });
        return { text: `created ${card.id}: "${card.title}" [${card.column}]`, ok: true };
      },
    },
    {
      def: {
        type: 'function',
        function: {
          name: 'kanban_move',
          description: 'Move a kanban card to a column. Omit id to move this mission\'s card.',
          parameters: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              column: { type: 'string', enum: [...KANBAN_COLUMNS] },
              note: { type: 'string', description: 'optional short status note' },
            },
            required: ['column'],
          },
        },
      },
      exec: async (args, msg) => {
        if (!isKanbanColumn(args.column)) {
          return { text: `error: column must be one of ${KANBAN_COLUMNS.join(', ')}`, ok: false };
        }
        try {
          const card = store.move(
            { id: typeof args.id === 'string' ? args.id : undefined, roomId: msg.roomId },
            args.column,
            typeof args.note === 'string' ? args.note : undefined,
          );
          return { text: `moved ${card.id} "${card.title}" to ${card.column}`, ok: true };
        } catch (err) {
          return { text: `error: ${err instanceof Error ? err.message : String(err)}`, ok: false };
        }
      },
    },
    {
      def: {
        type: 'function',
        function: {
          name: 'kanban_list',
          description: 'List the kanban cards for this mission room.',
          parameters: { type: 'object', properties: {} },
        },
      },
      exec: async (_args, msg) => {
        const cards = store.byRoom(msg.roomId);
        if (cards.length === 0) return { text: 'no cards for this room yet', ok: true };
        return {
          text: cards.map((c) => `${c.id} [${c.column}] "${c.title}"${c.assignee ? ` @${c.assignee}` : ''}`).join('\n'),
          ok: true,
        };
      },
    },
  ];
}
