import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eq } from "drizzle-orm";
import { openDb, DEFAULT_USER_ID as U, type Db } from "../src/db/client.js";
import { activity, stickies } from "../src/db/schema.js";
import { updateProfile } from "../src/domain/profile.js";
import { acceptProposal, submitProposals } from "../src/domain/proposals.js";
import { buildEndOfDayPrompt, buildReviewTodayPrompt } from "../src/domain/prompts.js";
import { completeSticky, createSticky, peekSticky, updateSticky } from "../src/domain/stickies.js";
import { addDays, localDate } from "../src/domain/time.js";
import { getToday, listDailyReviews, saveDailyReview, setFocus } from "../src/domain/today.js";
import { createApp } from "../src/server/app.js";
import { createMcpServer } from "../src/server/mcp/server.js";

let db: Db;
const TZ = "Europe/Belgrade";
beforeEach(() => {
  db = openDb(":memory:");
  updateProfile(db, U, { timezone: TZ });
});
afterEach(() => db.$client.close());

let x = 20;
const sticky = (summary: string) => {
  x += 210;
  return createSticky(db, U, { summary, x: x % 800, y: 100 + Math.floor(x / 800) * 120 });
};
const today = () => localDate(new Date(), TZ);

describe("getToday", () => {
  it("lists today's focus with done ones, deadlines within 3 days or overdue, neglected stickies", () => {
    const a = sticky("Focus open");
    const b = sticky("Focus done");
    const c = sticky("Focus tomorrow");
    for (const s of [a, b]) setFocus(db, U, s.id, today());
    setFocus(db, U, c.id, addDays(today(), 1));
    completeSticky(db, U, b.id, "Finished");

    const overdue = sticky("Overdue");
    const in3 = sticky("Due in 3 days");
    const in4 = sticky("Due in 4 days");
    updateSticky(db, U, overdue.id, { deadline: addDays(today(), -2) });
    updateSticky(db, U, in3.id, { deadline: addDays(today(), 3) });
    updateSticky(db, U, in4.id, { deadline: addDays(today(), 4) });

    const old = sticky("Forgotten");
    db.update(stickies).set({ lastTouchedAt: "2020-01-01T00:00:00.000Z" }).where(eq(stickies.id, old.id)).run();

    const t = getToday(db, U);
    expect(t.date).toBe(today());
    expect(t.focus.map((s) => [s.summary, s.status])).toEqual([
      ["Focus open", "open"],
      ["Focus done", "done"],
    ]);
    expect(t.deadlines.map((s) => s.summary)).toEqual(["Overdue", "Due in 3 days"]);
    expect(t.neglected.map((s) => s.summary)).toEqual(["Forgotten"]);
    expect(t.focusLimit).toBe(5);
  });

  it("shows the latest previous review, not today's", () => {
    saveDailyReview(db, U, addDays(today(), -3), "older");
    saveDailyReview(db, U, addDays(today(), -1), "yesterday");
    saveDailyReview(db, U, today(), "today");
    expect(getToday(db, U).lastReview?.summaryMarkdown).toBe("yesterday");
  });
});

describe("tomorrow's focus (acceptance 9)", () => {
  it("accepting the evening set_focus shows those stickies (max 5) the next morning", () => {
    const now = new Date();
    const tomorrow = addDays(localDate(now, TZ), 1);
    const ids = ["A", "B", "C"].map((n) => sticky(n).id);
    const keepToday = sticky("Today only");
    setFocus(db, U, keepToday.id, today());

    const r = submitProposals(db, U, {}, [{ kind: "set_focus", date: tomorrow, stickyIds: ids, rationale: "deadlines" }]);
    expect(acceptProposal(db, U, r.results[0]!.id!, { via: "chat" }).ok).toBe(true);

    expect(getToday(db, U, now).focus.map((s) => s.summary)).toEqual(["Today only"]);
    const nextMorning = new Date(now.getTime() + 24 * 3600_000);
    const morning = getToday(db, U, nextMorning);
    expect(morning.date).toBe(tomorrow);
    expect(morning.focus.map((s) => s.id).sort()).toEqual(ids.sort());
    expect(morning.focus.length).toBeLessThanOrEqual(morning.focusLimit);
  });
});

describe("manual focus", () => {
  it("sets and clears focus, logs it, and doesn't make proposals stale", () => {
    const s = sticky("Focus me");
    const before = peekSticky(db, U, s.id)!.updatedAt;
    const move = submitProposals(db, U, {}, [{ kind: "move", stickyId: s.id, urgency: 5, importance: 5, rationale: "x" }]).results[0]!.id!;
    setFocus(db, U, s.id, today());
    expect(peekSticky(db, U, s.id)!.updatedAt).toBe(before);
    setFocus(db, U, s.id, null);
    expect(acceptProposal(db, U, move, { via: "app" }).ok).toBe(true);
    const types = db.select().from(activity).where(eq(activity.stickyId, s.id)).all().map((a) => a.type);
    expect(types).toEqual(["created", "focus_set", "focus_cleared", "rescored"]);
  });
});

describe("daily reviews", () => {
  it("saving again for the same day replaces the summary", () => {
    saveDailyReview(db, U, "2026-11-05", "first");
    saveDailyReview(db, U, "2026-11-05", "second");
    saveDailyReview(db, U, "2026-11-06", "next day");
    expect(listDailyReviews(db, U).map((r) => [r.date, r.summaryMarkdown])).toEqual([
      ["2026-11-06", "next day"],
      ["2026-11-05", "second"],
    ]);
    expect(() => saveDailyReview(db, U, "2026-11-07", "  ")).toThrow(/empty/);
  });
});

describe("day prompts", () => {
  it("end of day keeps recorded and inferred activity apart", () => {
    const text = buildEndOfDayPrompt();
    expect(text).toContain('"Recorded in Dwhite", strictly from get_activity');
    expect(text).toContain("Don't read other tools unless I ask");
    expect(text).toContain("save_daily_review");
    expect(text).toContain('ONE "set_focus" for tomorrow');
    const withSlack = buildEndOfDayPrompt({ sources: ["slack"] });
    expect(withSlack).toContain('look at Slack for what I did today outside Dwhite');
    expect(withSlack).toContain('"Seen in your tools (inferred)"');
    expect(withSlack).toContain('Never treat it as proof a sticky is done');
  });

  it("morning review proposes rather than changes", () => {
    const text = buildReviewTodayPrompt();
    expect(text).toContain("get_today");
    expect(text).toContain("Propose changes, don't make them");
  });
});

describe("MCP and REST", () => {
  it("get_today, save_daily_review and the day prompts work over MCP", async () => {
    const s = sticky("On focus");
    setFocus(db, U, s.id, today());
    const [c, srv] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db).connect(srv);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(c);
    const call = async (name: string, args: Record<string, unknown>) =>
      JSON.parse(((await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0]!.text);

    const t = await call("get_today", {});
    expect(t.focus.map((f: { summary: string; quadrant: string }) => [f.summary, f.quadrant])).toEqual([["On focus", "do"]]);

    const saved = await call("save_daily_review", { summaryMarkdown: "## Recorded in Dwhite\n- nothing" });
    expect(saved.date).toBe(today());

    const prompts = (await client.listPrompts()).prompts.map((p) => p.name).sort();
    expect(prompts).toEqual(["add_info", "end_of_day", "review_today", "scan"]);
    const eod = await client.getPrompt({ name: "end_of_day", arguments: { sources: "slack,youtrack" } });
    expect((eod.messages[0]!.content as { text: string }).text).toContain("look at Slack, YouTrack");
    await client.close();
  });

  it("serves today, reviews and the focus toggle over REST", async () => {
    const app = createApp(db);
    const s = sticky("Rest focus");
    const put = (body: unknown) =>
      app.request(`/api/stickies/${s.id}/focus`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await put({ date: today() })).status).toBe(200);
    expect((await put({ date: "tomorrow" })).status).toBe(400);
    const t = (await (await app.request("/api/today")).json()) as { focus: Array<{ id: number }> };
    expect(t.focus.map((f) => f.id)).toEqual([s.id]);
    saveDailyReview(db, U, today(), "done for today");
    expect(await (await app.request("/api/reviews")).json()).toEqual([expect.objectContaining({ summaryMarkdown: "done for today" })]);
    expect(((await (await app.request("/api/prompts/end-of-day")).json()) as { text: string }).text).toContain("Recorded in Dwhite");
  });
});
