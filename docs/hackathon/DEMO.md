# Demo script (video ~3 min) and submission notes

## Setup before recording

- `BAND_MODE=live`, `LLM_MODE=live`, fresh `server/data/` (empty board and shelf).
- Two browser windows side by side: the 3D office (left), app.band.ai (right).
- Have one mission text ready, e.g.
  "Research how indie studios announce launches, then draft the launch post for our
  product Agentic Office, and make sure it survives review."
- Fallback: if Band or AI/ML API misbehave on the day, `npm run mock`-style offline
  mode (`BAND_MODE=mock LLM_MODE=mock`) plays the identical flow scripted.

## Beat sheet

1. **(0:00) Hook.** 3D office, ambient life. "This is Agentic Indie: six agents that
   run a real studio. The office is the UI: whiteboard, bookshelf, filing cabinet."
2. **(0:20) Mission drop.** Type the mission in the ask bar. Frontdesk opens a Band
   room; show the kanban card appearing in Inbox on the whiteboard.
3. **(0:35) Coordination through Band.** Switch to app.band.ai: the brief @Nova, her
   plan as a thought event, lookup_peers + add_participant recruiting Mochi and Beep
   live, the handoff @mention. Point at delivery statuses and the working indicator.
4. **(1:10) The office mirrors it.** Back to the office: Mochi walks to her desk, her
   Band message streams on her monitor, the card moves to In progress, speech bubbles
   narrate handoffs.
5. **(1:35) Review gate.** Beep's VERDICT line in the room (different model family
   reviewing the maker). If REVISE: show the revision loop, it is a feature.
6. **(1:55) Human in the loop.** Click the kanban card, send "make the tone bolder"
   from the office chat; show it landing in the Band room via Frontdesk and Nova
   reacting.
7. **(2:20) Deliverables.** FINAL REPORT pops as the result card; open the filing
   cabinet (the actual file) and the bookshelf (the saved memory, searchable).
8. **(2:45) Close.** "Seven Band agents, four models through one AI/ML API client,
   zero databases to operate. Band is the coordination layer; the office just makes
   it visible. Everything is open source, MIT."

## Submission checklist (lablab.ai, due June 19, target June 18)

- [ ] Title: Agentic Indie: an autonomous crew for business and coding
- [ ] Short + long description (lift from README intro and PLAN.md pitch)
- [ ] Cover image: 3D office with the kanban overlay open
- [ ] Video (beat sheet above), slides (problem -> crew -> Band coordination ->
      judging-criteria mapping -> what's next)
- [ ] Public GitHub repo (this one, MIT), demo URL (deployed office, mock mode is
      acceptable as a public demo with a note; live demo in the video)
- [ ] Tags: Band, AI/ML API, multi-agent, TypeScript, three.js

## Judging criteria mapping (for the slides)

- **Application of Technology**: 7 remote agents on our own protocol-level Band client
  (REST + Phoenix WS), mention routing, runtime recruitment, processing lifecycle,
  events audit trail, org memories mirror. Band is the only path between agents.
- **Presentation**: the office makes multi-agent coordination legible to anyone in
  seconds; Band web UI alongside proves it is real.
- **Business Value**: missions go from request to reviewed, filed deliverable with an
  audit trail and accumulated team memory; the pattern fits any small-team back office.
- **Originality**: the coordination layer is rendered as a place. Agents that walk to
  the whiteboard when they plan and file their work in a cabinet are a UI for agent
  ops, not a chatbot.
