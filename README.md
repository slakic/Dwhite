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

- Read: `get_context`, `list_stickies`, `get_sticky`, `search_stickies`, `get_activity`, `find_by_source`, `list_proposals`.
- Proposals (change nothing until accepted): `submit_proposals`, `apply_proposals` (only for ids you approve in the chat), `reject_proposals`.

Try: *"What's in my Do quadrant in Dwhite?"* or *"Add this to Dwhite and suggest where it belongs: …"*. Review proposals either in the chat ("apply 1 and 3") or in Dwhite's **Inbox** (header button with a count; it opens by itself when something is waiting). Hover or select a proposal to see it on the board: a dashed ghost where a new or moved sticky will land, a blue outline on stickies it changes. Accept, Edit (then "Save & accept") or Reject each one; "Accept all" skips questions, warnings and stickies that changed since they were proposed.

Duplicates: every proposed source gets a normalized key (Slack: channel + thread root, so replies match their thread; YouTrack issue id; Gmail thread id; tl;dv meeting + item text). A key can belong to only one sticky; Claude is told to check `find_by_source` and `search_stickies` first, and Dwhite flags or blocks anything that slips through.

Write a short **About me** in the app first: Claude reads it to judge importance. The app reports your browser's time zone automatically so "today" matches your day.

Troubleshooting: if Claude shows the server as failed, check `docker ps` lists `dwhite`, and that the path to `docker.exe` is right (`where docker`).

## Database changes

Edit `src/db/schema.ts`, then:

```bash
npm run db:generate
```

Migrations in `drizzle/` run automatically on startup.
