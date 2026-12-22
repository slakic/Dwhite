import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, eq, sql } from "drizzle-orm";
import { backupDirFor, openDb, DEFAULT_USER_ID as U, type Db } from "../src/db/client.js";
import { activity, dailyReviews, proposals, scanState, settings, sourceRefs, stickies } from "../src/db/schema.js";
import { completeSetup, resetInstance } from "../src/domain/instance.js";
import { getProfile } from "../src/domain/profile.js";
import { addSource, createScoredSticky, searchArchive, completeSticky } from "../src/domain/stickies.js";
import { submitProposals } from "../src/domain/proposals.js";
import { saveDailyReview } from "../src/domain/today.js";
import { createApp } from "../src/server/app.js";

const opened: Db[] = [];
const dirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "dwhite-instance-"));
  dirs.push(dir);
  return join(dir, "dwhite.db");
}

function open(path = ":memory:"): Db {
  const db = openDb(path);
  opened.push(db);
  return db;
}

afterEach(() => {
  for (const db of opened.splice(0)) if (db.$client.open) db.$client.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const n = (db: Db, table: typeof stickies | typeof proposals | typeof activity | typeof sourceRefs | typeof dailyReviews | typeof scanState) =>
  db.select({ n: count() }).from(table).get()!.n;

/** A database with something in every part "Start fresh" can remove. */
function populated(path?: string): Db {
  const db = open(path);
  completeSetup(db, U, { name: "Ana", aboutMe: "Tech lead", timezone: "Europe/Belgrade", focusLimit: 3, scanSources: ["slack", "gmail"] });
  const s = createScoredSticky(db, U, { summary: "Ship the release", urgency: 5, importance: 5 }, { origin: "manual" });
  addSource(db, U, s.id, { url: "https://example.slack.com/archives/C1/p1700000000000100", title: "Release thread" });
  const done = createScoredSticky(db, U, { summary: "Old archived thing", urgency: 2, importance: 2 }, { origin: "manual" });
  completeSticky(db, U, done.id, "Finished");
  submitProposals(db, U, { sourcesScanned: [{ source: "slack", to: "2026-11-01T00:00:00.000Z", status: "ok" }] }, [
    { kind: "question", question: "Who owns the release?", stickyId: s.id },
  ]);
  saveDailyReview(db, U, "2026-11-10", "Shipped things.");
  return db;
}

describe("first-run setup", () => {
  it("a new database needs the welcome; finishing it saves the profile", () => {
    const db = open();
    expect(getProfile(db, U)).toMatchObject({ setupComplete: false, name: "Me", aboutMe: "" });

    const p = completeSetup(db, U, { name: "Ana", aboutMe: "Tech lead", timezone: "Europe/Belgrade", focusLimit: 3, scanSources: ["gmail"] });
    expect(p).toMatchObject({ setupComplete: true, name: "Ana", aboutMe: "Tech lead", timezone: "Europe/Belgrade", focusLimit: 3, scanSources: ["gmail"] });
  });

  it("skipping keeps the defaults and leaves the time zone for the app to report", () => {
    const db = open();
    expect(completeSetup(db, U, { skip: true })).toMatchObject({ setupComplete: true, name: "Me", timezone: null, focusLimit: 5 });
  });

  it("databases already in use count as set up after the update", () => {
    const path = tempDbPath();
    const db = open(path);
    createScoredSticky(db, U, { summary: "Existing work", urgency: 4, importance: 4 }, { origin: "manual" });
    // Pretend this database was created before the setup migration existed.
    db.delete(settings).where(eq(settings.key, "setup_completed_at")).run();
    const newest = db.$client.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1").get() as { created_at: number };
    db.$client.prepare("DELETE FROM __drizzle_migrations WHERE created_at = ?").run(newest.created_at);
    db.$client.close();

    expect(getProfile(open(path), U).setupComplete).toBe(true);
  });

  it("an untouched database stays new after the update", () => {
    const db = open();
    expect(getProfile(db, U).setupComplete).toBe(false);
  });
});

describe("start fresh", () => {
  it("removes everything chosen and the welcome comes back", () => {
    const db = populated();
    const parts = resetInstance(db, U, ["stickies", "profile", "reviews"]);
    expect(parts).toEqual(["stickies", "profile", "inbox", "reviews"]);

    expect([n(db, stickies), n(db, sourceRefs), n(db, activity), n(db, proposals), n(db, scanState), n(db, dailyReviews)]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM sticky_search`).n).toBe(0);
    expect(searchArchive(db, U, { q: "archived" })).toEqual([]);
    expect(getProfile(db, U)).toMatchObject({ setupComplete: false, name: "Me", aboutMe: "", timezone: null, focusLimit: 5, scanSources: ["slack"] });
  });

  it("numbering starts again at #1", () => {
    const db = populated();
    resetInstance(db, U, ["stickies"]);
    expect(createScoredSticky(db, U, { summary: "First", urgency: 4, importance: 4 }, { origin: "manual" }).id).toBe(1);
  });

  it("keeps what was not chosen", () => {
    const db = populated();
    resetInstance(db, U, ["reviews"]);
    expect(n(db, stickies)).toBe(2);
    expect(n(db, proposals)).toBe(1);
    expect(n(db, dailyReviews)).toBe(0);
    expect(getProfile(db, U)).toMatchObject({ setupComplete: true, name: "Ana", aboutMe: "Tech lead" });
  });

  it("clearing only the profile keeps the board", () => {
    const db = populated();
    resetInstance(db, U, ["profile"]);
    expect(n(db, stickies)).toBe(2);
    expect(getProfile(db, U).setupComplete).toBe(false);
    expect(db.select().from(settings).where(eq(settings.key, "installed_at")).get()).toBeDefined();
  });
});

describe("setup and reset routes", () => {
  it("POST /api/setup finishes the welcome", async () => {
    const app = createApp(open());
    const res = await app.request("/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Ana", timezone: "Europe/Belgrade", aboutMe: "" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ setupComplete: true, name: "Ana" });
  });

  it("POST /api/reset needs the confirmation phrase", async () => {
    const app = createApp(populated());
    const res = await app.request("/api/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parts: ["stickies"], confirm: "yes" }),
    });
    expect(res.status).toBe(400);
  });

  it("takes a backup before resetting", async () => {
    const path = tempDbPath();
    const db = populated(path);
    const dir = backupDirFor(path);
    const app = createApp(db, { backupDir: dir });
    const res = await app.request("/api/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parts: ["stickies"], confirm: "START FRESH" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { backupFile: string; parts: string[] };
    expect(body.parts).toEqual(["stickies", "inbox"]);
    expect(body.backupFile).toMatch(/^pre-reset-.*\.db$/);
    expect(existsSync(join(dir, body.backupFile))).toBe(true);
    expect(n(db, stickies)).toBe(0);
  });

  it("deletes the backups when asked, without taking a new one", async () => {
    const path = tempDbPath();
    const db = populated(path);
    const dir = backupDirFor(path);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "auto-2026-11-10.db"), "x");
    writeFileSync(join(dir, "pre-update-1.db"), "x");
    const app = createApp(db, { backupDir: dir });
    const res = await app.request("/api/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parts: ["backups"], confirm: "START FRESH" }),
    });
    expect(await res.json()).toMatchObject({ parts: ["backups"], backupFile: null, backupsDeleted: 2 });
    expect(readdirSync(dir)).toEqual([]);
    expect(n(db, stickies)).toBe(2);
  });
});
