# Dwhite

A personal Eisenhower-matrix task board. Claude Desktop scans your tools and proposes stickies; you review them in Dwhite.

Planning docs: [spec](docs/spec.md) · [flows](docs/flows.md) · [roadmap](docs/roadmap.md) · [implementation plan](docs/implementation-plan.md)

## Run (Docker)

```bash
docker compose up -d --build
```

Open http://127.0.0.1:5173. Data lives in the `dwhite-data` Docker volume (`/data/dwhite.db` inside the container) and survives restarts and `docker compose down`. `docker compose down -v` deletes it.

Health check: `GET /api/health` returns DB status, the installation timestamp (stable across restarts) and the open sticky count.

## Develop

Requires Node 24.

```bash
npm install
npm run dev        # API on 127.0.0.1:3001, Vite on 127.0.0.1:5173 (proxies /api)
npm test           # Vitest unit/API tests
npm run test:e2e   # Playwright smoke test (builds, runs on 127.0.0.1:5199 with data/e2e.db)
npm run typecheck
npm run build      # dist/web + dist/server
```

Dev data goes to `./data/dwhite.db` (git-ignored).

## Using the board

- Double-click inside a quadrant to add a sticky; type the summary and press Enter (Esc cancels).
- Drag to rearrange. Crossing into another quadrant changes urgency/importance (scores 4–5 count as high).
- Double-click a sticky to edit its summary; hover and click × to delete (asks first).
- Click a sticky to open its details: scores, deadline, project, Markdown details, source links and history.
- Hover and click ✓ (or "Mark done" in the panel) to complete a sticky; Undo appears briefly.
- **Archive** lists done stickies with full-text search and project/date filters; open one to reopen it.

## Connect Claude Desktop (MCP)

Dwhite's MCP server runs inside the container over stdio; there is no network port for it. With the container running, add this to Claude Desktop's config (Settings → Developer → Edit Config, i.e. `%APPDATA%Claudeclaude_desktop_config.json`) under `mcpServers`, next to any servers already there, then restart Claude Desktop:

```json
"dwhite": {
  "command": "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe",
  "args": ["exec", "-i", "dwhite", "node", "dist/server/mcp/stdio.js"]
}
```

Tools:

- Read: `get_context`, `get_today`, `list_stickies`, `get_sticky`, `search_stickies`, `get_activity`, `find_by_source`, `list_proposals`.
- Proposals (change nothing until accepted): `submit_proposals`, `apply_proposals` (only for ids you approve in the chat), `reject_proposals`.
- `save_daily_review` stores the evening summary (it doesn't change the board).
- Prompts: `scan`, `add_info`, `review_today`, `end_of_day`.

Try: *"What's in my Do quadrant in Dwhite?"* or *"Add this to Dwhite and suggest where it belongs: …"*. Review proposals either in the chat ("apply 1 and 3") or in Dwhite's **Inbox** (header button with a count; it opens by itself when something is waiting). Hover or select a proposal to see it on the board: a dashed ghost where a new or moved sticky will land, a blue outline on stickies it changes. Accept, Edit (then "Save & accept") or Reject each one; "Accept all" skips questions, warnings and stickies that changed since they were proposed.

Duplicates: every proposed source gets a normalized key (Slack: channel + thread root, so replies match their thread; YouTrack issue id; Gmail thread id; tl;dv meeting + item text). A key can belong to only one sticky; Claude is told to check `find_by_source` and `search_stickies` first, and Dwhite flags or blocks anything that slips through.

### Scanning ("What's new")

- **What's new** (header button) copies a ready-made scan request to the clipboard: which sources to read, starting from each source's last successful scan (first scan: last 7 days), and the steps that avoid duplicates. Paste it into Claude Desktop; proposals arrive in the Inbox. You can pick other sources or a project before copying.
- The same request is in Claude Desktop's prompt menu as **Dwhite: what's new** (MCP prompt `scan`), next to **Dwhite: add this** (`add_info`) for pasted text.
- Default sources are set on the About me page (Slack to start). Each source needs its connector connected in Claude Desktop; a source Claude can't read is reported as failed in the batch and is retried from the same point next time.

### Daily rhythm

- **Morning:** the **Today** strip above the board shows today's focus (done ones crossed out), stickies due within 3 days or overdue, and stickies untouched for 14+ days. Click any of them to open it. Focus stickies carry a ★ Focus badge; add or remove one with "Focus today" in the detail panel. **Review today** copies a morning request for Claude (prompt "Dwhite: review today").
- **Evening:** **End of day** copies the evening request (prompt "Dwhite: end of day"). Claude writes a summary in two labeled parts, *Recorded in Dwhite* (strictly from the activity log) and *Seen in your tools (inferred)* (only if you ask it to look), saves it to **Reviews**, and proposes tomorrow's focus as a `set_focus` proposal. Accept it and it is tomorrow's focus in the morning.

### Keep Slack read-only (do this once)

Dwhite never writes to your tools, and Claude is told not to, but Claude's Slack connector *can* post. Make that impossible during scans: in Claude Desktop open **Customize → Connectors → Slack**, set it to **Custom**, keep the reading tools (search, read channel/thread, read user profile, list channels) on **Always allow**, and set every tool that writes (send message, send draft, schedule message, add reaction, create conversation, create/update canvas, create/update list or record, file upload) to **Blocked** (or at least **Needs approval**). Blocked tools are hidden from Claude entirely. Menu names can differ slightly between app versions.

Write a short **About me** in the app first: Claude reads it to judge importance. The app reports your browser's time zone automatically so "today" matches your day.

Troubleshooting:

- **Claude says Dwhite is read-only, or doesn't know a tool or prompt:** Claude Desktop loads Dwhite's tools when it starts and keeps that list. After updating Dwhite (`docker compose up -d --build`), fully quit Claude Desktop (system tray icon → Quit, not just closing the window) and start it again.
- **Claude shows the server as failed:** rebuilding or restarting the container drops Claude Desktop's connection; restart Claude Desktop. Also check that `docker ps` lists `dwhite` and that the path to `docker.exe` is right (`where docker`).

## Database changes

Edit `src/db/schema.ts`, then:

```bash
npm run db:generate
```

Migrations in `drizzle/` run automatically on startup.
