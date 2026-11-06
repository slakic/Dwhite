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
npm test           # Vitest
npm run typecheck
npm run build      # dist/web + dist/server
```

Dev data goes to `./data/dwhite.db` (git-ignored).

## Database changes

Edit `src/db/schema.ts`, then:

```bash
npm run db:generate
```

Migrations in `drizzle/` run automatically on startup.
