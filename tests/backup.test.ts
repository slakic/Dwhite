import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupDirFor, openDb, DEFAULT_USER_ID as U } from "../src/db/client.js";
import { autoBackup, backupDatabase } from "../src/server/backup.js";
import { createSticky } from "../src/domain/stickies.js";

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "dwhite-backup-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function countStickies(file: string): number {
  const db = new Database(file, { readonly: true });
  const n = (db.prepare("SELECT count(*) AS n FROM stickies").get() as { n: number }).n;
  db.close();
  return n;
}

describe("backups", () => {
  it("copies a live database, including uncheckpointed WAL writes", async () => {
    const dir = tempDir();
    const db = openDb(join(dir, "dwhite.db"));
    createSticky(db, U, { summary: "Keep me", x: 100, y: 100 });
    await backupDatabase(db.$client, join(dir, "copy.db"));
    expect(countStickies(join(dir, "copy.db"))).toBe(1);
    db.$client.close();
  });

  it("auto-backup writes once per day and keeps the newest N", async () => {
    const dir = tempDir();
    const db = openDb(join(dir, "dwhite.db"));
    const out = join(dir, "backups");
    for (let day = 1; day <= 9; day++) {
      await autoBackup(db.$client, out, 7, new Date(Date.UTC(2026, 10, day, 12)));
    }
    expect(await autoBackup(db.$client, out, 7, new Date(Date.UTC(2026, 10, 9, 18)))).toBeNull();
    const files = readdirSync(out).sort();
    expect(files).toHaveLength(7);
    expect(files[0]).toBe("auto-2026-11-03.db");
    expect(files[6]).toBe("auto-2026-11-09.db");
    db.$client.close();
  });

  it("saves a copy before an app update changes the database", () => {
    const dir = tempDir();
    const path = join(dir, "dwhite.db");
    const first = openDb(path);
    createSticky(first, U, { summary: "Before update", x: 100, y: 100 });
    // Simulate a database from before the latest migration.
    first.$client.exec("DELETE FROM settings WHERE key = 'setup_completed_at'");
    first.$client.exec("DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)");
    first.$client.close();

    const second = openDb(path);
    const copies = readdirSync(backupDirFor(path)).filter((f) => f.startsWith("pre-update-"));
    expect(copies).toHaveLength(1);
    expect(countStickies(join(backupDirFor(path), copies[0]!))).toBe(1);
    // The update itself was applied.
    expect(second.$client.prepare("SELECT value FROM settings WHERE key = 'setup_completed_at'").get()).toBeTruthy();
    second.$client.close();

    // Opening an up-to-date database makes no copy.
    openDb(path).$client.close();
    expect(readdirSync(backupDirFor(path)).filter((f) => f.startsWith("pre-update-"))).toHaveLength(1);
  });
});
