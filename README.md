# Agentic Indie 🏢✨ · an autonomous crew for business and coding

Six tiny AI coworkers (Mochi, Byte, Pixel, Tofu, Nova and Beep) run a real indie studio
from a cute virtual office. Drop a mission at the front desk and the crew handles it
end to end, coordinating every step **through [Band](https://band.ai)**: Nova (PM) plans
and recruits the team into a mission room, hands work off by @mention, makers deliver,
Beep reviews on a different model family, and the final report comes back to your desk.

The office is not a metaphor, it is mission control:

- 📋 **Whiteboard** -> the live kanban board. Cards move columns as agents work, and each
  card opens its Band room chat, where you can talk to the crew mid-mission.
- 📚 **Bookshelf** -> the team knowledge base. Embedding-search memories (AI/ML API) the
  crew recalls before working and writes to after every mission.
- 🗄 **Filing cabinet** -> the business files. Deliverables are real files written by the
  agents, browsable with preview.
- 🧑‍💻 **Desks and monitors** -> live choreography. When an agent speaks in a Band room,
  its avatar walks to a desk and the message streams across its monitor.

The whole thing exists twice: a 2D pixel-art canvas and a 3D three.js dollhouse, driven
by one deterministic simulation (same seed, same story, two looks).

Built for the **Band of Agents Hackathon** (lablab.ai, June 2026): seven Band remote
agents (the six crew + a deterministic Frontdesk bridge) collaborate through Band rooms,
@mention routing, runtime recruitment, the events audit trail, and org-scoped memories.
Inference for every role runs through one **AI/ML API** client with per-role model
routing (Claude for PM/engineering, Gemini for research/writing, DeepSeek for data,
GPT for cross-model review).

## How a mission runs

```
you: "Research competitors and draft a launch page"
 │ office ask bar / kanban form / Band web UI
 ▼
Frontdesk (deterministic bridge) ── creates a Band room, files a kanban card,
 │                                  posts the brief @Nova
 ▼
Nova (PM, Claude) ── post_thought plan · lookup_peers · add_participant
 │                   kanban_move in_progress · hands off by @mention
 ▼
Mochi / Byte / Tofu / Pixel ── kb_recall first · do the work ·
 │                             file_write the deliverable · reply @Nova
 ▼
Beep (reviewer, different model family) ── "VERDICT: APPROVED|REVISE risk=..."
 │                                          revision loop, capped
 ▼
Nova ── kb_save the outcome · "FINAL REPORT: ..." @Frontdesk
 ▼
office: result card pops, kanban card lands in done, file in the cabinet,
        memory on the shelf, full audit trail in the Band web UI
```

Everything between Frontdesk and the final report travels through Band: the platform's
rooms, mention-routed delivery, processing lifecycle, events and memories are the
coordination layer, observable live at app.band.ai next to the office view.

## Run it (no accounts needed)

Requirements: Node 22.18+. By default everything runs offline: `BAND_MODE=mock` is an
in-process hub with live-equivalent semantics and `LLM_MODE=mock` plays a scripted crew.

```bash
cp .env.example .env                  # defaults are fine for offline mode
cd server && npm install && npm start
```

Open http://localhost:8123/, pick the 2D or 3D office, then give the crew a mission
from the ask bar, or click the whiteboard and use the mission form. Watch the kanban
card move, click it to read (and join) the room conversation, then check the bookshelf
and the filing cabinet afterwards.

### Going live (Band + AI/ML API)

Follow [docs/hackathon/SETUP.md](docs/hackathon/SETUP.md): register the seven remote
agents at app.band.ai (one-time, ~15 minutes), claim an AI/ML API key, fill the
`BAND_*` / `AIMLAPI_KEY` lines in `.env`, set `BAND_MODE=live` and `LLM_MODE=live`,
then verify with `npm run band:smoke`. The same missions now run on real models with
the Band web UI as the judge-facing audit trail.

```
server/src/
  band/            our own Band client, no SDK: typed REST (X-API-Key, retries),
                   Phoenix Channels v2 WebSocket (vsn=2.0.0, heartbeat, reconnect),
                   the canonical agent loop, and a mock hub with identical semantics
  crew/            the agents: role prompts + LLM tool loop (send_message,
                   lookup_peers, add_participant, kanban/kb/file tools),
                   Frontdesk bridge, scripted mock crew
  llm.ts           AI/ML API client: chat + tool calling + embeddings, backoff
  kanban.ts        whiteboard kanban store
  knowledge.ts     bookshelf memory store with embedding search
  files.ts         filing cabinet deliverables store
  index.ts         http + SSE + static hosting (zero web frameworks)
shared/crew.js     browser client: kanban / shelf / cabinet overlays, choreography
shared/sim.js      the office brain: A* pathfinding, schedules, standups
2d/  3d/           the two renderers of the same simulation
```

Tests: `cd server && npm test` (40 node:test cases, including a fake Band platform
that exercises the live protocol end to end).

## Controls

| Action | Where | What |
| --- | --- | --- |
| Ask bar (bottom) | both | give the crew a mission |
| Click the whiteboard | both | kanban board + per-mission Band chat |
| Click the bookshelf | both | team knowledge base, semantic search |
| Click the filing cabinet | both | business files with preview |
| Click an agent (or roster) | 3D / 2D | follow them and hear them talk (Esc stops) |
| 🔊 / ⏸ / speed | both | voices, pause, 1x 2x 4x 0.5x |

URL params: `?seed=42` (different ambient day), `?ff=120` (fast-forward),
`?compact=1` (hide HUD), `?debug=1` (2D nav grid), `?dist=8&follow=2` (3D camera).

## Configuration (.env)

| Key | Meaning |
| --- | --- |
| `BAND_MODE` | `mock` (default, offline hub) or `live` (app.band.ai) |
| `BAND_<NAME>_AGENT_ID` / `_API_KEY` | per-agent credentials for live mode (7 agents) |
| `LLM_MODE` | `mock` (scripted crew) or `live` (AI/ML API) |
| `AIMLAPI_KEY` | key from aimlapi.com (enable it in their dashboard) |
| `PORT` | server port, default 8123 |
| `MISSION_TIMEOUT_MS` | per-mission hard cap, default 240000 |
| `MONGODB_URI`, `GEMINI_*`, `RUNNER` | legacy single-agent mode (below), optional |

## The ambient office

Between missions the agents live their simulated lives: coding at desks, reading at the
bookshelf, whiteboard sketching, coffee runs, chats, standups. That layer is a
deterministic 60 Hz simulation (`shared/sim.js`) with seeded randomness and collision
avoidance, so the 2D and 3D versions replay the identical story for the same seed
(see compare.html). Missions interrupt the ambience, then it flows back.

## Legacy mode: single Gemini agent + MongoDB

The original mission mode still works alongside the crew: a single Gemini CLI agent
with the MongoDB MCP server and a knowledge-base-first protocol (recall -> work ->
save -> report). Set `MONGODB_URI` and Gemini auth, and `/api/tasks` missions use it.
The indie crew does not depend on MongoDB.

## License

MIT
