# Agentic Indie: an autonomous crew for business and coding

Plan for the Band of Agents Hackathon (lablab.ai, June 12-19 2026, submissions close June 19).
Base branch for all work: `agentic-indie`. Feature branches PR into it.

## The pitch

Agentic Indie turns the cute agentic office into a real autonomous indie studio. A human drops a
mission at the front desk ("research competitors and draft a launch page for product X"). The six
office agents, each a registered Band remote agent, coordinate the whole job THROUGH Band: the PM
breaks the mission down, recruits specialists into the room, hands off tasks by @mention, workers
produce deliverables, the reviewer sends work back until it passes, and the PM reports back to the
front desk. Every step of that coordination is visible twice:

1. In the Band web UI (app.band.ai), the judge-facing audit trail: messages, tool events, thoughts.
2. In the office itself, where the sim mirrors the Band traffic: agents walk to the whiteboard to
   plan, the whiteboard IS a live kanban board, the bookshelf IS the shared knowledge base, and the
   filing cabinet holds the business deliverables.

The 3D office stops being a toy and becomes mission control for a multi-agent company.

## Hackathon fit

- Requirement "3+ agents collaborating through Band": we run 7 Band remote agents (6 crew + 1
  front desk bridge). All planning, recruitment, handoff, review, and reporting happens in Band
  rooms via @mentions, events, and memories. Band is the coordination layer, not a notifier.
- Track: spans Track 1 (internal enterprise workflow) and Track 2 (multi-agent software
  development). We submit under the strongest narrative: an autonomous studio that handles both
  business missions (research, copy, reports) and coding missions (plan, implement, review).
- Judging criteria mapping:
  - Application of Technology: rooms, @mention routing, runtime recruitment (peers +
    add_participant), processing lifecycle, events audit trail, org-scoped memories. We implement
    the documented REST + Phoenix WebSocket protocol directly (no SDK wrapper).
  - Presentation: the office visualization makes coordination legible at a glance; Band web UI
    side by side proves it is real.
  - Business Value: replaces manual coordination of small-team knowledge work end to end, with
    review gates and an audit trail.
  - Originality: agents that visibly walk over to each other when they hand off work via Band.

## The crew (Band remote agents)

| Office agent | Band role | Model via AI/ML API (default) |
| --- | --- | --- |
| Nova (PM) | Coordinator: decomposes missions, creates kanban tasks, recruits via lookup_peers + add_participant, routes by @mention, never does the work itself | anthropic/claude-sonnet-4.6 |
| Mochi (Researcher) | Research: knowledge-base-first recall, briefs with sources | google/gemini-3-flash-preview |
| Byte (Engineer) | Maker (code): writes code deliverables into business files | anthropic/claude-sonnet-4.6 |
| Tofu (Designer) | Maker (content): copy, docs, design briefs | google/gemini-3-flash-preview |
| Pixel (ML Engineer) | Specialist: data/ML subtasks, recruited on demand | deepseek/deepseek-chat |
| Beep (Data Scientist) | Reviewer/QA: verdicts with risk level, revision loop (5-round cap) | gpt-4o-mini cross-checks a maker on a different model family |
| Frontdesk | Bridge: turns office ask-bar missions into Band rooms, posts the brief @Nova, returns the final report to the office UI | no LLM, deterministic |

Cross-model review on purpose: a maker on one model family is reviewed by an agent on another
(Codeband's adversarial pairing idea), which is also our "Best Use of AI/ML API" story: one
OpenAI-compatible client, per-role model routing across Claude, Gemini, DeepSeek, and GPT.

## Architecture

```
Browser (2D / 3D office)
  whiteboard click -> kanban overlay      bookshelf click -> knowledge base
  filing cabinet click -> business files  ask bar -> POST /api/missions
        ^ SSE (kanban:update, chat:message, crew:status, task:update)
        |
Office server (Node 22, no frameworks)         Band platform (app.band.ai)
  Frontdesk bridge  ----------------------->   room per mission (task handoff,
  Crew runtime: 6 agent loops                  @mention routing, events,
    Band connection (REST + Phoenix WS) <--->  processing lifecycle, memories)
    LLM loop (AI/ML API, tool calling)
    Tools: kanban / knowledge base / files / band ops
  Stores (JSON on disk): kanban.json, memories.json (+embeddings), workspace/files/
        |
        v
  AI/ML API (api.aimlapi.com/v1): chat completions + tool calling + embeddings
```

Key design decisions:

1. Own Band client, not the SDK. The TS SDK is v0.1.6, defaults to the old thenvoi.com domain,
   and owns the LLM loop in ways that fight our custom tools. The raw surface is small and fully
   documented in docs/hackathon/research/band.md. We implement REST (X-API-Key) + Phoenix
   Channels v2 WS (vsn=2.0.0, 30s heartbeat, reconnect + backlog drain). Bonus: each connection
   taps ALL traffic it sees into our SSE feed, which is how the office mirrors the conversation
   (full-room reads are enterprise-only, so we observe through our own agents).
2. Mock Band hub with identical interface (BAND_MODE=mock): in-process @mention routing,
   participant rules, and processing lifecycle, so the entire system develops, tests, and demos
   offline before credentials exist, and survives platform hiccups during judging.
3. One LLM client for everything: AI/ML API is OpenAI-compatible, so chat + tool calling +
   embeddings go through one fetch wrapper with a concurrency semaphore and 429 backoff
   (their rate limits are fair-use, unspecified). Model per role is config.
4. Knowledge base leaves MongoDB: memories live in a JSON file store with
   text-embedding-3-small vectors (effectively free) and cosine search in process. No external
   DB to operate during a demo. Durable insights are mirrored to Band org-scoped memories when
   live, which is part of the structured-context story. MongoDB code stays untouched on main;
   the indie crew does not depend on it.
5. The sim stays deterministic. Band traffic only drives the overlay layer (mission states,
   walk targets, speech bubbles), same as missions do today.

## Mission lifecycle (the demo flow)

1. Human types a mission at the office ask bar (or directly in app.band.ai).
2. Frontdesk creates a Band room for the mission, invites Nova, posts the brief @Nova.
3. Nova plans: creates kanban tasks (tool), recruits the agents the plan needs
   (lookup_peers -> add_participant), and hands off the first tasks by @mention.
4. Workers run: recall from the knowledge base, do the work, write deliverables to business
   files, move their kanban card, post tool_call/thought events, reply @Nova.
5. Nova routes finished work @Beep for review. Beep replies with a verdict + risk; failed work
   goes back to the maker with findings (capped rounds, then escalate to the human).
6. Nova posts the final report @Frontdesk; Frontdesk resolves the mission in the office UI,
   saves the outcome to the knowledge base, and the result card pops in the office.
7. Throughout: kanban board updates live on the whiteboard, agents walk to their stations,
   the Band web UI shows the same conversation as the audit trail.

## PR roadmap

| PR | Branch | Contents |
| --- | --- | --- |
| 1 (this) | indie/foundation | Research notes, this plan, SETUP.md, Band client (live + mock), AI/ML API client, config, tests |
| 2 | indie/crew-runtime | Agent loop (LLM + tools), role prompts, Frontdesk bridge, mission lifecycle, scripted offline demo |
| 3 | indie/kanban | Kanban store + SSE + whiteboard overlay UI with per-task Band chat |
| 4 | indie/knowledge-base | Embedding memory store + bookshelf UI + Band memories mirror |
| 5 | indie/business-files | Deliverables store + filing cabinet object + files UI |
| 6 | indie/choreography | Sim choreography from Band traffic, README, demo script, submission collateral |

Schedule against the June 19 deadline: PRs 1-2 by June 14, PRs 3-5 by June 16, PR 6 + video +
slides June 17-18, submit June 18 to leave slack.

## What the human must provide (see SETUP.md)

- Band account with 7 remote agents registered (web UI; keys shown once). BANDHACK26 gives one
  month of Band Pro free.
- AIMLAPI_KEY from aimlapi.com ($10 hackathon credits; claim via lablab.ai).
- Optional: Featherless AI credits (BOA26) if we want an open-source-model agent for the
  partner prize.

## Risks and fallbacks

- No Band credentials yet: everything works in BAND_MODE=mock; live mode is exercised by a smoke
  script the moment keys land in .env.
- Budget ($10): cheap models for workers, Sonnet only for Nova/Byte, embeddings are negligible.
  Per-key spend limits set in the AI/ML API dashboard.
- Platform rate limits unknown: semaphore + exponential backoff on 429 everywhere.
- WS instability with 7 sockets in one process (Codeband saw races in Python): our own client
  uses one ws socket per agent, staggered startup, and reconnect with jittered backoff.
