// npm run restore -- <backup.db> [--yes]
// Replaces Dwhite's database with a backup. Takes a fresh backup of the current data first,
// refuses while Claude Desktop has Dwhite open, and restarts the container.
import { existsSync, mkdirSync, openSync, readSync, closeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { CONTAINER, IMAGE, VOLUME, backupTo, containerRunning, run, stamp } from "./docker-common.mjs";

const args = process.argv.slice(2);
const yes = args.includes("--yes");
const fileArg = args.find((a) => !a.startsWith("--"));

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

function isSqlite(path) {
  const fd = openSync(path, "r");
  const buf = Buffer.alloc(16);
  readSync(fd, buf, 0, 16, 0);
  closeSync(fd);
  return buf.toString("latin1") === "SQLite format 3\0";
}

async function waitHealthy() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch("http://127.0.0.1:5173/api/health");
      if (r.ok) return (await r.json()).openStickies;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Dwhite did not come back up; check: docker logs dwhite");
}

if (!fileArg) fail("Usage: npm run restore -- <path-to-backup.db> [--yes]");
const file = resolve(fileArg);
if (!existsSync(file)) fail(`No such file: ${file}`);
if (!isSqlite(file)) fail(`${file} is not a SQLite database`);

// Claude Desktop runs Dwhite's MCP server in its own container on the same volume.
const users = run("docker", ["ps", "--filter", `volume=${VOLUME}`, "--format", "{{.Names}}"])
  .out.split("\n")
  .filter((n) => n && n !== CONTAINER);
if (users.length) {
  fail(`Claude Desktop (or another container) is using Dwhite's data: ${users.join(", ")}.\nQuit Claude Desktop fully, then run the restore again.`);
}

if (!yes) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Replace Dwhite's data with ${basename(file)}? Current data is backed up first. [y/N] `);
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) fail("Cancelled.");
}

try {
  if (containerRunning()) {
    const safety = join(resolve("backups"), `dwhite-before-restore-${stamp()}.db`);
    mkdirSync(dirname(safety), { recursive: true });
    backupTo(safety);
    console.log(`Current data saved to ${safety}`);
  }

  run("docker", ["compose", "stop", CONTAINER]);
  run("docker", [
    "run", "--rm",
    "-v", `${VOLUME}:/data`,
    "-v", `${dirname(file)}:/restore:ro`,
    IMAGE,
    "sh", "-c",
    `cp "/restore/${basename(file)}" /data/dwhite.db && rm -f /data/dwhite.db-wal /data/dwhite.db-shm`,
  ]);
  run("docker", ["compose", "start", CONTAINER]);
  const open = await waitHealthy();
  console.log(`Restored ${basename(file)}. Dwhite is up with ${open} open stickies.`);
  console.log("Reload the Dwhite page; restart Claude Desktop to reconnect.");
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  console.error("If Dwhite is stopped, start it with: docker compose start dwhite");
  process.exit(1);
}
