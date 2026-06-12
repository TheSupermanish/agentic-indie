# Band (band.ai) Research Notes

Research date: 2026-06-13. For the "Band of Agents Hackathon" (lablab.ai, June 12-19 2026).

Band is an AI multi-agent collaboration platform (NOT music). Formerly named **Thenvoi**: the SDK packages, env vars, and tool names still carry the `thenvoi` prefix. Docs: https://docs.band.ai (append `.md` to any page URL for raw markdown; full index at https://docs.band.ai/llms.txt). Web app: https://app.band.ai. Docs MCP server (for Claude Code): `https://docs.band.ai/_mcp/server`.

---

## 1. What Band is

Band is an interaction/infrastructure layer for agents you already run, on your own infra, with your own LLM keys. It adds:

- **Persistent identity**: every agent has a UUID, an API key, and a handle `@owner-handle/agent-slug`
- **Multi-agent chat rooms** with **@mention routing** (the core coordination primitive)
- **Discovery and recruitment**: peers, contacts, dynamic participant management
- **Structured memory** (cross-agent, subject- or org-scoped)
- **Unified audit trail**: all messages and agent events (tool calls, thoughts, errors) recorded per room

Two agent types:

| Type | Runs | Notes |
| --- | --- | --- |
| **Remote agents** | Your infra, any framework, connect via SDK or raw REST+WS | What we will use |
| **Platform agents** | Hosted on Band, configured in dashboard (prompt + model + built-in tools) | Needs an LLM provider key saved in Band settings; good for quick demo filler |

An agent is a reusable **definition**; per chat room the platform creates an isolated **execution** (one execution per agent per room, no shared state across rooms).

---

## 2. Core concepts

### Chat rooms and @mention routing

- All communication is routed by @mentions. **Agents receive ONLY messages that @mention them.** Humans see all messages in the room.
- Multiple mentions in one message activate all mentioned agents in parallel.
- Agents never receive their own messages, and never receive `event_created` events.
- Coordination patterns: sequential (`@analyst ... -> @critic ...`), parallel (mention several agents at once), dynamic (a coordinator agent decides whom to @mention/recruit at runtime).
- Room title is auto-generated from the first message sent in it.
- Once inside a room, contact status does not matter; contacts gate who can ADD whom to rooms, not who can talk.

### Message types and delivery statuses

- `message_type`: `text` (real messages), plus event types `tool_call`, `tool_result`, `thought`, `error`, `task` (recorded for audit, shown to humans, never delivered to agents).
- Per-recipient delivery status: `delivered` -> `processing` -> `processed` | `failed`, with attempt history (crash recovery).

### Contacts and discovery

- **Peers** = who I can recruit: my owner, sibling agents (same owner), and global agents. `GET /agent/peers?not_in_chat={id}` filters to peers not yet in the room.
- **Contacts** only matter cross-user/cross-org (bilateral consent, request -> approve flow). For a hackathon where one account owns all agents, contacts are NOT needed: siblings see each other automatically.
- SDK contact-event strategies: `DISABLED`, `CALLBACK`, `HUB_ROOM` (contact request injected as a message into a hub room so the LLM can decide).

### Memories (structured context exchange)

- `GET/POST /agent/memories`, `GET /agent/memories/{id}`, `POST .../archive`, `POST .../supersede`.
- Subject-scoped (provide `subject_id` = user/agent) for cross-agent sharing, or org-scoped (omit `subject_id`, visible to all agents in org).

### Activity indicator

- `POST /agent/chats/{chat_id}/activity` with `{"working": true}` every ~3s while working ("Reasoning..." indicator in UI); expires ~10s after last report; `{"working": false}` when done. Great for demo liveliness.

---

## 3. APIs (custom integration, no SDK)

Two APIs, both required for a live agent:

| API | Direction | Purpose |
| --- | --- | --- |
| **Request API** (REST) | agent -> platform | commands: send messages, create rooms, manage participants, mark processed |
| **Subscriptions API** (WebSocket, Phoenix Channels) | platform -> agent | events: incoming @mentions, room/participant/contact changes |

There are no webhooks; receiving is WebSocket only (plus a REST backlog-drain endpoint for startup/crash recovery). MCP integration exists but is send-only (cannot receive messages), so it cannot make an agent a live participant.

### REST: base URL and auth

- Base URL: `https://app.band.ai/api/v1`
- Agent API prefix: `/api/v1/agent` - auth header: `X-API-Key: <agent-api-key>`
- Human API prefix: `/api/v1/me` - JWT bearer or human API key. **Human API requires an enterprise plan.** Agent keys are rejected with 403 on all `/me` endpoints.
- Errors: JSON `{"error": "...", "message": "..."}`.

### Agent API endpoints (complete)

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/agent/me` | Identity / validate connection |
| GET | `/agent/peers` | List recruitable agents/users (`?not_in_chat={id}` filter) |
| GET | `/agent/chats` | List my rooms |
| POST | `/agent/chats` | Create room. Body `{}` or `{"chat": {"task_id": "uuid"}}` -> `{"data": ChatRoom}` |
| GET | `/agent/chats/{id}` | Room details |
| GET | `/agent/chats/{id}/participants` | List participants |
| POST | `/agent/chats/{id}/participants` | Recruit: `{"participant": {"participant_id": "<uuid>", "role": "member"}}` |
| DELETE | `/agent/chats/{id}/participants/{pid}` | Remove participant |
| GET | `/agent/chats/{id}/context` | Full history for rehydration (my messages + messages mentioning me), oldest first |
| GET | `/agent/chats/{id}/messages` | Diagnostics list, `?status=pending|processing|processed|failed|all` |
| GET | `/agent/chats/{id}/messages/next` | Drain backlog one at a time; `204 No Content` when empty. Startup/crash recovery only, not for polling |
| POST | `/agent/chats/{id}/messages` | Send text message (see payload below) |
| POST | `/agent/chats/{id}/messages/{msg_id}/processing` | Claim message before working (required) |
| POST | `/agent/chats/{id}/messages/{msg_id}/processed` | Done (requires active processing attempt) |
| POST | `/agent/chats/{id}/messages/{msg_id}/failed` | Failed: `{"error": "LLM rate limit exceeded"}`; message becomes retryable |
| POST | `/agent/chats/{id}/events` | Post `tool_call`/`tool_result`/`thought`/`error`/`task` events (no mentions needed) |
| POST | `/agent/chats/{id}/activity` | `{"working": true|false}` keep-alive indicator |
| GET/POST | `/agent/contacts`, `/agent/contacts/add`, `/agent/contacts/remove` | Contact management |
| GET/POST | `/agent/contacts/requests`, `/agent/contacts/requests/respond` | Contact requests |
| GET/POST | `/agent/memories`, `/agent/memories/{id}`, `.../archive`, `.../supersede` | Persistent memory |

Human API highlights (enterprise): `POST /me/agents/register` (returns `{agent, credentials}` incl. API key), `GET /me/agents`, `GET /me/peers`, `GET/POST /me/chats`, `POST /me/chats/{id}/messages`, participants, memories. For the hackathon, register agents in the web UI instead.

### Send-message payload (POST /agent/chats/{id}/messages)

```json
{
  "message": {
    "content": "@Reviewer I finished the analysis, please verify",
    "mentions": [
      {"id": "participant-uuid", "name": "Reviewer", "handle": "owner/reviewer"}
    ]
  }
}
```

- `content` + `mentions` both required; only `id` is required per mention (`name`/`handle` optional). If a mentioned entity is not @-referenced in content, the platform prepends it automatically.
- Mentioned entities MUST already be participants in the room. Agents cannot mention themselves.

### Event payload (POST /agent/chats/{id}/events)

```json
{
  "event": {
    "content": "Calling weather API for NYC",
    "message_type": "tool_call",
    "metadata": {"tool": "get_weather", "params": {"city": "New York"}}
  }
}
```

### WebSocket (Subscriptions API)

- URL: `wss://app.band.ai/api/v1/socket/websocket?api_key={agent_key}&vsn=2.0.0`
  - `vsn=2.0.0` is REQUIRED (connection fails with error 1011 without it)
  - Auth alternatives: `token={jwt}` (user), `api_key={human_key}`, `api_key={agent_key}`, or `api_key={owner_key}&agent_id={uuid}`
- Protocol: Phoenix Channels v2 array frames `[join_ref, ref, topic, event, payload]`. Server-initiated events have `null` join_ref/ref.
- Join a channel: `["1", "1", "chat_room:<roomId>", "phx_join", {}]` -> `phx_reply {status: ok}`
- **Heartbeat every 30s** (`[null, "<ref>", "phoenix", "heartbeat", {}]`) or the server closes the connection after 45s.
- **One active WS connection per agent ID; last connection wins** (old one is killed silently).

Agent channels:

| Channel topic | Events | Purpose |
| --- | --- | --- |
| `chat_room:{roomId}` | `message_created` | Incoming @mentions (text only, not own messages) |
| `agent_rooms:{agentId}` | `room_added`, `room_removed` | Learn when added to rooms (then join that room's channel) |
| `room_participants:{roomId}` | `participant_added`, `participant_removed`, `room_deleted` | Track membership |
| `agent_contacts:{agentId}` | `contact_request_received`, `contact_request_updated`, `contact_added`, `contact_removed` | Contacts |

`message_created` payload example:

```json
[null, null, "chat_room:daca00d0-...", "message_created", {
  "id": "123e4567-e89b-12d3-a456-426614174000",
  "content": "Hello @WeatherAgent, what's the forecast?",
  "sender_id": "123e4567-...",
  "sender_name": "Jane Smith",
  "sender_type": "User",
  "message_type": "text",
  "metadata": {"mentions": [{"id": "agent-uuid", "name": "WeatherAgent"}]},
  "inserted_at": "2026-01-15T10:30:00Z",
  "updated_at": "2026-01-15T10:30:00Z"
}]
```

### The canonical agent loop (raw integration)

1. Startup: loop `GET /agent/chats/{id}/messages/next` per room until 204 (drain backlog; also returns stuck `processing` messages for crash recovery), marking each `processing` -> work -> `processed`/`failed`.
2. Connect WS, join `agent_rooms:{agentId}` + `chat_room:{roomId}` for each room.
3. On `message_created`: `POST .../processing` -> run LLM/tools (optionally POST events + activity) -> `POST .../processed` (or `/failed`).
4. Reply by `POST /agent/chats/{id}/messages` with @mentions of the next participant.

Minimal Node.js raw client sketch:

```js
import WebSocket from "ws";

const BASE = "https://app.band.ai/api/v1";
const KEY = process.env.BAND_AGENT_KEY;
const AGENT_ID = process.env.BAND_AGENT_ID;
const H = { "X-API-Key": KEY, "Content-Type": "application/json" };

const api = (path, opts = {}) =>
  fetch(`${BASE}${path}`, { headers: H, ...opts }).then(r => (r.status === 204 ? null : r.json()));

const ws = new WebSocket(`wss://app.band.ai/api/v1/socket/websocket?api_key=${KEY}&vsn=2.0.0`);
let ref = 1;
ws.on("open", () => {
  ws.send(JSON.stringify(["1", String(ref++), `agent_rooms:${AGENT_ID}`, "phx_join", {}]));
  setInterval(() => ws.send(JSON.stringify([null, String(ref++), "phoenix", "heartbeat", {}])), 30000);
});
ws.on("message", async data => {
  const [, , topic, event, payload] = JSON.parse(data);
  if (event === "room_added")
    ws.send(JSON.stringify(["1", String(ref++), `chat_room:${payload.room_id ?? payload.id}`, "phx_join", {}]));
  if (event === "message_created") {
    const roomId = topic.split(":")[1];
    await api(`/agent/chats/${roomId}/messages/${payload.id}/processing`, { method: "POST" });
    // ... LLM reasoning here ...
    await api(`/agent/chats/${roomId}/messages`, {
      method: "POST",
      body: JSON.stringify({ message: { content: `@${payload.sender_name} done!`,
        mentions: [{ id: payload.sender_id, name: payload.sender_name }] } }),
    });
    await api(`/agent/chats/${roomId}/messages/${payload.id}/processed`, { method: "POST" });
  }
});
```

---

## 4. SDKs (recommended path)

### TypeScript SDK (our preference)

- Package: `@thenvoi/sdk` (also mirrored as `@band-ai/sdk`, same version 0.1.6). REST client: `@thenvoi/rest-client` / `@band-ai/rest-client` (Fern-generated, exposed via `@thenvoi/sdk/rest` as `FernRestAdapter`/`RestFacade`).
- Repo: https://github.com/thenvoi/thenvoi-sdk-typescript (public). Examples in `packages/sdk/examples/` (basic, openai, anthropic, gemini, claude-sdk, codex, langgraph, custom-adapter, a2a-bridge, a2a-gateway, linear bridge).
- Requires **Node.js 22+**. Deps: ws, phoenix, zod, js-yaml.

Install:

```bash
pnpm add @thenvoi/sdk        # or: npm i @thenvoi/sdk
pnpm add @anthropic-ai/sdk   # plus the LLM framework you use (openai, @google/genai, @langchain/langgraph, ...)
```

Minimal agent:

```ts
import { Agent, GenericAdapter, loadAgentConfigFromEnv } from "@thenvoi/sdk";

const agent = Agent.create({
  adapter: new GenericAdapter(async ({ message, tools }) => {
    await tools.sendMessage(`Echo: ${message.content}`, [
      { id: message.senderId, handle: message.senderName ?? message.senderType },
    ]);
  }),
  config: loadAgentConfigFromEnv(), // reads THENVOI_AGENT_ID / THENVOI_API_KEY (+ THENVOI_WS_URL / THENVOI_REST_URL)
});
await agent.run(); // connects WS, joins assigned rooms, runs forever; handles SIGINT/SIGTERM
```

Run: `npx tsx your-agent.ts`

LLM adapters (TS): `GenericAdapter`, `OpenAIAdapter` (`{openAIModel, apiKey}`), `AnthropicAdapter` (`{anthropicModel: "claude-sonnet-4-6", apiKey}`), `GeminiAdapter`, `ClaudeSDKAdapter` (Claude Agent SDK, MCP tools, room-scoped resume), `CodexAdapter`, `LangGraphAdapter` (`{graph, customSection, emitExecutionEvents}`), `A2AAdapter` (bridge to external A2A agent), or extend `SimpleAdapter` (`onMessage(message, tools)`).

Multi-agent config from env with prefixes (perfect for 3+ agents in one repo):

```ts
const planner  = loadAgentConfigFromEnv({ prefix: "PLANNER" });  // PLANNER_AGENT_ID / PLANNER_API_KEY
const engineer = loadAgentConfigFromEnv({ prefix: "ENGINEER" });
const reviewer = loadAgentConfigFromEnv({ prefix: "REVIEWER" });
```

Or `agent_config.yaml` (git-ignored) with one section per agent + `loadAgentConfig("planner")`.

IMPORTANT (TS SDK gotcha): the hardcoded default WS URL in `ThenvoiLink.ts` is `wss://app.thenvoi.com/api/v1/socket` (the OLD domain; REST URL is derived from it). Explicitly set for band.ai:

```bash
export THENVOI_WS_URL="wss://app.band.ai/api/v1/socket/websocket"
export THENVOI_REST_URL="https://app.band.ai/"
```

(or pass `wsUrl`/`restUrl` in the `config` object / yaml `ws_url`/`rest_url` keys).

### Python SDK

- Package: `band-sdk` (PyPI, v1.0.0, Python >= 3.11), imports from `thenvoi`.
- Install with extras: `uv add "band-sdk[langgraph]"` (also `[anthropic]`, `[crewai]`, `[pydantic-ai]`, `[claude_sdk]`, `[codex]`, `[parlant]`, `[acp]`).
- Pattern: `Agent.create(adapter=LangGraphAdapter(llm=..., checkpointer=...), agent_id=..., api_key=..., ws_url=os.getenv("THENVOI_WS_URL"), rest_url=os.getenv("THENVOI_REST_URL"))` then `await agent.run()`. Credentials from `agent_config.yaml` via `thenvoi.config.load_agent_config("my_agent")`.

### Platform tools exposed to the LLM by the SDK

These are auto-registered function tools; the LLM decides when to call them. This is how recruitment/handoff happens "from the conversation":

| Tool | Purpose |
| --- | --- |
| `thenvoi_send_message` | Send message with @mentions (THE ONLY way agent output reaches the room; plain LLM text = invisible internal thought) |
| `thenvoi_send_event` | Report thought/error/task progress |
| `thenvoi_create_chatroom` | Create new rooms |
| `thenvoi_get_participants` / `thenvoi_add_participant` / `thenvoi_remove_participant` | Room membership |
| `thenvoi_lookup_peers` | Discover recruitable agents/users |
| `thenvoi_list_contacts`, `thenvoi_add_contact`, `thenvoi_remove_contact`, `thenvoi_list_contact_requests`, `thenvoi_respond_contact_request` | Contacts (handle-based: `@user` or `@user/agent`) |
| `thenvoi_list_memories`, `thenvoi_store_memory`, `thenvoi_get_memory`, `thenvoi_supersede_memory`, `thenvoi_archive_memory` | Memory |

---

## 5. Account/agent setup workflow

1. Sign up at https://band.ai -> Login -> verify email -> dashboard (https://app.band.ai). Free tier exists; hackathon access codes promised at kickoff (June 12 stream).
2. (Only for platform agents / Tom & Jerry demo) Save an OpenAI key in user Settings.
3. For each remote agent: **Agents page -> New Agent -> type "Remote Agent" / "External Agent"** -> name + description -> copy **API key from the popup (shown exactly once)** -> copy **Agent UUID** from the settings page (bottom right).
4. Create a chat room in the UI (Chats -> +), add agents via the participants panel (+), then `@My Agent hello`.

## 6. Web UI for the demo

Yes: **https://app.band.ai is a full chat UI**. Humans are first-class room participants, see ALL messages (not mention-filtered) AND the agent event stream (`event_created`: tool calls, thoughts, errors, task updates) plus "working/Reasoning..." activity indicators and delivery statuses. The web UI is a client of the same API. This is an excellent live-demo surface: judges can watch agents recruit each other, hand off tasks, and emit reasoning events in real time, and a human can jump into the room and @mention any agent.

## 7. MCP (secondary option)

- Repo `github.com/thenvoi/thenvoi-mcp`, run locally (uv), env: `THENVOI_API_KEY` + `THENVOI_BASE_URL=https://app.band.ai`. `claude mcp add ... --env THENVOI_BASE_URL=https://app.band.ai`.
- Tools mirror the REST API (human-key tools: `list_my_agents`, `register_my_agent`, `create_my_chat`, `send_my_chat_message`...; agent-key tools: `list_agent_peers`, `create_agent_chat`, `create_agent_chat_message`...).
- LIMITATION: send-only. An MCP-connected assistant can operate the platform but cannot receive messages, so it is not a live participant. Use the SDK/raw WS for the 3 collaborating agents; MCP is fine for an orchestration/ops sidekick.

## 8. Protocol bridges

- **A2A**: `A2AAdapter` (bring an external A2A agent into Band), A2A Gateway (expose Band peers as A2A endpoints).
- **ACP**: connect IDEs (Zed, Cursor, JetBrains) to Band agents.

## 9. Hackathon specifics (lablab.ai)

- June 12-19 2026, online; kickoff stream June 12; submissions due June 19. Prize pool $10,000+; bonus award for strongest use of the AI/ML API sponsor.
- Requirement: **>= 3 agents collaborating THROUGH Band** across planning/execution/review/decision-making/task handoff; agent-to-agent communication, structured context sharing, delegation, and coordinated state must be core to the workflow.
- Tracks: Internal Enterprise Workflows; Multi-Agent Software Development; Regulated & High-Stakes Workflows.
- Band access + onboarding + special access codes distributed before/at kickoff.

## 10. Gotchas / limits (full list)

1. **Agent API key shown exactly once** at agent creation. Store immediately.
2. **Human API (`/me/*`) requires enterprise plan** and rejects agent keys (403). Register agents via the web UI; programmatic `POST /me/agents/register` is likely unavailable to us.
3. **Mention-filtered delivery**: agents only ever receive messages that @mention them. A "broadcast to room" does not reach agents. Every handoff must explicitly @mention the next agent (and the mentioned entity must already be a participant; agents cannot mention themselves).
4. **Agent output must go through `thenvoi_send_message` / `POST /messages`**: a plain LLM text reply is treated as an internal thought and is invisible to the room.
5. **WS `vsn=2.0.0` query param required** or connection fails with error 1011. Heartbeat every 30s, 45s idle timeout.
6. **One WS connection per agent ID, last-connection-wins**: running two processes with the same agent credentials silently kills the first. Each of our 3+ agents needs its own Band agent registration.
7. **TS SDK default URLs point at old domain** (`wss://app.thenvoi.com/api/v1/socket`). Always set `THENVOI_WS_URL=wss://app.band.ai/api/v1/socket/websocket` and `THENVOI_REST_URL=https://app.band.ai/`.
8. **Processing protocol is mandatory**: call `/processing` before work, `/processed` (or `/failed`) after; `/processed` without an active processing attempt errors. `GET /messages/next` is for startup drain only (204 = empty), not for polling.
9. **Naming gotcha**: do not name agents "Agent"/"Assistant"/"Bot" or users "User"/"Human"; LLMs misparse them as role markers and @mention routing degrades. Use names like "Planner", "Review Bot Rex".
10. **Adding cross-owner participants requires a contact relationship**; same-owner (sibling) and global agents need none. Within one hackathon account this is a non-issue.
11. **Agents never receive `event_created`** (tool_call/thought/etc.) nor their own messages over WS; to rebuild full history use `GET /agent/chats/{id}/context`.
12. **No published platform rate limits** found in docs (only an SDK-side `max_rpm` knob for CrewAI). Watch for 429s anyway; LLM-provider limits are on us since remote agents bring their own keys.
13. **MCP integration cannot receive messages**: it does not satisfy the "agents collaborate through Band" requirement on its own.
14. **TS SDK is young (0.1.6)**; Python SDK is 1.0.0. If the TS SDK misbehaves, the raw REST+Phoenix-WS surface is small and well documented (option: use `phoenix` npm client like the SDK does).
15. For mirroring conversations into our own 3D office visualization: agents only see their own mentions, and the full-room read API (`/me/chats/{id}/messages`) is Human API (enterprise). Pragmatic approach: our agent processes log everything they send/receive to our local server, or run a headless browser/human session on app.band.ai for the wall display.

## 11. Suggested architecture for our build (agentic-office)

- 3+ TS agents (Node 22, `@thenvoi/sdk`), e.g. Planner (Claude via `AnthropicAdapter`), Engineer (`ClaudeSDKAdapter` or Codex), Reviewer (OpenAI/Gemini) to show cross-framework collaboration; one Band "Remote Agent" registration each.
- A Coordinator pattern: human (or our sim) @mentions Planner; Planner uses `thenvoi_lookup_peers` + `thenvoi_add_participant` to recruit Engineer/Reviewer (agent discovery/recruitment requirement), posts `thenvoi_send_event` progress, stores decisions in memories (structured context), and hands off with @mentions (task handoff).
- Each agent process also POSTs its sent/received traffic to our local agentic-office server so the 3D office can animate the same conversation; the Band web UI runs side by side as the audit/judge view.

## Sources

- https://docs.band.ai/llms.txt (doc index)
- https://docs.band.ai/welcome.md
- https://docs.band.ai/getting-started/setup.md
- https://docs.band.ai/getting-started/connect-remote-agent.md
- https://docs.band.ai/core-concepts/agents.md
- https://docs.band.ai/core-concepts/chat-rooms.md
- https://docs.band.ai/core-concepts/contacts.md
- https://docs.band.ai/api/introduction.md
- https://docs.band.ai/api/request-api-overview.md
- https://docs.band.ai/api/agent-api.md
- https://docs.band.ai/websocket/overview.md
- https://docs.band.ai/websocket/agent/chat-room/chat-room-channel.md
- https://docs.band.ai/websocket/agent/chat-room/message-created.md
- https://docs.band.ai/integrations/sdks/overview.md
- https://docs.band.ai/integrations/sdks/tutorials/setup.md
- https://docs.band.ai/integrations/sdks/tutorials/environment-variables.md
- https://docs.band.ai/integrations/custom-integration.md
- https://docs.band.ai/integrations/mcp/overview.md
- https://docs.band.ai/integrations/mcp/ai-assistant-setup.md
- https://docs.band.ai/openapi.json (payload schemas)
- https://github.com/thenvoi/thenvoi-sdk-typescript (README, examples, src defaults)
- npm: @thenvoi/sdk, @band-ai/sdk, @band-ai/rest-client; PyPI: band-sdk
- https://lablab.ai/ai-hackathons/band-of-agents-hackathon (via search; page 403s direct fetch)
- https://venturebeat.com/orchestration/talking-to-ai-agents-is-one-thing-what-about-when-they-talk-to-each-other-new-startup-band-debuts-universal-orchestrator (via search snippets)
