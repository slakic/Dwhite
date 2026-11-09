# Dwhite — Implementation Plan for Claude Code

Companion to [spec.md](spec.md), [flows.md](flows.md), [roadmap.md](roadmap.md). Covers the first version (roadmap Phases 1–4) in detail and later phases in outline.

---

## 1. Architecture

```
┌──────────────────────── your PC ─────────────────────────┐
│                                                          │
│  Claude Desktop ──(connectors, in Anthropic's cloud)──► Slack, tl;dv, …
│       │                                                  │
│       │ stdio: docker exec -i dwhite node mcp-stdio.js   │
│       ▼                                                  │
│  ┌──────────── Docker container "dwhite" ─────────────┐  │
│  │  Node process A: web server (Hono)                 │  │
│  │    • serves React app + REST API on 127.0.0.1:5173 │  │
│  │  Node process B: MCP stdio server (per Claude chat)│  │
│  │    • same domain code, same DB                     │  │
│  │  SQLite file (WAL) on a Docker volume  /data/dwhite.db│
│  └────────────────────────────────────────────────────┘  │
│  Browser ──► http://127.0.0.1:5173                       │
└──────────────────────────────────────────────────────────┘
```

Key choices:
- **One package, one container.** Web server and MCP server share a `domain/` layer (stickies, proposals, activity) so rules live in one place.
- **MCP over stdio via `docker exec`** for the first version: no network port for MCP, no token to manage, nothing exposed. Claude Desktop starts a fresh MCP process inside the running container per session. SQLite in WAL mode handles the two processes safely.
- **HTTP MCP transport is added only in Phase 7/8** (headless runner, remote deployment).
- **No external API credentials in Dwhite** in the first version.

## 2. Stack

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript (Node 24 LTS) | Your preference; one language end to end |
| Frontend | React + Vite, `@xyflow/react` (React Flow v12), TanStack Query | Confirmed canvas; MIT licensed; Query handles server sync |
| Styling | Tailwind CSS | Fast to iterate, no design system needed |
| Backend | Hono + `@hono/node-server` | Tiny, typed, easy to test |
| DB | SQLite via `better-sqlite3` + Drizzle ORM + drizzle-kit migrations; FTS5 for search | One file, zero ops, easy backup |
| Validation | zod schemas shared by REST, MCP tools and UI forms | One contract |
| MCP | `@modelcontextprotocol/sdk` (stdio transport now, Streamable HTTP later) | Official SDK |
| Tests | Vitest; one Playwright smoke test | Proportionate to risk |
| Packaging | Dockerfile (multi-stage) + `docker-compose.yml` with named volume | Your requirement |

Repo layout:
```
src/
  domain/        stickies.ts, proposals.ts, activity.ts, scoring.ts, sources.ts, reviews.ts
  db/            schema.ts, migrations/, client.ts
  server/        http.ts (REST + static), mcp/ (tools.ts, prompts.ts, stdio.ts)
  web/           main.tsx, canvas/, panels/, archive/, inbox/, today/
  shared/        zod schemas, types
tests/
docs/
```

## 3. Data model

All tables carry `user_id` (single seeded user now). Timestamps are UTC ISO strings.

**stickies**
| column | type | notes |
|---|---|---|
| id | integer pk | |
| summary | text ≤ 80 | required |
| details | text | Markdown |
| urgency, importance | int 1–5 | quadrant derived, never stored |
| x, y | real | canvas coordinates |
| project | text null | free text; distinct values feed the filter |
| deadline | date null | |
| ai_rationale | text null | from the accepted proposal |
| status | `open` \| `done` \| `merged` | `merged` hidden from archive counts |
| merged_into_id | int null | |
| focus_date | date null | "Today's focus" = `focus_date = today` |
| completed_at, created_at, updated_at, last_touched_at | text | `last_touched_at` drives "neglected" |

**source_refs** — links a sticky to where it came from
| column | notes |
|---|---|
| id, sticky_id | |
| source | `slack` \| `tldv` \| `youtrack` \| `gmail` \| `gcal` \| `manual` \| `other` |
| source_key | normalized stable ID, e.g. `slack:T01ABC:C02DEF:1730812345.123456` |
| url | permalink |
| title | short human label ("#release thread by Ana") |
| excerpt | ≤ 300 chars evidence chosen by the AI |
| unique(user_id, source_key) | one source belongs to one sticky |

Source key rules (in `domain/sources.ts`, unit tested):
- Slack: workspace ID + channel ID + **thread root** `ts` (replies map to their root).
- tl;dv: meeting ID + hash of normalized action-item text.
- YouTrack: issue ID (e.g. `DEV-123`).
- Gmail: thread ID. Calendar: event ID + instance start.
- Other: canonical URL.

**proposal_batches** — `id, origin (chat|button|app), scope_note, sources_scanned (JSON: [{source, from, to, status, error?}]), created_at`

**proposals**
| column | notes |
|---|---|
| id, batch_id | |
| kind | `create` \| `update` \| `move` \| `merge` \| `complete` \| `set_focus` \| `question` |
| target_sticky_id | null for create/question |
| payload | JSON validated by a zod schema per kind |
| rationale | why (and why these scores) |
| source_refs | JSON array, same shape as source_refs rows |
| warnings | JSON, computed by Dwhite on submit (`source_already_linked`, `target_changed`, `target_done`) |
| status | `pending` \| `accepted` \| `rejected` \| `superseded` \| `stale` |
| answer | text, for `question` |
| decided_at, decided_via (`app`\|`chat`) | |

**activity** — `id, sticky_id null, type (created|edited|moved|rescored|completed|reopened|deleted|focus_set|proposal_accepted|proposal_rejected), data JSON, origin (manual|proposal), proposal_id null, at`

**scan_state** — `source, last_scanned_to, last_batch_id` (advanced only for sources with status `ok`)

**daily_reviews** — `date, summary_markdown, created_at`

**settings** — key/value; `about_me` (Markdown), `quadrant_threshold` (default 4), `neglected_days` (14), `focus_limit` (5), `first_scan_lookback_days` (7).

## 4. Canvas behavior

- World layout: four fixed quadrant regions drawn beneath the stickies (React Flow ViewportPortal, pointer-events off so panning and double-click reach the pane), each 900×560 units; urgent on the left, important on top (Do top-left, Schedule top-right, Delegate bottom-left, Eliminate bottom-right).
- Stickies are custom React Flow nodes (~200×110): summary, up to three badges. Source icons only, no link text.
- **Quadrant from scores:** `high = score >= threshold` (default 4).
- **Drag end:** compute the quadrant under the sticky's center. Same quadrant → save position. New quadrant → adjust the crossing axis (into high: `max(score, 4)`; into low: `min(score, 3)`), save, log `rescored`. Dropped outside all quadrants → snap back. The server clamps every saved position so the whole sticky lies inside its quadrant.
- **Score edit in panel:** if the quadrant changes, place the sticky at the first free slot (simple grid scan) in the new quadrant.
- **Proposal preview:** ghost nodes (50% opacity, dashed border, not draggable) for `create` at an auto-placed free slot; for `move`, a dashed edge from the sticky to a ghost at the target. Shown for the selected/hovered inbox item and, optionally, all pending items in the current batch.
- Save positions with a 300 ms debounce; optimistic updates via TanStack Query.
- Project filter dims non-matching stickies (opacity), doesn't hide them.

## 5. MCP interface (Claude ↔ Dwhite)

Server name `dwhite`. Every tool description restates: *"Dwhite never writes to external tools. Do not use other connectors' write actions as part of Dwhite workflows."*

Read tools:
| tool | returns |
|---|---|
| `get_context` | About me, today's date and timezone, scoring rules (threshold, meaning of 1–5), per-source last-scan times, open counts per quadrant, answered questions since last run |
| `list_stickies` | filters: status, quadrant, project, focus_date, deadline_before, untouched_days |
| `get_sticky` | full sticky with sources and recent activity |
| `search_stickies` | FTS5 query over summary/details/project/source titles; returns top 10 with snippets |
| `find_by_source` | given source keys or URLs → which sticky (if any) each is linked to, and its status |
| `list_proposals` | pending (default) or by batch |
| `get_activity` | activity in a date range, grouped by sticky |

Write tools (Dwhite only):
| tool | effect |
|---|---|
| `submit_proposals` | `{batch: {origin, scope_note, sources_scanned}, proposals: [...]}` → stores, computes warnings, supersedes older pending proposals with the same source key, advances `scan_state` for `ok` sources; returns IDs + per-item validation errors |
| `apply_proposals` | `{items: [{id, edits?}]}` → applies each in its own transaction; description: *"Call only after the user explicitly approved these IDs in this conversation."* |
| `reject_proposals` | `{ids, reason?}` |
| `save_daily_review` | `{date, summary_markdown}` |

There is deliberately **no** tool that edits a sticky directly.

MCP prompts (templates surfaced in Claude Desktop's prompt picker; the same text is used by the "What's new" copy button):
- `scan` (args: sources, project?) · `add_info` (arg: text) · `review_today` · `end_of_day`.
Each template tells Claude to: call `get_context` first; use `find_by_source` then `search_stickies` before proposing a create; prefer `update`/`merge` over duplicates; ask a `question` when unsure; submit one batch; report connector failures in `sources_scanned`; never use external write tools.

## 6. Review mechanism (server rules)

- Apply is transactional per proposal and idempotent (re-applying an accepted proposal is a no-op).
- On apply, if `target_sticky_id` changed since the proposal (`updated_at` newer) → status `stale` unless the request includes `force: true` (the UI's "accept anyway").
- `create` with a source key already linked → blocked unless forced; the UI shows "already linked to #42 — add as update instead?".
- `merge`: target keeps its summary unless edited; source refs re-pointed; details appended under a "Merged from #n" heading; other sticky → `merged`.
- `set_focus`: clears `focus_date` for that date on other stickies, sets it on up to `focus_limit` stickies.
- Every applied proposal writes `activity` rows with `origin = proposal` and `proposal_id`.

## 7. Authentication and security (first version)

- Web server binds to `127.0.0.1` only (compose `ports: "127.0.0.1:5173:5173"`). No login.
- MCP has no network surface (stdio via `docker exec`).
- No third-party credentials stored.
- `user_id` everywhere + a `currentUser()` helper that returns the seeded user — the single seam where real auth plugs in later.

## 8. Persistence and deployment

- SQLite at `/data/dwhite.db` on a named volume; WAL mode; migrations run on container start.
- Backup (built after M8): daily `auto-YYYY-MM-DD.db` (keep 7) and a `pre-update-*.db` copy before migrations, both in `/data/backups`; `npm run backup` / `npm run restore` copy to and from `./backups/` on the PC using SQLite's online backup API.
- Claude Desktop config (Windows: `%APPDATA%\Claude\claude_desktop_config.json`). Since the hardening step after M8 it uses `docker run --rm -i --init --no-healthcheck --network none -v dwhite_dwhite-data:/data dwhite:local node dist/server/mcp/stdio.js` instead of the `docker exec` form below, so rebuilding the app container doesn't drop Claude's connection:
  ```json
  {
    "mcpServers": {
      "dwhite": {
        "command": "docker",
        "args": ["exec", "-i", "dwhite", "node", "dist/server/mcp/stdio.js"]
      }
    }
  }
  ```
- Later (Phase 8): Streamable HTTP MCP endpoint with OAuth, small VPS or Fly.io, volume snapshots or Litestream to object storage.

## 9. Verified platform facts (as of 2026-11-06)

| Fact | Consequence |
|---|---|
| Claude Desktop can run **local** MCP servers from its config file without org approval; IT can disable this only via device management (`isLocalDevMcpEnabled=false`). | First version needs no admin. Check Settings → Developer works on your machine. |
| **Remote** custom connectors on Team plans can only be added by Owners, and must be reachable from Anthropic's cloud. | Relevant only for Phase 8. |
| claude.ai connectors load in Claude Code (incl. `claude -p`) **only with subscription login**; setting an API key disables them; connector OAuth must be completed interactively first. | Phase 7 runner must use subscription auth, not an API key. |
| Subscription auth for your own scripts/Agent SDK is allowed and draws on plan limits; products serving others must use API keys. | Phase 7 is fine for personal use; revisit if multi-user. |
| Slack connector appears authorized in your Claude Code session. | Phase 3 is not blocked by Slack admin approval (confirm in Desktop). |
| Slack's 2025 API changes cut history/replies limits for non-Marketplace apps. | Another reason not to build a direct Slack integration now. |

## 10. Milestones

Each milestone is one Claude Code session/PR, reviewable on its own.

**M1 — Skeleton and Docker** *(start here)*
Scope: repo scaffold per §2, Hono server serving a placeholder React page, Drizzle schema for `stickies` + `activity` + `settings`, migration on start, compose with volume bound to 127.0.0.1.
Checks: `docker compose up` → page at http://127.0.0.1:5173; `GET /api/health` returns DB OK; container restart keeps a test row; `npm test` runs.

**M2 — Canvas and manual stickies**
Scope: quadrant layout, sticky node, create (double-click), drag with persistence, scoring/quadrant logic, delete with confirm.
Checks: unit tests for `quadrantOf` and boundary-crossing rescoring; Playwright smoke: create → drag to another quadrant → reload → position and quadrant persist.

**M3 — Details, completion, archive**
Scope: detail panel (all fields, Markdown details, source links), done/reopen, archive view with FTS5 search and filters, activity log written on every mutation. Also adds the `source_refs` table (manual links keyed by normalized URL; tool-specific keys come in M5).
Checks: search finds a done sticky by a word in details; reopen restores it to its last position; activity rows exist for each action.

**M4 — MCP read side and About me**
Scope: stdio MCP server; `get_context`, `list_stickies`, `get_sticky`, `search_stickies`, `get_activity`; About me editor.
Checks: contract tests via the SDK's in-memory transport; in Claude Desktop, "what's in my Do quadrant?" matches the canvas.

**M5 — Proposals engine**
Scope: batches/proposals/scan_state tables; `submit_proposals`, `apply_proposals`, `reject_proposals`, `find_by_source`, `list_proposals`; warnings, supersede, stale, merge, set_focus; source-key normalization.
Checks: unit tests for apply per kind, idempotency, stale detection, duplicate source blocking, Slack reply→root normalization.
Notes from building it: the MCP SDK validates the whole `submit_proposals` call against the schema, so a malformed proposal fails the call (Claude fixes and resubmits); checks that need the database (missing or closed targets) are reported per item. Accepting a question requires an answer; answers reach Claude once through `get_context.answeredQuestions`. Setting focus does not count as an edit, so it doesn't make other proposals stale. Merge keeps the higher of each score and the earliest deadline. Rejection reasons are kept in `decision_note`.

**M6 — Inbox and preview**
Scope: inbox panel grouped by batch, ghost previews, accept / edit-and-accept / reject, bulk actions, question answering, inbox badge.
Checks: manual run-through of flow 3 using proposals submitted from Claude Desktop with pasted text ("add this info…").

**M7 — Slack scanning**
Scope: MCP prompts (`scan`, `add_info`), "What's new" copy button (prompt includes per-source last-scan times), Slack guardrail setup notes in README.
Checks: spec acceptance 5 and 6 on real Slack data; a failed/disconnected Slack connector does not advance `scan_state`.
Notes from building it: the request text lives in one place (`src/domain/prompts.ts`) and is served both as the MCP prompts `scan`/`add_info` and by `GET /api/prompts/scan` for the button. Default scan sources are a setting (Slack first) because Dwhite cannot see which connectors Claude has. Times in the request are shown in the user's zone with the UTC instant. Read-only Slack is enforced in Claude Desktop with per-tool connector permissions (Custom → Blocked for write tools), documented in the README.

**M8 — Daily loop**
Scope: Today strip (focus, deadlines, neglected, inbox), `save_daily_review`, `review_today` and `end_of_day` prompts, daily review history page.
Checks: spec acceptance 8 and 9; neglected list matches `last_touched_at` rule.
Notes from building it: the Today data is computed in one place (`getToday`) and served to the strip, `GET /api/today` and the MCP tool `get_today`. Focus can also be set by hand from the detail panel; like accepted focus proposals it doesn't count as an edit, so it never makes other proposals stale. One review per local day; saving again replaces it. Acceptance 8 relies on the end-of-day prompt telling Claude to build "Recorded in Dwhite" only from `get_activity` and to label tool activity as inferred; Dwhite can't verify Claude's wording, so the Reviews page is where to spot-check it.

Later milestones follow roadmap Phases 5–9 (tl;dv rules → other sources → headless runner spike → deploy → multi-user).

## 11. Testing approach

Test what can silently corrupt your data or create duplicates:
- `domain/scoring`: quadrant mapping and boundary crossing.
- `domain/sources`: source-key normalization per tool.
- `domain/proposals`: apply per kind, idempotency, stale/supersede, merge, duplicate blocking.
- MCP tool contracts: input validation and error messages Claude can act on.
- One Playwright smoke for the canvas (create, drag across, reload).
Not worth it now: visual snapshot tests, load tests, exhaustive UI tests.

## 12. External setup you need to do

1. Install Docker Desktop (and Node 24 for development).
2. In Claude Desktop: Settings → Developer → Edit Config; confirm you can add a local server (adds Dwhite in M4).
3. Connect the Slack connector in Claude Desktop (Settings → Connectors) before M7; set its write tools (send message, schedule message, canvases, lists, reactions) to "needs approval" or off.
4. Later: tl;dv, YouTrack, Gmail, Calendar connectors in Claude Desktop.
5. Phase 7: install Claude Code where the runner will execute and sign in with your Claude subscription (not an API key).
6. Phase 8: choose a host and domain; if using it as a claude.ai custom connector on a Team plan, ask an org Owner.

## 13. Cost estimate

Assumptions: single user, ~50 open stickies, 1–3 scans per workday, Claude subscription already paid.

| Item | First version (local) | After Phase 8 (hosted) | What drives it |
|---|---|---|---|
| Hosting | $0 (your PC) | ~$4–7/month small VPS or Fly.io machine + 1 GB volume | Always-on machine; storage is tiny |
| Storage/backups | $0 | < $1/month object storage | DB will stay in megabytes |
| Domain | — | ~$10–15/year (optional) | |
| AI | $0 extra; uses your Claude plan's limits | same | Tokens read from your tools per scan. A Slack scan of 20–40 threads is roughly 50–150k tokens; several per day can hit Pro limits, rarely Max |
| Integrations | $0 (Claude connectors) | $0 | Building direct API integrations would be the cost driver, in your time |

If you ever switch scans to the Anthropic API instead (not planned): ~100k input + ~5k output tokens per scan at Sonnet-class pricing is roughly $0.30–0.50 per scan, ≈ $15–25/month at two scans per workday. Check current pricing before relying on this.

## 14. Major risks

| Risk | Impact | Mitigation |
|---|---|---|
| Claude uses a connector's write tool (e.g. posts in Slack) during a Dwhite scan | Embarrassing, violates a core boundary | Tool/prompt instructions; set connector write tools to approval/off in Claude Desktop; Phase 7 runner uses an explicit read-only tool allow-list |
| Duplicates despite rules (same task phrased differently) | Board clutter, lost trust | Source-key uniqueness, mandatory `find_by_source`/`search_stickies` in prompts, merge proposals, warnings in inbox |
| Big scans exhaust Claude usage limits | Scan stops midway | Last-scan starting points, project/source scoping, search-first prompts; partial scans don't advance `scan_state` |
| Connector coverage gaps (e.g. what Slack search can see) | Missed commitments | Note limitations per source after Phase 3 trial; direct Slack API remains a fallback |
| `docker exec` MCP on Windows (Docker not on PATH for Claude Desktop, container not running) | Claude can't reach Dwhite | Use full path to `docker.exe` in config; README troubleshooting; `restart: unless-stopped` |
| Device-management policy disables local MCP | No Claude integration | Check now (external setup step 2); fallback is Phase 8 hosting + Owner-added connector |
| Scope creep into a full Miro clone | Never finished | No free drawing, shapes, or connectors on the canvas in any planned phase |

## 15. Decisions still open (defaults applied)

| Decision | Default in these docs |
|---|---|
| Score threshold for "high" | 4 (scores 4–5 high, 1–3 low) |
| Neglected threshold | 14 days untouched |
| First-scan look-back | 7 days |
| Focus limit | 5 |
| "Eliminate" outcome | mark done (optional note) or delete; no separate "dropped" status |
| Web port | 5173 on 127.0.0.1 |
| Git repo | `DWhite` isn't its own git repository yet; run `git init` before M1 |

## 16. Practical first build milestone

Run **M1** in Claude Code with this brief:

> Read docs/spec.md and docs/implementation-plan.md. Implement milestone M1 only: scaffold the TypeScript project per §2 (Vite React, Hono, better-sqlite3 + Drizzle, Vitest), create the `stickies`, `activity` and `settings` tables with migrations run at startup, add `GET /api/health`, and package it with a multi-stage Dockerfile and docker-compose.yml (named volume at /data, port bound to 127.0.0.1:5173, container name `dwhite`, restart unless-stopped). Verify every M1 check and report the results.
