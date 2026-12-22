import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { openDb, DEFAULT_USER_ID as U, type Db } from "../src/db/client.js";
import { activity, stickies } from "../src/db/schema.js";
import { acceptProposal, submitProposals } from "../src/domain/proposals.js";
import { completeSticky, createSticky, getStickyDetail, reopenSticky, updateSticky } from "../src/domain/stickies.js";
import { getTimeline } from "../src/domain/timeline.js";
import { createApp } from "../src/server/app.js";
import { openDays, rangeStart, ticks } from "../src/web/timeline/scale.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.$client.close());

const at = (day: string) => `2026-${day}T10:00:00.000Z`;
let x = 20;
function sticky(summary: string, created: string) {
  x += 210;
  const s = createSticky(db, U, { summary, x: x % 800, y: 100 });
  db.update(stickies).set({ createdAt: at(created) }).where(eq(stickies.id, s.id)).run();
  return s.id;
}
/** Runs a change, then backdates the log entry it wrote (and the done date) to `day`. */
function backdate(id: number, type: string, day: string, change: () => unknown) {
  change();
  const row = db.select().from(activity).where(and(eq(activity.stickyId, id), eq(activity.type, type))).all().at(-1)!;
  db.update(activity).set({ at: at(day) }).where(eq(activity.id, row.id)).run();
  if (type === "completed") db.update(stickies).set({ completedAt: at(day) }).where(eq(stickies.id, id)).run();
}
const complete = (id: number, day: string) => backdate(id, "completed", day, () => completeSticky(db, U, id, "Finished"));
const reopen = (id: number, day: string) => backdate(id, "reopened", day, () => reopenSticky(db, U, id));
function merge(keep: number, absorb: number, day: string) {
  backdate(absorb, "merged", day, () => {
    const r = submitProposals(db, U, { origin: "chat", sourcesScanned: [] }, [
      { kind: "merge", stickyId: keep, mergeStickyId: absorb, rationale: "same", sourceRefs: [] },
    ]);
    const id = db.$client.prepare("SELECT max(id) AS id FROM proposals").get() as { id: number };
    expect(r).toBeTruthy();
    expect(acceptProposal(db, U, id.id, { via: "app" }).ok).toBe(true);
  });
}

describe("getTimeline", () => {
  it("gives an open sticky one period without an end", () => {
    const id = sticky("Open", "11-01");
    expect(getTimeline(db, U)).toMatchObject([{ id, summary: "Open", status: "open", openPeriods: [{ from: at("11-01"), to: null }] }]);
  });

  it("ends a done sticky at its done date", () => {
    const id = sticky("Done", "11-01");
    complete(id, "11-05");
    expect(getTimeline(db, U)[0]).toMatchObject({ status: "done", openPeriods: [{ from: at("11-01"), to: at("11-05") }] });
  });

  it("leaves a gap while a reopened sticky was closed", () => {
    const id = sticky("Back again", "11-01");
    complete(id, "11-05");
    reopen(id, "11-08");
    expect(getTimeline(db, U)[0]!.openPeriods).toEqual([
      { from: at("11-01"), to: at("11-05") },
      { from: at("11-08"), to: null },
    ]);
    complete(id, "11-12");
    expect(getTimeline(db, U)[0]!.openPeriods).toEqual([
      { from: at("11-01"), to: at("11-05") },
      { from: at("11-08"), to: at("11-12") },
    ]);
  });

  it("ends a merged sticky at the merge and names the sticky it went into", () => {
    const keep = sticky("Keep", "11-01");
    const dup = sticky("Duplicate", "11-03");
    merge(keep, dup, "11-06");
    const items = getTimeline(db, U);
    expect(items.find((i) => i.id === dup)).toMatchObject({
      status: "merged",
      mergedIntoId: keep,
      openPeriods: [{ from: at("11-03"), to: at("11-06") }],
    });
    // The sticky that was kept stays open.
    expect(items.find((i) => i.id === keep)).toMatchObject({ status: "open", openPeriods: [{ from: at("11-01"), to: null }] });
  });

  it("returns what was open at some point since `from`, oldest first", () => {
    const early = sticky("Closed before", "11-01");
    const late = sticky("Closed after", "11-04");
    const open = sticky("Still open", "11-02");
    complete(early, "11-05");
    complete(late, "11-20");
    expect(getTimeline(db, U, at("11-10")).map((i) => i.id)).toEqual([open, late]);
    expect(getTimeline(db, U).map((i) => i.id)).toEqual([early, open, late]);
  });

  it("carries the fields used for grouping", () => {
    const id = sticky("Grouped", "11-01");
    updateSticky(db, U, id, { project: "Website", urgency: 5, importance: 2 });
    expect(getTimeline(db, U)[0]).toMatchObject({ project: "Website", urgency: 5, importance: 2 });
  });
});

describe("GET /api/timeline", () => {
  it("applies `from` and rejects a bad one", async () => {
    const app = createApp(db);
    const id = sticky("Closed", "11-01");
    complete(id, "11-05");
    expect(await (await app.request("/api/timeline")).json()).toHaveLength(1);
    expect(await (await app.request(`/api/timeline?from=${at("11-10")}`)).json()).toEqual([]);
    expect((await app.request("/api/timeline?from=yesterday")).status).toBe(400);
  });
});

describe("merged sticky details", () => {
  it("open in the app, but stay hidden from Claude's tools", async () => {
    const keep = sticky("Keep", "11-01");
    const dup = sticky("Duplicate", "11-03");
    merge(keep, dup, "11-06");
    const res = await createApp(db).request(`/api/stickies/${dup}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sticky: { status: "merged" }, activity: [{ type: "merged", data: { into: keep } }, { type: "created" }] });
    expect(() => getStickyDetail(db, U, dup)).toThrow("not found");
  });
});

describe("timeline scale", () => {
  const now = new Date(2026, 11, 22, 15, 30);

  it("starts a range at local midnight that many days ago", () => {
    expect(rangeStart(30, now)).toEqual(new Date(2026, 10, 22));
  });

  it("counts only the time a sticky was open", () => {
    const d = (day: number) => new Date(2026, 11, day, 15, 30).toISOString();
    expect(openDays([{ from: d(1), to: d(5) }, { from: d(12), to: null }], now)).toBe("14d");
    expect(openDays([{ from: d(22), to: null }], now)).toBe("<1d");
  });

  it("spaces ticks by the room there is: days, then Mondays, then months", () => {
    expect(ticks(rangeStart(7, now), now, 900)).toHaveLength(8);
    const weekly = ticks(rangeStart(90, now), now, 900);
    expect(weekly.length).toBeGreaterThan(5);
    expect(weekly.every((t) => t.getDay() === 1)).toBe(true);
    const monthly = ticks(new Date(2025, 0, 1), now, 900);
    expect(monthly.every((t) => t.getDate() === 1)).toBe(true);
  });

  it("keeps ticks readable over many years", () => {
    expect(ticks(new Date(2016, 0, 1), now, 900).length).toBeLessThan(20);
  });
});
