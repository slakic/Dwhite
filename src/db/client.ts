import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

/** Anything queries can run against: the database or an open transaction. */
export type Queryable = BetterSQLite3Database<typeof schema>;
export type Db = Queryable & { $client: Database.Database };

/** Same relative location from src/db (tsx) and dist/db (compiled). */
const MIGRATIONS_DIR = fileURLToPath(new URL("../../drizzle", import.meta.url));

export const DEFAULT_USER_ID = 1;

export const DEFAULT_SETTINGS: Record<string, string> = {
  about_me: "",
  quadrant_threshold: "4",
  neglected_days: "14",
  focus_limit: "5",
  first_scan_lookback_days: "7",
};

/** Folder (next to the database) for automatic safety copies. */
export function backupDirFor(dbPath: string): string {
  return join(dirname(dbPath), "backups");
}

/** Number of migrations shipped with this version of the app. */
function shippedMigrationCount(): number {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
  return journal.entries.length;
}

function appliedMigrationCount(sqlite: Database.Database): number {
  const table = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  if (!table) return 0;
  return (sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n;
}

/**
 * Before an app update changes the database, keep a copy: backups/pre-update-<timestamp>.db.
 * Skipped for new databases (nothing to protect) and in-memory ones.
 */
function backupBeforeMigrating(sqlite: Database.Database, path: string): string | null {
  if (path === ":memory:") return null;
  const applied = appliedMigrationCount(sqlite);
  if (applied === 0 || applied >= shippedMigrationCount()) return null;
  const dir = backupDirFor(path);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `pre-update-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  if (!existsSync(file)) sqlite.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

/** Opens the database, applies pending migrations and seeds defaults. Safe to call on every start. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const safetyCopy = backupBeforeMigrating(sqlite, path);
  if (safetyCopy) console.error(`Database update pending; saved a copy first: ${safetyCopy}`);

  const db = drizzle(sqlite, { schema }) as Db;
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  seed(db);
  return db;
}

function seed(db: Db): void {
  const nowIso = new Date().toISOString();
  db.transaction((tx) => {
    tx.insert(schema.users)
      .values({ id: DEFAULT_USER_ID, name: "Me" })
      .onConflictDoNothing()
      .run();

    const rows = Object.entries({ ...DEFAULT_SETTINGS, installed_at: nowIso }).map(
      ([key, value]) => ({ userId: DEFAULT_USER_ID, key, value }),
    );
    tx.insert(schema.settings).values(rows).onConflictDoNothing().run();
  });
}
