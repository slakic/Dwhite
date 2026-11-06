import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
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

/** Opens the database, applies pending migrations and seeds defaults. Safe to call on every start. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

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
