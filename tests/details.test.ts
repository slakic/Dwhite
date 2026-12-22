import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { openDb, type Db } from "../src/db/client.js";
import { activity, sourceRefs } from "../src/db/schema.js";
import { createApp } from "../src/server/app.js";
import { toMatchQuery } from "../src/domain/search.js";
import { detectSource, urlSourceKey } from "../src/domain/sources.js";
import { QUADRANT_WIDTH, quadrantAtSticky } from "../src/shared/board.js";
import type { ArchiveItemDto, BoardDto, SourceDto, StickyDetailDto, StickyDto } from "../src/shared/api.js";

let db: Db;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db);
});
afterEach(() => db.$client.close());

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await app.request(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (res.status === 204 ? undefined : await res.json()) as T };
}

async function create(summary: string, x = 100, y = 100): Promise<StickyDto> {
  return (await call<StickyDto>("POST", "/api/stickies", { summary, x, y })).body;
}

const archive = async (qs = "") => (await call<ArchiveItemDto[]>("GET", `/api/archive${qs}`)).body;
const types = () => db.select().from(activity).orderBy(asc(activity.id)).all().map((a) => a.type);

describe("editing in the detail panel", () => {
  it("updates fields and logs only what changed", async () => {
    const s = await create("Plan offsite");
    const res = await call<StickyDto>("PATCH", `/api/stickies/${s.id}`, {
      details: "Book **venue** and agenda",
      deadline: "2026-11-20",
      project: "  Atlas ",
    });
    expect(res.body).toMatchObject({ details: "Book **venue** and agenda", deadline: "2026-11-20", project: "Atlas" });

    const detail = (await call<StickyDetailDto>("GET", `/api/stickies/${s.id}`)).body;
    const edited = detail.activity.find((a) => a.type === "edited")!;
    expect(edited.data).toEqual({
      changes: {
        details: { from: "0 chars", to: "25 chars" },
        deadline: { from: null, to: "2026-11-20" },
        project: { from: null, to: "Atlas" },
      },
    });

    // Empty project clears it; unchanged values don't log again.
    await call("PATCH", `/api/stickies/${s.id}`, { project: "", deadline: "2026-11-20" });
    expect(types()).toEqual(["created", "edited", "edited"]);
    expect((await call<StickyDetailDto>("GET", `/api/stickies/${s.id}`)).body.sticky.project).toBeNull();
  });

  it("rejects invalid values", async () => {
    const s = await create("Validate");
    for (const body of [{}, { urgency: 6 }, { importance: 2.5 }, { deadline: "20-11-2026" }, { summary: "" }]) {
      expect((await call("PATCH", `/api/stickies/${s.id}`, body)).status).toBe(400);
    }
  });

  it("a score change that crosses quadrants moves the sticky to a free slot there", async () => {
    const s = await create("Rescore me");
    const other = await create("Already in Schedule", QUADRANT_WIDTH + 20, 70);
    const res = (await call<StickyDto>("PATCH", `/api/stickies/${s.id}`, { urgency: 2 })).body;
    expect(quadrantAtSticky(res.x, res.y)).toBe("schedule");
    expect(Math.abs(res.x - other.x) >= 200 || Math.abs(res.y - other.y) >= 110).toBe(true);
    expect(types()).toEqual(["created", "created", "rescored"]);
  });

  it("a score change within the quadrant keeps the position", async () => {
    const s = await create("Stay put");
    const res = (await call<StickyDto>("PATCH", `/api/stickies/${s.id}`, { urgency: 5 })).body;
    expect(res).toMatchObject({ urgency: 5, x: s.x, y: s.y });
  });
});

describe("completion and archive", () => {
  it("done leaves the board, reopen restores the last position", async () => {
    const s = await create("Finish report", 300, 200);
    const done = (await call<StickyDto>("POST", `/api/stickies/${s.id}/complete`, { comment: "Finished" })).body;
    expect(done.status).toBe("done");
    expect(done.completedAt).toBeTruthy();
    expect((await call<BoardDto>("GET", "/api/board")).body.stickies).toEqual([]);
    expect((await call("POST", `/api/stickies/${s.id}/complete`, { comment: "Finished" })).status).toBe(404);

    const reopened = (await call<StickyDto>("POST", `/api/stickies/${s.id}/reopen`)).body;
    expect(reopened).toMatchObject({ status: "open", completedAt: null, x: 300, y: 200 });
    expect(types()).toEqual(["created", "completed", "reopened"]);
  });

  it("requires a comment to close a sticky and keeps it in the history", async () => {
    const s = await create("Close with a note");
    for (const body of [undefined, {}, { comment: "" }, { comment: "  \n " }, { comment: "x".repeat(2001) }]) {
      expect((await call("POST", `/api/stickies/${s.id}/complete`, body)).status).toBe(400);
    }
    expect(types()).toEqual(["created"]);

    await call("POST", `/api/stickies/${s.id}/complete`, { comment: "  Sent to Ana,\nshe approved it " });
    await call("POST", `/api/stickies/${s.id}/reopen`);
    await call("POST", `/api/stickies/${s.id}/complete`, { comment: "Second round done" });
    const detail = (await call<StickyDetailDto>("GET", `/api/stickies/${s.id}`)).body;
    expect(detail.activity.filter((a) => a.type === "completed").map((a) => a.data)).toEqual([
      { comment: "Second round done" },
      { comment: "Sent to Ana,\nshe approved it" },
    ]);
  });

  it("finds done stickies by summary, details, project and source title, with prefixes", async () => {
    const a = await create("Quarterly numbers");
    await call("PATCH", `/api/stickies/${a.id}`, { details: "Ask finance for the reconciliation", project: "Atlas" });
    const b = await create("Unrelated");
    await call("POST", `/api/stickies/${b.id}/sources`, { url: "https://example.slack.com/archives/C1/p1", title: "Thread with Ana" });
    const open = await create("Still open reconciliation");
    for (const s of [a, b]) await call("POST", `/api/stickies/${s.id}/complete`, { comment: "Finished" });

    expect((await archive("?q=reconcil")).map((i) => i.sticky.id)).toEqual([a.id]);
    expect((await archive("?q=ana")).map((i) => i.sticky.id)).toEqual([b.id]);
    expect((await archive("?q=atlas")).map((i) => i.sticky.id)).toEqual([a.id]);
    expect((await archive("?q=reconcil"))[0]!.snippet).toContain("[[reconciliation]]");
    expect((await archive("?project=Atlas")).map((i) => i.sticky.id)).toEqual([a.id]);
    expect((await archive()).map((i) => i.sticky.id).sort()).toEqual([a.id, b.id].sort());
    expect((await archive('?q="))(*')).length).toBe(2); // nothing searchable → plain list
    expect((await archive("?q=reconciliation")).some((i) => i.sticky.id === open.id)).toBe(false);
  });

  it("filters by completion time range", async () => {
    const s = await create("Dated");
    await call("POST", `/api/stickies/${s.id}/complete`, { comment: "Finished" });
    const past = "2000-01-01T00:00:00.000Z";
    const future = "2100-01-01T00:00:00.000Z";
    expect((await archive(`?from=${past}&to=${future}`)).length).toBe(1);
    expect((await archive(`?from=${future}`)).length).toBe(0);
    expect((await call("GET", "/api/archive?from=yesterday")).status).toBe(400);
  });

  it("deleting a done sticky removes it from search", async () => {
    const s = await create("Ephemeral thing");
    await call("POST", `/api/stickies/${s.id}/complete`, { comment: "Finished" });
    expect((await call("DELETE", `/api/stickies/${s.id}`)).status).toBe(204);
    expect(await archive("?q=ephemeral")).toEqual([]);
  });
});

describe("source links", () => {
  it("adds, detects type, refuses duplicates, removes", async () => {
    const s = await create("Linked");
    const other = await create("Other");
    const url = "https://acme.slack.com/archives/C1/p123?utm_source=x#frag";
    const added = await call<SourceDto>("POST", `/api/stickies/${s.id}/sources`, { url });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ source: "slack", title: "acme.slack.com/archives/C1/p123" });

    const sameSticky = await call<{ error: string }>("POST", `/api/stickies/${s.id}/sources`, {
      url: "https://ACME.slack.com/archives/C1/p123",
    });
    expect(sameSticky.status).toBe(409);
    expect(sameSticky.body.error).toMatch(/already on this sticky/);
    const otherSticky = await call<{ error: string }>("POST", `/api/stickies/${other.id}/sources`, { url });
    expect(otherSticky.status).toBe(409);
    expect(otherSticky.body.error).toContain(`#${s.id}`);

    expect((await call<BoardDto>("GET", "/api/board")).body.stickies.find((x) => x.id === s.id)!.sourceCount).toBe(1);
    expect((await call("DELETE", `/api/stickies/${s.id}/sources/${added.body.id}`)).status).toBe(204);
    expect((await call("POST", `/api/stickies/${other.id}/sources`, { url })).status).toBe(201);
    expect(types().filter((t) => t.startsWith("source"))).toEqual(["source_added", "source_removed", "source_added"]);
  });

  it("rejects non-http links and deletes sources with their sticky", async () => {
    const s = await create("Cascade");
    expect((await call("POST", `/api/stickies/${s.id}/sources`, { url: "javascript:alert(1)" })).status).toBe(400);
    await call("POST", `/api/stickies/${s.id}/sources`, { url: "https://example.com/a" });
    await call("DELETE", `/api/stickies/${s.id}`);
    expect(db.select().from(sourceRefs).all()).toEqual([]);
  });
});

describe("helpers", () => {
  it("builds safe prefix match queries", () => {
    expect(toMatchQuery("roadmap rev")).toBe('"roadmap"* "rev"*');
    expect(toMatchQuery('a"b OR c*')).toBe('"a"* "b"* "OR"* "c"*');
    expect(toMatchQuery("  ()  ")).toBeNull();
  });

  it("detects source types and normalizes link keys", () => {
    expect(detectSource("https://tldv.io/app/meetings/1")).toBe("tldv");
    expect(detectSource("https://acme.youtrack.cloud/issue/DEV-1")).toBe("youtrack");
    expect(detectSource("https://mail.google.com/mail/u/0/#inbox/1")).toBe("gmail");
    expect(detectSource("https://example.com")).toBe("other");
    expect(urlSourceKey("https://Example.com/a/?utm_medium=x&b=1#top")).toBe("url:https://example.com/a/?b=1");
  });
});
