# Agentic Office 🏢✨

Six tiny AI coworkers (Mochi, Byte, Pixel, Tofu, Nova and Beep) live in a little office,
and they do real work. Type a task into the office and a **Gemini agent** picks it up:
it first searches the team's shared knowledge base in **MongoDB** (through the official
**MongoDB MCP server**), researches what is missing, saves what it learned back to
MongoDB so the team never solves the same problem twice, and reports back, while its
cute avatar walks to a desk and you watch the real model output stream across its monitor.

The office exists twice, as a cozy 2D pixel-art canvas and as a 3D three.js dollhouse,
both driven by one deterministic simulation. Same seed, same office story, two looks.

Built for the "Building Agents for Real-World Challenges" hackathon, **MongoDB track**:
Gemini provides the brain, the MongoDB MCP server provides the superpowers, the office
provides the mission control.

## How it works

```
                       browser (office UI, 2D or 3D)
                          ▲ SSE live events  │ POST /api/tasks
                          │                  ▼
   ┌──────────────────────────────────────────────────────────┐
   │            mission control · Node + TypeScript           │
   │   task queue → spawns Gemini CLI headless per mission:   │
   │   gemini -p <briefing> --output-format stream-json       │
   │            --approval-mode yolo                          │
   │            --allowed-mcp-server-names mongodb            │
   └───────────────┬──────────────────────────────────────────┘
                   │ MCP (stdio)
                   ▼
        mongodb-mcp-server  ──►  MongoDB (Atlas or local)
                                   · memories  (the shared knowledge base)
                                   · tasks     (mission audit log)
```

Every mission follows a knowledge-base-first protocol: **recall** (MCP `find` with text
search over past memories) → **work** (reasoning + web search) → **save** (MCP
`insert-many` of a reusable solution card) → **report**. The agents literally remember
across missions, and the office bookshelf is no longer a metaphor.

```
server/src/        mission control (TypeScript, run directly by Node 22, no build step)
  index.ts         http + SSE + static hosting + task queue (zero web frameworks)
  gemini-runner.ts spawns Gemini CLI, translates stream-json events to office events
  mock-runner.ts   scripted offline runner (RUNNER=mock) for demos without auth
  prompt.ts        the mission briefing and knowledge-base protocol
  memory.ts        MongoDB housekeeping: indexes, task records, UI queries
shared/sim.js      the office brain: A* pathfinding, schedules, standups, missions
shared/mission.js  browser mission client: ask bar, SSE, monitors, result card
shared/voice.js    agents speak their bubbles (Web Speech API) when followed
2d/  3d/           the two renderers of the same simulation
```

## Run it

Requirements: Node 22.18+, a MongoDB (Atlas free tier or local Docker), Gemini CLI auth.

```bash
# 1. MongoDB: either paste an Atlas URI into .env, or run it locally:
docker run -d --name agentic-office-mongo -p 27017:27017 mongo:8

# 2. Configure
cp .env.example .env     # set MONGODB_URI (Atlas) and GEMINI_API_KEY, or:
npm install -g @google/gemini-cli && gemini   # one-time "Login with Google"

# 3. Start mission control (serves the office too)
cd server && npm install && npm start
```

Open http://localhost:8123/ then pick the 2D or 3D office, and give the team a task,
for example: "Research the three best practices for MongoDB Atlas vector search and
summarize them". Ask something similar twice and watch the second agent answer from
team memory instead of re-researching.

No Gemini auth yet? `npm run mock` plays scripted missions so the pipeline and office
still demo end to end.

## Controls

| Action | Where | What |
| --- | --- | --- |
| Ask bar (bottom) | both | queue a real mission for the team |
| Drag / scroll | 3D | orbit and zoom the dollhouse |
| Click an agent (or roster) | 3D | follow that agent and hear them talk (Esc to stop) |
| Click roster name | 2D | watch that agent and hear them talk (click again or Esc) |
| 🔊 button | both | mute / unmute agent voices |
| ⏸ / speed button | both | pause, or cycle 1x → 2x → 4x → 0.5x |

URL params: `?seed=42` (different ambient day), `?ff=120` (fast-forward),
`?compact=1` (hide HUD, used by compare.html), `?debug=1` (2D nav grid),
`?dist=8&follow=2` (3D camera presets).

## Configuration (.env)

| Key | Meaning |
| --- | --- |
| `MONGODB_URI` | Atlas `mongodb+srv://...` or local `mongodb://localhost:27017` |
| `MONGODB_DB` | database name, default `agentic_office` |
| `GEMINI_API_KEY` | AI Studio key; alternative to the interactive Google login |
| `GEMINI_MODEL` | pin a model (e.g. a Gemini 3 model); empty uses the CLI default |
| `RUNNER` | `gemini` (default) or `mock` |
| `MISSION_TIMEOUT_MS` | per-mission hard cap, default 240000 |

## The ambient office

Between missions the agents live their simulated lives: coding at desks, reading at
the bookshelf, whiteboard sketching, coffee runs, chats, standups. That layer is a
deterministic 60 Hz simulation (`shared/sim.js`) with seeded randomness, collision
avoidance, and one shared whiteboard doodle plan, so the 2D and 3D versions replay
the identical story for the same seed (see compare.html). Real missions interrupt
the ambience: a standup will even start without an agent who is mid-mission.

## License

MIT, see [LICENSE](LICENSE).
