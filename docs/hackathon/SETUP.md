# Setup: what you (the human) need to do once

Everything below is account work that only a human can do. Until it is done, the whole system
runs offline with `BAND_MODE=mock` and `LLM_MODE=mock`, so development is not blocked.

## 1. Band account + 7 remote agents (~15 minutes)

1. Sign up at https://band.ai and log in to the dashboard at https://app.band.ai.
2. Redeem the hackathon promo: Manage Billing -> Pro plan -> Add promotion code -> `BANDHACK26`
   (should show 100% off for 1 month; cancel before the next cycle if you do not want to keep it).
3. Create the agents: Agents page -> New Agent -> type "Remote Agent". For EACH agent below,
   copy the API key from the popup IMMEDIATELY (it is shown exactly once) and the Agent UUID
   from the agent settings page, then fill the matching lines in `.env`.

| Name | Description to paste |
| --- | --- |
| Nova | role=coordinator team=agentic-indie. PM of the indie crew: plans missions, recruits specialists, routes work, never executes tasks itself. |
| Mochi | role=researcher team=agentic-indie. Researcher: recalls from the knowledge base, produces sourced briefs. |
| Byte | role=engineer team=agentic-indie. Engineer: implements code deliverables. |
| Tofu | role=writer team=agentic-indie. Writer/designer: copy, documents, design briefs. |
| Pixel | role=specialist team=agentic-indie. ML/data specialist, recruited on demand. |
| Beep | role=reviewer team=agentic-indie. Reviewer/QA: verdicts with risk levels, revision requests. |
| Frontdesk | role=frontdesk team=agentic-indie. Bridge between the office UI and Band rooms; posts mission briefs and collects final reports. |

The `role=... team=...` tokens in the descriptions are load-bearing: Nova discovers and recruits
peers by filtering peer descriptions on them.

4. `.env` lines (see `.env.example`): for each agent, `BAND_<NAME>_AGENT_ID` and
   `BAND_<NAME>_API_KEY` (name uppercased, e.g. `BAND_NOVA_AGENT_ID`).
5. Set `BAND_MODE=live`.
6. Verify: `cd server && npm run band:smoke` (calls GET /agent/me for every configured agent and
   prints names; no rooms are created).

## 2. AI/ML API key (~5 minutes)

1. Claim the $10 hackathon credits through the lablab.ai event page (AI/ML API coupon).
2. Create a key at https://aimlapi.com/app/keys and ENABLE it in the dashboard (new keys start
   disabled; a disabled key returns 401).
3. Recommended: set a USD spend limit on the key in the dashboard.
4. `.env`: `AIMLAPI_KEY=...` and set `LLM_MODE=live`.

## 3. Optional

- Featherless AI ($25 credits, promo `BOA26`, setup guide on the event page) if we add an
  open-source-model crew member for the Featherless partner prize.
- Keep the old Gemini/MongoDB mission mode working by leaving the existing MONGODB_URI and
  GEMINI_* values in place; the indie crew does not use them.

## 4. Submission checklist (due June 19)

- [ ] Public GitHub repo (this one) with MIT license: already MIT.
- [ ] Demo application URL (deployed office; same static-server deploy as before works).
- [ ] Video presentation (~3 min: problem, crew, Band coordination shown in office + Band UI).
- [ ] Slide deck.
- [ ] Cover image.
- [ ] Submit on lablab.ai before the deadline (we target June 18).
