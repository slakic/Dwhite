import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { openDb, DEFAULT_USER_ID, type Db } from "../src/db/client.js";
import { settings, stickies } from "../src/db/schema.js";
import { createApp } from "../src/server/app.js";

const opened: Db[] = [];
const dirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "dwhite-test-"));
  dirs.push(dir);
  return join(dir, "dwhite.db");
}

function open(path: string): Db {
  const db = openDb(path);
  opened.push(db);
  return db;
}

afterEach(() => {
  for (const db of opened.splice(0)) if (db.$client.open) db.$client.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("openDb", () => {
  it("migrates and seeds the default user and settings", () => {
    const db = open(":memory:");
    const rows = db.select().from(settings).where(eq(settings.userId, DEFAULT_USER_ID)).all();
    const keys = rows.map((r) => r.key).sort();
    expect(keys).toEqual(
      [
        "about_me",
        "first_scan_lookback_days",
        "focus_limit",
        "installed_at",
        "neglected_days",
        "quadrant_threshold",
      ].sort(),
    );
  });

  it("keeps data and installed_at across reopen (restart)", () => {
    const path = tempDbPath();
    const first = open(path);
    first.insert(stickies).values({ userId: DEFAULT_USER_ID, summary: "Persist me" }).run();
    const installedBefore = first
      .select()
      .from(settings)
      .where(eq(settings.key, "installed_at"))
      .get()?.value;
    first.$client.close();

    const second = open(path);
    expect(second.select().from(stickies).all().map((s) => s.summary)).toEqual(["Persist me"]);
    expect(
      second.select().from(settings).where(eq(settings.key, "installed_at")).get()?.value,
    ).toBe(installedBefore);
  });

  it("rejects out-of-range scores and empty summaries", () => {
    const db = open(":memory:");
    const insert = (v: Partial<typeof stickies.$inferInsert>) =>
      db.insert(stickies).values({ userId: DEFAULT_USER_ID, summary: "x", ...v }).run();
    expect(() => insert({ urgency: 6 })).toThrow(/CHECK/);
    expect(() => insert({ importance: 0 })).toThrow(/CHECK/);
    expect(() => insert({ summary: "" })).toThrow(/CHECK/);
    expect(() => insert({ summary: "a".repeat(81) })).toThrow(/CHECK/);
  });
});

describe("GET /api/health", () => {
  it("reports ok with installation time and open sticky count", async () => {
    const db = open(":memory:");
    db.insert(stickies).values({ userId: DEFAULT_USER_ID, summary: "Open one" }).run();
    db.insert(stickies)
      .values({ userId: DEFAULT_USER_ID, summary: "Done one", status: "done" })
      .run();

    const res = await createApp(db).request("/api/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "ok", db: "ok", openStickies: 1 });
    expect(typeof body.installedAt).toBe("string");
  });

  it("returns 500 when the database is unavailable", async () => {
    const db = open(":memory:");
    db.$client.close();
    const res = await createApp(db).request("/api/health");
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ status: "error", db: "error" });
  });
});
