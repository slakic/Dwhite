# Dwhite

A personal Eisenhower-matrix task board. Claude Desktop scans your tools and proposes stickies; you review them in Dwhite.

Planning docs: [spec](docs/spec.md) · [flows](docs/flows.md) · [roadmap](docs/roadmap.md) · [implementation plan](docs/implementation-plan.md)

## Run your own Dwhite

For someone setting Dwhite up on their own computer. Each copy has its own data; nothing is shared between copies.

1. **Install** [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Claude Desktop, and start Docker Desktop.
2. **Get the code:** clone the repository (or copy the folder without `data/`, `backups/` and `node_modules/`).
3. **Start it** from that folder: `docker compose up -d --build`, then open http://127.0.0.1:5173.
4. **Welcome screen:** a new Dwhite asks for your name, a few lines about your role, projects and the people whose requests matter (Claude uses this to judge importance), your time zone, and which tools "What's new" should scan. "Skip for now" works too; everything can be changed later under **About me**.
5. **Connect Claude Desktop:** add the `dwhite` entry from [Connect Claude Desktop](#connect-claude-desktop-mcp) to Claude Desktop's config. Use the path to `docker.exe` on your computer (`where docker` in a terminal shows it). Then fully quit Claude Desktop (system tray → Quit) and start it again.
6. **Connect your tools in Claude Desktop** (Slack, Gmail, Google Calendar, YouTrack, tl;dv: whichever you use). Dwhite only reads through Claude and never writes to them. For Slack, also do [Keep Slack read-only](#keep-slack-read-only-do-this-once).
7. **First scan:** click **What's new** in Dwhite, paste the copied request into Claude Desktop, and review the proposals in Dwhite's **Inbox**.

If Claude is asked to use a Dwhite that hasn't been set up yet, it offers to help write the About me first.

**Start fresh:** to clear a Dwhite (for example before passing a computer on), go to **About me → Start fresh**. Choose what to remove (stickies and archive, About me and profile, inbox and scan history, daily reviews, backups) and type `START FRESH`. Dwhite saves a backup first unless you also remove backups. Removing the profile brings the welcome screen back.

## Run (Docker)

```bash
docker compose up -d --build
```

Open http://127.0.0.1:5173. Data lives in the Docker volume `dwhite_dwhite-data` (`/data/dwhite.db` inside the container) and survives restarts and `docker compose down`. `docker compose down -v` deletes it, so keep backups.

Health check: `GET /api/health` returns DB status, the installation timestamp (stable across restarts) and the open sticky count.

## Backups

- **Automatic, inside the volume:** once a day the app writes `/data/backups/auto-YYYY-MM-DD.db` and keeps the last 7. Before an update changes the database it also saves `/data/backups/pre-update-<time>.db`. These protect against bad changes, not against deleting the volume.
- **On your PC:** `npm run backup` writes a consistent copy to `./backups/dwhite-<date-time>.db` (git-ignored). It is safe while Dwhite and Claude are using the data. Run it now and then, or before experiments; copy the folder somewhere safe if it matters.
- **Restore:** quit Claude Desktop fully, then `npm run restore -- backups/<file>.db`. It saves the current data as `backups/dwhite-before-restore-<time>.db` first, replaces the database, restarts the container and reports the open sticky count. It refuses while Claude Desktop has Dwhite open.

## Develop

Requires Node 24.

```bash
npm install
npm run dev        # API on 127.0.0.1:3001, Vite on 127.0.0.1:5173 (proxies /api)
npm test           # Vitest unit/API tests
npm run test:e2e   # Playwright smoke test (builds, runs on 127.0.0.1:5199 with data/e2e/dwhite.db)
npm run typecheck
npm run build      # dist/web + dist/server
```

Dev data goes to `./data/dwhite.db` (git-ignored).

## Using the board

- Double-click inside a quadrant to add a sticky; type the summary and press Enter (Esc cancels).
- Drag to rearrange. Crossing into another quadrant changes urgency/importance (scores 4–5 count as high).
- Double-click a sticky to edit its summary; hover and click × to delete (asks first).
- Click a sticky to open its details: scores, deadline, project, Markdown details, source links and history.
- Hover and click ✓ (or "Mark done" in the panel) to complete a sticky. A closing comment is required and is kept in the sticky's history; Undo appears briefly.
- **Timeline** shows each sticky as a bar from when it was created to when it was done. Choose how far back to look, show or hide archived (and merged) stickies, and group by quadrant or project. A thin line marks time a reopened sticky was closed; day counts leave it out.
- **Archive** lists done stickies with full-text search and project/date filters; open one to reopen it.

## Connect Claude Desktop (MCP)

Claude Desktop starts Dwhite's MCP server over stdio in its own short-lived container from the `dwhite:local` image, sharing the data volume (no network access, removed when Claude closes it). Rebuilding the app container doesn't break that connection. Add this to Claude Desktop's config (Settings → Developer → Edit Config, i.e. `%APPDATA%\Claude\claude_desktop_config.json`) under `mcpServers`, next to any servers already there, then restart Claude Desktop:

```json
"dwhite": {
  "command": "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe",
  "args": ["run", "--rm", "-i", "--init", "--no-healthcheck", "--network", "none", "--label", "dwhite.role=mcp",
           "-v", "dwhite_dwhite-data:/data", "dwhite:local", "node", "dist/server/mcp/stdio.js"]
}
```

The **Guide** tab in Dwhite has these steps with copy buttons and fills in your own `docker.exe` path.

### ChatGPT desktop

The ChatGPT desktop app can also use Dwhite (local STDIO servers don't work on chatgpt.com). In the app open **Settings → MCP servers → Add server**, name it `dwhite`, choose **STDIO**, and use the same command and arguments as above. Or add it to `%USERPROFILE%\.codex\config.toml`, which the app shares with Codex:

```toml
[mcp_servers.dwhite]
command = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
args = ["run", "--rm", "-i", "--init", "--no-healthcheck", "--network", "none", "--label", "dwhite.role=mcp", "-v", "dwhite_dwhite-data:/data", "dwhite:local", "node", "dist/server/mcp/stdio.js"]
startup_timeout_sec = 30
```

ChatGPT has no Dwhite prompt menu: use the What's new, Review today and End of day buttons and paste the copied request. OpenAI's MCP support is still changing, so check their docs if the menus differ.

Tools:

- Read: `get_context`, `get_today`, `list_stickies`, `get_sticky`, `search_stickies`, `get_activity`, `find_by_source`, `list_proposals`.
- Proposals (change nothing until accepted): `submit_proposals`, `apply_proposals` (only for ids you approve in the chat), `reject_proposals`.
- `save_daily_review` stores the evening summary (it doesn't change the board).
- Prompts: `scan`, `add_info`, `review_today`, `end_of_day`.

Try: *"What's in my Do quadrant in Dwhite?"* or *"Add this to Dwhite and suggest where it belongs: …"*. Review proposals either in the chat ("apply 1 and 3") or in Dwhite's **Inbox** (header button with a count; it opens by itself when something is waiting). Hover or select a proposal to see it on the board: a dashed ghost where a new or moved sticky will land, a blue outline on stickies it changes. Accept, Edit (then "Save & accept") or Reject each one; A "Done?" proposal has a closing comment you can rewrite before accepting. "Accept all" skips questions, "Done?" proposals, warnings and stickies that changed since they were proposed.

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

- **Claude says Dwhite is read-only, or doesn't know a tool or prompt:** Claude Desktop loads Dwhite's tools when it starts and keeps that list. After updating Dwhite (`docker compose up -d --build`), fully quit Claude Desktop (system tray icon → Quit, not just closing the window) and start it again. Until then Claude keeps working with the previous version.
- **Claude shows the server as failed:** check Docker Desktop is running, that the `dwhite:local` image exists (`docker compose up -d --build` creates it) and that the path to `docker.exe` is right (`where docker`). Claude Desktop's own log for Dwhite is `%LOCALAPPDATA%\Claude\logs\mcp-server-dwhite.log`.

## Database changes

Edit `src/db/schema.ts`, then:

```bash
npm run db:generate
```

Migrations in `drizzle/` run automatically on startup.
