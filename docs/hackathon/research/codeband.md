# Codeband research notes

Source: https://github.com/thenvoi/codeband (cloned to /tmp/codeband, v0.1.1, MIT, Python 3.11+, alpha).
Studied: README.md, ARCHITECTURE.md, docs/CONFIGURATION.md, docs/AUTHENTICATION.md, full src/ tree, prompts/.

Purpose of these notes: extract reusable patterns for our planner -> engineer -> reviewer -> tester
workflow coordinated through Band, embedded in our Node.js app.

## 1. What Codeband is

Codeband is the reference implementation of multi-agent coding orchestration on the Band platform
(Band.ai, formerly Thenvoi). Its headline feature is adversarial cross-model pairing: Claude Code
writes code, Codex reviews it, and vice versa (same for plan vs plan-review). All coordination runs
through Band chat rooms, Band (or local) memory, and GitHub PRs. It ships as a CLI (`cb` /
`codeband`) that can run the whole fleet in one process (local mode), in Docker, or one agent per
machine (distributed mode).

Dependency: `band-sdk[codex,claude-sdk]>=0.2.8` (PyPI). That package provides two import roots:
- `thenvoi`: the agent runtime (`Agent`, adapters, Phoenix WebSocket client, agent tools)
- `thenvoi_rest`: the REST client (`AsyncRestClient`, request types)

## 2. Agent roles

Singletons (one per project):
- **Conductor**: coordination hub. Routes tasks, allocates workers, monitors protocol state,
  intervenes on stalls. Explicitly does NOT relay content and does NOT code. Claude Sonnet default.
- **Mergemaster**: integration agent. Bors-style batch merge: collect approved PRs, merge to a
  temp integration branch, run `test_command`, fast-forward main on green, binary-bisect on red.
  This is the closest thing to our "tester" role: it owns running tests at integration time and
  drives the Test Failure Protocol back to the offending coder.
- **Watchdog**: NOT an LLM and not a Band agent seat. A deterministic in-process daemon that polls
  Band REST for message activity, computes per-agent staleness, sends nudges, escalates to the
  Conductor, and suppresses nudges when a "swarm status" memory envelope says work is complete or
  waiting on a human.

Pools, N instances per framework, identity string `{role}-{framework}-{index}`
(e.g. `coder-claude_sdk-0`), Band display name title-cased (`Coder-Claude-0`):
- **Planner**: reads codebase (read-only worktree), decomposes task into parallelizable subtasks
  with acceptance criteria, optional `framework_hint`, branch slug per subtask.
- **Plan Reviewer**: validates plans before coding (decomposition quality, file-conflict risk,
  acceptance criteria). Read-only.
- **Coder** (our "engineer"): implements a subtask in an isolated git worktree, opens a PR,
  directly dispatches it to an opposite-framework reviewer. Supervised (auto-restart on crash).
- **Code Reviewer**: no worktree at all, just a scratch dir; reviews via `gh pr diff/view/checks`,
  posts findings as PR comments, emits PASS/FAIL verdict + risk level (low/medium/high/critical).

Default topology = 8 Band agents: Conductor, Mergemaster, 1 Claude Planner, 1 Codex Plan Reviewer,
2 Coders (one per framework), 2 Reviewers (one per framework). Fits the free-tier 10-agent cap.

## 3. How agents connect to Band (SDK, not raw API)

Every LLM agent is `thenvoi.Agent.create(adapter=..., agent_id=..., api_key=..., ws_url=...,
rest_url=...)` followed by `await agent.run()` (blocking listen loop over a Phoenix Channels
WebSocket). From `runner.py`:

```python
from thenvoi import Agent
agent = Agent.create(
    adapter=adapter,            # FrameworkAdapter: ClaudeSDKAdapter or CodexAdapter
    agent_id=creds.agent_id,    # per-agent id from registration
    api_key=creds.api_key,      # per-agent API key from registration
    ws_url=config.band.ws_url,  # wss://app.band.ai/api/v1/socket/websocket
    rest_url=config.band.rest_url,  # https://app.band.ai
)
await agent.run()
```

REST client (used for registration, kickoff, feed, watchdog, memory probe):

```python
from thenvoi_rest import AsyncRestClient
client = AsyncRestClient(api_key=api_key, base_url="https://app.band.ai")
```

REST surfaces Codeband actually calls:
- Human API (uses the human's `BAND_API_KEY`, prefix `band_u_...`):
  - `human_api_agents.list_my_agents()`, `.register_my_agent(AgentRegisterRequest(name, description))`
    (returns `{agent.id, credentials.api_key}`), `.delete_my_agent(id, force=True)`
  - `human_api_chats.create_my_chat_room(chat=CreateMyChatRoomRequestChat())`, `.list_my_chats()`
  - `human_api_participants.add_my_chat_participant(room_id, participant=ParticipantRequest(participant_id=...))`
  - `human_api_messages.send_my_chat_message(room_id, message=ChatMessageRequest(content, mentions=[Mention(id, name)]))`,
    `.list_my_chat_messages(chat_id, since=iso8601)` (this is how `cb feed` tails the room, 2s poll)
- Agent API (uses an agent's own api_key):
  - `agent_api_identity.get_agent_me()`
  - `agent_api_participants.remove_agent_chat_participant(room_id, agent_id)`
  - `agent_api_memories.create_agent_memory(...)`, `.list_agent_memories(system, type, segment, scope, content_query, page_size)`

WebSocket: Phoenix Channels protocol V2, `wss://app.band.ai/api/v1/socket/websocket`, with
`&agent_id=<id>` appended to the channel socket URL. The SDK handles topics per room, presence,
auto-reconnect.

Agent-facing tools the SDK injects into the wrapped coding agent (these names appear verbatim in
every prompt; messages typed as plain text are NOT delivered, only tool calls are):
- `thenvoi_send_message` (chat + @mentions; a mention is what wakes the target agent)
- `thenvoi_lookup_peers` (returns platform agents NOT yet in this room: id/handle/name/description/tags)
- `thenvoi_add_participant(identifier=...)` (invite into room; `status="already_in_room"` is OK)
- `thenvoi_get_participants`
- `thenvoi_store_memory`, `thenvoi_list_memories`, `thenvoi_archive_memory`

Mentions are serialized in message bodies as `@[[<uuid>]]`; messages also carry a structured
`mentions` list and `message_type` in {text, thought, tool_call, tool_result, error}.

## 4. How Codeband wraps the coding agents

It shells out to the `claude` and `codex` CLIs through SDK adapters; it never calls the Anthropic
or OpenAI APIs directly for agents (there is a small `utility_llm.py` helper for one-off calls).

Claude side (`thenvoi.adapters.ClaudeSDKAdapter`):
```python
ClaudeSDKAdapter(
    model=model,                       # e.g. claude-opus-4-8 (coder), claude-sonnet-4-6 (others)
    custom_section=prompt,             # role prompt + roster + identity section appended
    permission_mode="bypassPermissions" | "dontAsk",
    approval_mode=None,
    enable_execution_reporting=True,   # streams tool calls/thoughts into Band as messages
    enable_memory_tools=True,
    cwd=workspace,                     # per-agent worktree or scratch dir
)
```
- Coders + reviewers run `bypassPermissions` (full tools) inside their isolated dirs.
- Planner/Conductor run `dontAsk`: honors `.claude/settings.json` allow rules, deterministically
  denies everything else, never prompts interactively. Codeband writes per-role
  `.claude/settings.json` permission profiles into each worktree (workspace/init.py):
  - coding/mergemaster: Read, Edit, Write, Glob, Grep, `Bash(*)`
  - planner: Read, Glob, Grep, `Bash(gh issue view:*)`
  - plan_reviewer: Read, Glob, Grep
  - code_reviewer: only `Bash(gh pr view/diff/checks/comment:*)`

Codex side (`thenvoi.adapters.CodexAdapter` + `CodexAdapterConfig`): `approval_policy="never"`,
`sandbox="read-only"` for planner/conductor, `danger-full-access` for reviewer (gh needs network),
`cwd` per agent.

Other "wrap a CLI agent" details worth stealing:
- `pin_gh_default_repo(worktree, repo_url)` pre-pins gh's default repo in every worktree, then the
  prompt forbids `--repo` / `--head` flags on `gh pr create` so PRs cannot land in a fork parent.
- An "Identity & Attribution" prompt section is appended to every agent so artifacts (plans, PR
  descriptions, verdicts) start with `[From Claude Code]` / `[From Codex]`.
- The Worker Pool Roster (a markdown table of role/framework/count/display-names generated from
  config) is appended to Conductor, Planner, and Coder prompts so they can deterministically pick
  peers without code-side arbitration.
- Preflight (`preflight.py`): a tiny call through each CLI at startup to catch billing/login/quota
  failures before spawning the swarm.

## 5. Communication model: three channels (the core idea)

> Chat carries content. Memory tracks protocol state. GitHub stores code-review artifacts.
> The Conductor routes notifications but does not relay content.

This avoids the "telephone game" of hub-and-spoke coordinators (design credit given to Gastown).

1. **Chat** (Band rooms, @mentions): full plans, verdicts, task assignments, conflict details.
   "@mention = function call" discipline: only mention when you need action; after handoff go
   silent; never send standing-by messages; humans are the default audience for status.
2. **Memory** (Band memory API on paid tier, local JSONL fallback on free tier): tiny protocol
   state envelopes, 1000-char content limit, never full content.
3. **GitHub PR comments**: full review findings, test failure logs (`gh pr comment`).

### Protocol state envelope format (memory)

Content first line is search-safe tokens (Band `content_query` matches substring on first line):

```
protocol <type> cid <id> [task <task_key>] [pr <N>] [round <N>] state <state> [risk <level>] from <agent> to <agent> [summary]
```

- `thought`: human-readable summary, max 500 chars
- `metadata`: `{"tags": ["protocol", "code_review", "cid_cr_42_r1", "pr_42", "findings_posted"]}`
- memory params always: `scope="organization"`, `system="working"`, `type="episodic"`, `segment="agent"`
- repo knowledge instead uses `system="long_term"`, `type="procedural"`, `segment="tool"`
- correlation id convention: `{abbrev}_{pr_or_task}_{round}`: `cr_42_r1`, `mc_15_r1`, `plan_<task_key>_r2`,
  `cl_<task_key>_<worker_id>_r1`, `tf_<pr>_r1`, `prv_<task_key>_<worker>_r1`
- done states: ready, approved, resolved, merged, findings_posted, completed
- `task_key`: kebab-case, max 32 chars, created by the Conductor per user task
- swarm status envelope (gates the watchdog): `swarm status active|waiting_human_approval|complete task <task_key> [pr <N>]`

`kickoff.py` contains the regex that parses these envelopes back into a pipeline view for
`cb status`; the format is genuinely machine-readable, not just prompt fluff.

### Chat message conventions (prompt-enforced)

- Coder completion: one message mentioning BOTH the opposite-framework Reviewer and the Conductor:
  `[From <framework>]` first line, PR URL, task key, branch, summary, test results.
- Reviewer verdict: "Review PASSED for PR #N (risk: <level>)" to Conductor, or
  "Review FAILED for PR #N (risk: <level>): summary. Findings are posted on the PR." to Coder+Conductor.
- Escalation format from coders:
  ```
  ESCALATION [CRITICAL|HIGH|MEDIUM]
  Task: ...
  Blocker: ...
  Tried: ...
  Need: ...
  ```
- Conductor task assignment fields: Task, Task key, Subtask id (st-N), Branch
  (`codeband/<coder-id>/<branch_slug>`), Files to modify, Acceptance criteria, Context,
  optional `Closes: #<N>`.
- Planner plan format: `# Plan: [Title] (task_key)`, Goal, Subtasks (st-1...) each with
  framework_hint / branch slug / files / public API signatures only / behavior / dependencies /
  acceptance criteria + exact test command, Risks, Open Questions. Hard rule: plans say WHAT,
  not HOW; max ~10 contiguous lines of code; signatures are the contract, bodies are forbidden.

## 6. Task handoff flow (end to end)

1. Human kicks off (`cb task "..."` -> kickoff.py): creates a room via human API, adds ONLY the
   Conductor as participant, sends the task message @mentioning the Conductor (task text + repo
   URL + branch). Room id persisted to `.codeband_room` so approve/reject/cleanup can target it.
2. Conductor creates a `task_key`, writes `swarm status active`, discovers a Planner via
   `thenvoi_lookup_peers` filtering descriptions for `role=planning_agent`, invites it, mentions it.
3. Planner analyzes the worktree, sends the FULL plan in one chat message mentioning Conductor +
   a concrete opposite-framework Plan Reviewer (which it discovered and invited itself), stores a
   `protocol plan ... state ready` envelope, goes silent.
4. Plan Reviewer approves or requests changes (mentioning the Planner directly; the Conductor is
   told to stay silent to avoid duplicate turns).
5. Conductor allocates coders per subtask (lazy invites, framework_hint matching, lowest idle
   index), forms the branch name, stores `task_assignment` envelopes, sends one assignment per coder.
6. Coders work in parallel in their worktrees, push, `gh pr create`, verify PR destination, then
   directly mention an opposite-framework Reviewer + Conductor with the PR URL (direct dispatch:
   the coder's mention triggers the review, no relay).
7. Reviewer reads via `gh pr diff --repo`, posts findings as PR comments, stores the state
   envelope, sends verdict. FAIL loops Coder <-> same Reviewer (round increments) until PASS;
   Conductor only intervenes on stalls; hard cap 5 rounds then escalate to human.
8. Risk-based merge routing by `auto_merge` policy (all/low/medium/none; default low): low risk
   auto-routes to Mergemaster; otherwise Conductor writes `waiting_human_approval` and asks the
   human; `cb approve 42` sends a room message that resumes the flow.
9. Mergemaster batch-merges (bisect on failure), Merge Conflict / Test Failure protocols route
   problems back to the owning coder (owner derived from branch name `codeband/<coder-id>/<slug>`).
10. Conductor reports completion to the human, writes `swarm status complete`, optionally archives
    protocol memories.

Discovery and lazy invites: rooms start with only Conductor + human. Anyone needing another agent
must `thenvoi_lookup_peers()` and filter on DESCRIPTION tokens, not names: descriptions contain
`role=planning_agent|plan_review_agent|coding_agent|code_review_agent|merge_agent` and
`framework=Claude|Codex`. Tie-break by trailing index in the display name (prefer your own index,
else lowest). Invite only in the same turn as the mention. Descriptions are registered by
setup.py, are NOT user-overridable, and are capped at Band's 500-char limit.

## 7. State sharing and persistence

- Band memory (paid tier) or local JSONL (`workspace/state/memories.jsonl`, `fcntl.flock`,
  append-only, full-scan reads, archive via atomic rewrite). On free tier the runner monkey-patches
  the SDK's `AgentTools.{store,list,archive}_memory` to the local store at startup, so prompts are
  identical on both tiers. Probe: one `list_agent_memories(page_size=1)` call; 402/403/404/501 =>
  free tier; timeout => unreachable; env `BAND_MEMORY_MODE=band|local` or `band.memory_mode` in
  yaml override the probe.
- Worker session recovery: coders run under `WorkerSupervisor` (reconnect forever; exponential
  backoff doubling per identical crash signature, capped 60s). Identity persisted at
  `workspace/state/<worker-id>.json` (session_count, last error). The coder prompt instructs
  writing `TASK.md` and `.codeband_state.json` ({task_branch, task_id, pr_number}) into the
  worktree; on restart `session/context.py` rebuilds a recovery context from git log + uncommitted
  changes + TASK.md and prepends it to the system prompt.
- Activity log: every lifecycle event appended to `workspace/state/activity.jsonl` (own format,
  not Band), used by `cb log` and usage accounting.

## 8. Workspace isolation

```
.codeband/
  repo.git/                      bare clone (shared locally; per-host clone in distributed)
  worktrees/<worker-id>/         coder worktrees (workspace branch codeband/<id>/workspace)
                                 planner / plan_reviewer worktrees are detached HEAD read-only
  worktrees/mergemaster/         on main
  scratch/reviewer-*/            no repo at all, just a cwd for gh
  state/                         identity json, memories.jsonl, activity.jsonl
```
Per task, a coder branches `codeband/<coder-id>/<branch_slug>` off the base, opens a PR, then
resets the workspace branch to origin/main. Branch names double as ownership metadata (everyone
derives the owning coder from the branch).

## 9. Configuration and env vars

Files (project root): `codeband.yaml` (repo url/branch, pool counts + models per role/framework,
watchdog thresholds, workspace path/mode, band rest_url/ws_url/memory_mode/liveness_mode,
claude.auth_mode) and `agent_config.yaml` (key -> {agent_id, api_key}, keys are load-bearing:
`conductor`, `mergemaster`, `{role}-{framework}-{index}`). Pydantic strict models reject unknown
yaml keys to catch indentation bugs.

Env vars: `BAND_API_KEY` (human key, required), `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`GH_TOKEN`/`GITHUB_TOKEN` (Docker/CI), `CLAUDE_CODE_OAUTH_TOKEN` (subscription mode),
`BAND_MEMORY_MODE`, `WATCHDOG_LIVENESS_MODE`, `WORKSPACE`, `AGENT_KEY` (distributed/Docker:
which agent this container runs), `CODEBAND_DEBUG`, `CODEBAND_LOCAL_SUBSCRIBE_EXISTING`.

Model ids used (models.py): `claude-opus-4-8` (coders), `claude-sonnet-4-6` (everything else
Claude), `gpt-5.5` (Codex roles).

## 10. What we can copy vs what is framework-specific

### Copy / adapt directly (transport-agnostic patterns)

1. **Three-channel principle** (chat=content, memory=state envelopes, PR comments=artifacts) and
   the non-relaying coordinator. This is the architecture's best idea.
2. **Protocol state envelope grammar** + correlation ids + done-state set + the parsing regex in
   kickoff.py. Gives us a free `status` view and watchdog gating. Trivial to port to TypeScript.
3. **Role prompts** (prompts/*.md). The conductor/planner/coder/code_reviewer prompts are mature:
   messaging rules, anti-loop discipline, duplicate-action guards, escalation format, plan format
   (WHAT-not-HOW), branch/PR invariants. We can rewrite planner -> engineer -> reviewer -> tester
   prompts straight from these. Our "tester" maps to a slimmed Mergemaster (run test_command,
   Test Failure Protocol) or a dedicated test-runner role with the same envelope format.
4. **Deterministic naming**: `{role}-{framework}-{index}` keys, title-cased display names,
   description discovery tokens (`role=...`), index-based pairing, branch naming as ownership.
5. **Kickoff pattern**: human/app creates room, adds only the coordinator, sends one @mention
   message with task + repo context; persist room id; lazy invites for everyone else.
6. **Risk-based merge routing** (reviewer assigns low/medium/high/critical; auto_merge policy).
7. **Supervisor pattern**: reconnect-forever with signature-based backoff + recovery context from
   git state + TASK.md / state.json files in the worktree.
8. **Watchdog as deterministic code** (not an LLM): poll message recency per agent, per-role stale
   thresholds, nudge -> escalate -> suppress, gated by the swarm-status envelope.
9. **Worktree isolation layout** and per-role tool permission profiles (.claude/settings.json),
   gh default-repo pinning, preflight credential checks.
10. **WorkerPool allocator** (workers/pool.py): clean acquire/release/pair_for_task with
    opposite-framework pairing. Note: in Codeband v0.1.1 it exists but allocation is still
    prompt-enforced; the code-backed state machine is roadmap. We can do better by actually
    wiring it in.

### Framework-specific (do NOT port literally)

1. **band-sdk Python internals**: `thenvoi.Agent`, `ClaudeSDKAdapter`, `CodexAdapter`, the
   `AgentTools` monkey-patching for local memory, the PHXChannelsClient patches in runner.py
   (auto_reconnect off, no per-agent signal handlers, serial room subscription). These are
   workarounds for running many SDK agents in one Python process. For Node.js we either:
   - find/use a Band JS SDK if one exists (docs.thenvoi.com blocks our fetcher; verify manually), or
   - talk to Band directly: REST is plain HTTPS (`https://app.band.ai`), WS is Phoenix Channels
     (the `phoenix` npm package is the canonical JS client), protocol V2, agent_id query param, or
   - keep a thin Python sidecar per agent using band-sdk and coordinate with our Node app.
2. **The exact thenvoi_* tool surface**: if we wrap Claude Code ourselves (Claude Agent SDK for
   TypeScript), we must re-expose send_message / lookup_peers / add_participant / memory as MCP
   tools backed by our Band client, keeping the same names if we reuse the prompts.
3. **Free-tier monkey-patch memory fallback**: the trick (same tool names, JSONL behind them) is
   portable, but the implementation is Python-SDK surgery. In Node we would just implement the
   memory tool against a local file or our own store from the start.
4. **cb shell/CLI, Docker compose, doctor**: operational tooling, not needed in an embedded app.
5. **Cross-model adversarial pairing**: optional for us. The handoff machinery does not depend on
   it; with a single model family, drop framework tokens and pair by index only.

## 11. Gotchas observed in the code

- Band memory API is paid-tier; free tier returns 402/403/404/501. Local JSONL fallback is
  single-machine only. Distributed mode requires paid memory.
- Free tier has a ~10 agent cap; default config consumes 8 seats. Watchdog avoids a seat by
  reusing Conductor credentials.
- Memory content limit 1000 chars, thought 500 chars, agent description 500 chars; `content_query`
  only matches the FIRST line of memory content.
- Orchestration is prompt-enforced in v0.1.1: protocol tracking, pairing, merge policy all live in
  prompts. Known failure modes they defend against in prompts: duplicate @mentions causing
  duplicate agent turns, hallucinated merge-conflict reports (Conductor must verify three concrete
  artifacts), fabricated review verdicts from environment errors, PRs landing in the wrong repo.
- Hard safety cap: 5 protocol rounds, then summarize to a human.
- Running many websocket agents in one process triggered gateway EOFs and "already subscribed"
  races; they stagger startups by 0.75s and patch the SDK. Expect the same class of problem in a
  single Node process with many sockets.
- `register_all_agents(detect_drift=True)` rotates agent credentials when descriptions drift,
  which kills any other live swarm using the old keys; the auto-bootstrap path passes
  detect_drift=False on purpose.
- band-sdk bug workaround: strip `subject_id=None` before memory create (422 otherwise).
- Anthropic terms: subscription OAuth for automated parallel agents is a grey area; API key is
  the supported path (`claude.auth_mode: api_key` default, fail-fast if missing).
- Mentions serialize as `@[[uuid]]` in content; the feed resolves them client-side. Plain-text
  agent output is NOT delivered; only `thenvoi_send_message` reaches the room.

## 12. Sketch: our Node.js embedding

- One Band agent registration per role instance (planner, engineer, reviewer, tester) plus a
  coordinator; store {agent_id, api_key} like agent_config.yaml.
- Per agent: a Band connection (Phoenix WS via `phoenix` npm or polling
  `human_api/agent_api` REST like feed.py does at 2s) + a wrapped coding agent
  (@anthropic-ai/claude-agent-sdk `query()` with our MCP tools for send_message/memory/participants,
  cwd = per-agent worktree, permission profiles per role).
- Reuse the envelope grammar verbatim for state, our store can be SQLite/JSONL behind the same
  tool names.
- Reuse prompt skeletons with our role names; keep "mention = function call", direct dispatch
  (engineer mentions reviewer directly, coordinator observes), go-silent rules, 5-round cap.
- Deterministic watchdog as a Node interval polling last-message timestamps per agent.
