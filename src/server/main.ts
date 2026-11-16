import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { backupDirFor, openDb } from "../db/client.js";
import { createApp } from "./app.js";
import { scheduleAutoBackups } from "./backup.js";
import { entryScriptFromHtml } from "../shared/version.js";

const port = Number(process.env.DWHITE_PORT ?? 3001);
const host = process.env.DWHITE_HOST ?? "127.0.0.1";
const dbPath = process.env.DWHITE_DB ?? resolve("data/dwhite.db");
const webDir = resolve("dist/web");

const indexHtml = resolve(webDir, "index.html");
const appVersion = existsSync(indexHtml) ? entryScriptFromHtml(readFileSync(indexHtml, "utf8")) : null;

const db = openDb(dbPath);
const backupDir = backupDirFor(dbPath);
const app = createApp(db, { appVersion, backupDir });
const stopBackups = scheduleAutoBackups(db.$client, backupDir, (msg) => console.log(msg));

// In production the built React app is served from the same origin; in dev Vite serves it.
if (existsSync(webDir)) {
  app.use("/*", serveStatic({ root: "./dist/web" }));
  app.get("*", serveStatic({ path: "./dist/web/index.html" }));
}

const server = serve({ fetch: app.fetch, port, hostname: host }, (info) => {
  console.log(`Dwhite listening on http://${info.address}:${info.port} (db: ${dbPath})`);
});

function shutdown() {
  stopBackups();
  server.close();
  db.$client.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
