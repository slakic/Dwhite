/**
 * Backups of the SQLite database.
 * - Library: online backup (safe while the app and MCP sessions are writing) and daily auto-backups.
 * - CLI: `node dist/server/backup.js <dest.db>` writes one backup; used by scripts/backup.mjs.
 */
import Database from "better-sqlite3";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Consistent copy of a live database (SQLite online backup API). */
export async function backupDatabase(source: Database.Database, dest: string): Promise<void> {
  await source.backup(dest);
}

const AUTO_PREFIX = "auto-";

/**
 * Writes `auto-YYYY-MM-DD.db` into `dir` unless today's exists, then keeps only the newest `keep`.
 * Lives in the data volume: protects against bad changes and corruption, not against deleting the
 * volume (use `npm run backup` for copies on your PC).
 */
export async function autoBackup(source: Database.Database, dir: string, keep = 7, now = new Date()): Promise<string | null> {
  mkdirSync(dir, { recursive: true });
  const name = `${AUTO_PREFIX}${now.toISOString().slice(0, 10)}.db`;
  const existing = readdirSync(dir).filter((f) => f.startsWith(AUTO_PREFIX) && f.endsWith(".db")).sort();
  let written: string | null = null;
  if (!existing.includes(name)) {
    written = join(dir, name);
    await backupDatabase(source, written);
    existing.push(name);
    existing.sort();
  }
  for (const old of existing.slice(0, Math.max(0, existing.length - keep))) rmSync(join(dir, old), { force: true });
  return written;
}

/** Runs autoBackup now and then every few hours (it only writes once per day). */
export function scheduleAutoBackups(source: Database.Database, dir: string, log: (msg: string) => void): () => void {
  const run = () =>
    autoBackup(source, dir)
      .then((file) => file && log(`Auto-backup written: ${file}`))
      .catch((err: unknown) => log(`Auto-backup failed: ${String(err)}`));
  void run();
  const timer = setInterval(run, 6 * 3600_000);
  timer.unref();
  return () => clearInterval(timer);
}

// CLI entry point.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dest = process.argv[2];
  const dbPath = process.env.DWHITE_DB ?? resolve("data/dwhite.db");
  if (!dest) {
    console.error("Usage: node dist/server/backup.js <dest.db>");
    process.exit(2);
  }
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  backupDatabase(db, dest)
    .then(() => {
      const check = new Database(dest, { readonly: true });
      const n = (check.prepare("SELECT count(*) AS n FROM stickies").get() as { n: number }).n;
      const ok = (check.pragma("integrity_check", { simple: true }) as string) === "ok";
      check.close();
      db.close();
      if (!ok) throw new Error("integrity check failed");
      console.log(`Backed up ${basename(dbPath)} (${n} stickies) to ${dest}`);
    })
    .catch((err: unknown) => {
      console.error("Backup failed:", err);
      process.exit(1);
    });
}
