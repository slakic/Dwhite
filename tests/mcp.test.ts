import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eq } from "drizzle-orm";
import { openDb, DEFAULT_USER_ID, type Db } from "../src/db/client.js";
import { activity, stickies } from "../src/db/schema.js";
import { createApp } from "../src/server/app.js";
import { createMcpServer } from "../src/server/mcp/server.js";
import { addDays, localDate, localDayRange, startOfLocalDay } from "../src/domain/time.js";
import { QUADRANT_WIDTH } from "../src/shared/board.js";
import type { StickyDto } from "../src/shared/api.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let client: Client;

beforeEach(async () => {
  db = openDb(":memory:");
  app = createApp(db);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(serverSide);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  db.$client.close();
});

async function rest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await app.request(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const create = (summary: string, x = 100, y = 100) => rest<StickyDto>("POST", "/api/stickies", { summary, x, y });

async function tool<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
  const text = res.content[0]!.text;
  return { isError: Boolean(res.isError), text, data: res.isError ? (undefined as T) : (JSON.parse(text) as T) };
}

describe("MCP server", () => {
  it("only the proposal and review tools write, none destructively, and instructions forbid external writes", async () => {
    const { tools } = await client.listTools();
    const writers = tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name);
    expect(writers.sort()).toEqual(["apply_proposals", "reject_proposals", "save_daily_review", "submit_proposals"]);
    expect(tools.every((t) => t.annotations?.destructiveHint === false)).toBe(true);
    expect(tools).toHaveLength(12);
    expect(client.getInstructions()).toMatch(/never writes to external tools/i);
    expect(client.getInstructions()).toMatch(/explicitly approved/i);
  });

  it("get_context returns about me, date in the user's zone, scoring rules and counts", async () => {
    await rest("PUT", "/api/profile", { aboutMe: "Tech lead on Atlas. Ana's requests matter.", timezone: "Europe/Belgrade" });
    await create("Do one");
    await create("Schedule one", QUADRANT_WIDTH + 100, 100);
    const { data } = await tool<{
      today: string;
      timezone: string;
      aboutMe: string;
      scoring: { threshold: number };
      board: { openTotal: number; openByQuadrant: Record<string, number> };
    }>("get_context");
    expect(data.timezone).toBe("Europe/Belgrade");
    expect(data.today).toBe(localDate(new Date(), "Europe/Belgrade"));
    expect(data.aboutMe).toContain("Atlas");
    expect(data.scoring.threshold).toBe(4);
    expect(data.board).toMatchObject({ openTotal: 2, openByQuadrant: { do: 1, schedule: 1, delegate: 0, eliminate: 0 } });
  });

  it("get_context asks Claude to help set up a new instance, and stops once it is set up", async () => {
    const before = await tool<{ setupNote?: string; userName: string }>("get_context");
    expect(before.data.setupNote).toMatch(/new Dwhite instance/);
    expect(before.data.userName).toBe("Me");

    await rest("POST", "/api/setup", { name: "Ana", timezone: "Europe/Belgrade" });
    const after = await tool<{ setupNote?: string; userName: string }>("get_context");
    expect(after.data.setupNote).toBeUndefined();
    expect(after.data.userName).toBe("Ana");
  });

  it("list_stickies filters by quadrant, project, deadline and status", async () => {
    const a = await create("Urgent fix");
    const b = await create("Long-term plan", QUADRANT_WIDTH + 100, 100);
    const soon = addDays(localDate(new Date(), "UTC"), 2);
    await rest("PATCH", `/api/stickies/${a.id}`, { project: "Atlas", deadline: soon });
    await rest("PATCH", `/api/stickies/${b.id}`, { details: "x".repeat(300) });

    const ids = async (args: Record<string, unknown>) =>
      (await tool<{ stickies: Array<{ id: number }> }>("list_stickies", args)).data.stickies.map((s) => s.id);
    expect(await ids({ quadrant: "do" })).toEqual([a.id]);
    expect(await ids({ project: "Atlas" })).toEqual([a.id]);
    expect(await ids({ deadlineWithinDays: 3 })).toEqual([a.id]);
    expect(await ids({ deadlineWithinDays: 1 })).toEqual([]);

    const listed = (await tool<{ stickies: Array<{ id: number; detailsPreview: string; quadrant: string }> }>("list_stickies")).data.stickies;
    expect(listed.find((s) => s.id === b.id)).toMatchObject({ quadrant: "schedule" });
    expect(listed.find((s) => s.id === b.id)!.detailsPreview.length).toBe(201);

    await rest("POST", `/api/stickies/${a.id}/complete`, { comment: "Finished" });
    expect(await ids({})).toEqual([b.id]);
    expect(await ids({ status: "done" })).toEqual([a.id]);
  });

  it("list_stickies finds neglected stickies", async () => {
    const old = await create("Forgotten");
    await create("Fresh");
    db.update(stickies).set({ lastTouchedAt: "2020-01-01T00:00:00.000Z" }).where(eq(stickies.id, old.id)).run();
    const { data } = await tool<{ stickies: Array<{ id: number }> }>("list_stickies", { untouchedDays: 14 });
    expect(data.stickies.map((s) => s.id)).toEqual([old.id]);
  });

  it("get_sticky returns details, sources and history; unknown id is a tool error", async () => {
    const s = await create("Linked task");
    await rest("PATCH", `/api/stickies/${s.id}`, { details: "Full details here" });
    await rest("POST", `/api/stickies/${s.id}/sources`, { url: "https://acme.slack.com/archives/C1/p9", title: "Thread" });
    const { data } = await tool<{ details: string; sources: Array<{ title: string }>; history: Array<{ type: string }> }>("get_sticky", { id: s.id });
    expect(data.details).toBe("Full details here");
    expect(data.sources.map((x) => x.title)).toEqual(["Thread"]);
    expect(data.history.map((h) => h.type)).toEqual(["source_added", "edited", "created"]);

    const missing = await tool("get_sticky", { id: 999 });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/not found/);
  });

  it("search_stickies matches open and done stickies by prefix", async () => {
    const open = await create("Migrate the billing database");
    const done = await create("Billing invoice export");
    await rest("POST", `/api/stickies/${done.id}/complete`, { comment: "Finished" });
    const search = async (args: Record<string, unknown>) =>
      (await tool<{ results: Array<{ id: number; match: string }> }>("search_stickies", args)).data.results;
    expect((await search({ query: "bill" })).map((r) => r.id).sort()).toEqual([open.id, done.id].sort());
    expect((await search({ query: "bill", status: "open" })).map((r) => r.id)).toEqual([open.id]);
    expect((await search({ query: "migrat" }))[0]!.match).toContain("Migrate");
    expect(await search({ query: "?!" })).toEqual([]);
  });

  it("get_activity groups today's events per sticky, including deleted ones", async () => {
    await rest("PUT", "/api/profile", { timezone: "Europe/Belgrade" });
    const kept = await create("Kept");
    const gone = await create("Gone");
    await rest("POST", `/api/stickies/${kept.id}/complete`, { comment: "Finished" });
    await rest("DELETE", `/api/stickies/${gone.id}`);
    // An old event outside today must not appear.
    db.insert(activity).values({ userId: DEFAULT_USER_ID, stickyId: kept.id, type: "edited", origin: "manual", at: "2020-01-01T10:00:00.000Z" }).run();

    const { data } = await tool<{ stickies: Array<{ summary: string; status: string; events: Array<{ type: string }> }> }>("get_activity");
    expect(data.stickies.map((s) => [s.summary, s.status, s.events.map((e) => e.type)])).toEqual([
      ["Kept", "done", ["created", "completed"]],
      ["Gone", "deleted", ["created", "deleted"]],
    ]);

    const old = await tool<{ stickies: unknown[] }>("get_activity", { from: "2020-01-01" });
    expect(old.data.stickies).toHaveLength(1);
    expect((await tool("get_activity", { from: "2026-01-10", to: "2026-01-01" })).isError).toBe(true);
    expect((await tool("get_activity", { from: "2026-01-01", to: "2026-03-01" })).isError).toBe(true);
  });

  it("rejects invalid arguments", async () => {
    const res = await tool("list_stickies", { quadrant: "urgent" });
    expect(res.isError).toBe(true);
  });
});

describe("profile API", () => {
  it("saves about me and a valid time zone, rejects unknown zones", async () => {
    expect(await rest("GET", "/api/profile")).toMatchObject({ aboutMe: "", timezone: null, focusLimit: 5 });
    await rest("PUT", "/api/profile", { aboutMe: "Hello", timezone: "Europe/Belgrade" });
    expect(await rest("GET", "/api/profile")).toMatchObject({ aboutMe: "Hello", timezone: "Europe/Belgrade" });
    const res = await app.request("/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ timezone: "Mars/Olympus" }),
    });
    expect(res.status).toBe(409);
  });
});

describe("time zone helpers", () => {
  it("computes local midnight across DST changes", () => {
    // Europe/Belgrade: CET (+1) in winter, CEST (+2) in summer; DST starts 2026-03-29.
    expect(startOfLocalDay("2026-01-15", "Europe/Belgrade").toISOString()).toBe("2026-01-14T23:00:00.000Z");
    expect(startOfLocalDay("2026-07-15", "Europe/Belgrade").toISOString()).toBe("2026-07-14T22:00:00.000Z");
    expect(localDayRange("2026-03-29", "2026-03-29", "Europe/Belgrade")).toEqual({
      start: "2026-03-28T23:00:00.000Z",
      end: "2026-03-29T22:00:00.000Z",
    });
    // US DST ended 2026-11-01: EST (-5) on Nov 6, EDT (-4) in July.
    expect(startOfLocalDay("2026-11-06", "America/New_York").toISOString()).toBe("2026-11-06T05:00:00.000Z");
    expect(startOfLocalDay("2026-07-01", "America/New_York").toISOString()).toBe("2026-07-01T04:00:00.000Z");
  });

  it("formats the local date of an instant", () => {
    expect(localDate(new Date("2026-11-05T23:30:00Z"), "Europe/Belgrade")).toBe("2026-11-06");
    expect(localDate(new Date("2026-11-05T23:30:00Z"), "UTC")).toBe("2026-11-05");
  });
});
