# Dwhite — Phased Roadmap

Companion to [spec.md](spec.md). Each phase ends with something you can use daily. Phases 1–4 are the first version.

---

## Phase 1 — Manual board
**Outcome:** a working Eisenhower canvas you can use without any AI.
**Scope:** Docker setup; four quadrants; create/drag/edit/delete stickies; 1–5 scores with quadrant mapping; detail panel; done + archive with search; activity log.
**Dependencies:** none (Docker Desktop on your PC).
**Done when:** you have moved your current ~50 tasks in by hand and used it for two days without data loss or friction.

## Phase 2 — Claude can see and propose (no integrations yet)
**Outcome:** "Add this to Dwhite and suggest where it belongs" works from Claude Desktop. You review in Dwhite or in chat.
**Scope:** MCP server (stdio via `docker exec`); read tools; proposals model; `submit_proposals` / `apply_proposals` / `reject_proposals`; inbox panel with faded preview; About me page; source references on stickies; question proposals.
**Dependencies:** Phase 1; Claude Desktop allows local MCP servers (check: Settings → Developer → Edit Config).
**Done when:** you paste an email or message into Claude, it proposes a sticky with rationale and scores, you accept it in Dwhite, and a second identical request is flagged as a duplicate.

## Phase 3 — Slack scanning
**Outcome:** "Scan Slack for new tasks" turns Slack threads into reviewed stickies, without duplicates across repeated scans.
**Scope:** Slack source-ID rules (workspace/channel/thread timestamp); per-source last-scan bookkeeping; scan prompt templates (all / selected / project-scoped); "What's new" copy-prompt button; write-guardrails setup for the Slack connector.
**Dependencies:** Phase 2; Claude's Slack connector connected in Claude Desktop (it already appears authorized in your Claude Code session — confirm in Desktop).
**Done when:** acceptance criteria 5 and 6 in the spec pass on real Slack data over one working week.

**Why Slack first:** you named Slack threads as the place commitments get lost most; Claude's Slack connector works in your workspace (no admin approval needed); thread permalinks give stable IDs, which makes duplicate prevention testable. tl;dv would be technically easier but addresses a smaller pain.

## Phase 4 — Daily loop
**Outcome:** morning Today strip and end-of-day summary with tomorrow's focus.
**Scope:** Today strip (focus, deadlines ≤3 days, neglected ≥14 days, inbox count); `get_activity`, `save_daily_review`, `set_focus` proposals; day-summary and morning-review prompt templates; daily review history view.
**Dependencies:** Phase 2 (Phase 3 optional but makes it richer).
**Done when:** for five consecutive workdays you close the day with the summary prompt and start the next with the focus set it produced.

— **First version complete** —

## Phase 5 — tl;dv meeting action items
**Outcome:** meeting action items become proposals with a link to the meeting moment.
**Scope:** tl;dv source-ID rules (meeting ID + action item fingerprint); prompt template; cross-source duplicate handling tuned (Slack thread ↔ meeting item).
**Dependencies:** Phase 3 patterns; tl;dv connector in Claude Desktop.
**Done when:** a week of meetings yields action items with no duplicates against Slack-originated stickies you already have.

## Phase 6 — YouTrack, Gmail, Google Calendar
**Outcome:** "Scan all connected tools" covers all five.
**Scope:** per-source ID rules and prompt sections. Calendar mainly informs *workload* (how much time you have tomorrow) rather than creating stickies.
**Dependencies:** each connector enabled in Claude Desktop.
**Done when:** one "scan everything" prompt completes within your Claude usage limits and produces a reviewable batch.

## Phase 7 — One-click "What's new" (headless)
**Outcome:** the button runs the scan itself; proposals appear in the inbox without opening Claude.
**Scope:** a spike first, then implementation. A small "scan runner" invokes `claude -p` with your subscription login, an allow-list of read-only connector tools plus Dwhite's `submit_proposals` (never `apply_proposals`), and the scan prompt.
**Dependencies:** verified facts (see implementation plan §9): claude.ai connectors load in `claude -p` only with subscription login (not API key); connector OAuth must already be completed interactively; personal use of subscription auth for your own scripts is permitted, products for others need API keys.
**Done when:** pressing the button produces the same quality batch as the chat path, and a test confirms no Slack write tool is callable in that run.

## Phase 8 — Deploy outside your PC
**Outcome:** reachable from other devices.
**Scope:** real authentication; HTTP MCP transport with OAuth; hosting on a small VPS or Fly.io with a persistent volume; backups.
**Dependencies:** decisions on host and domain; if you want it as a claude.ai custom connector on a Team plan, an org Owner must add it.
**Done when:** you use it from a second device and a restored backup works.

## Phase 9 — Multiple users [only if needed]
Per-user About me, per-user data isolation tests, invitations. No shared boards.
