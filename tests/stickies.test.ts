import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { openDb, type Db } from "../src/db/client.js";
import { activity } from "../src/db/schema.js";
import { createApp } from "../src/server/app.js";
import { QUADRANT_HEIGHT, QUADRANT_WIDTH } from "../src/shared/board.js";
import type { BoardDto, StickyDto } from "../src/shared/api.js";

let db: Db;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db);
});
afterEach(() => db.$client.close());

function call(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function create(summary: string, x = 100, y = 100): Promise<StickyDto> {
  const res = await call("POST", "/api/stickies", { summary, x, y });
  expect(res.status).toBe(201);
  return (await res.json()) as StickyDto;
}

function activityTypes(): string[] {
  return db.select().from(activity).orderBy(asc(activity.id)).all().map((a) => a.type);
}

describe("sticky API", () => {
  it("creates a sticky with scores from the quadrant it was placed in", async () => {
    const s = await create("  Reply to Ana  ", QUADRANT_WIDTH + 100, 100);
    expect(s).toMatchObject({ summary: "Reply to Ana", urgency: 2, importance: 4, status: "open" });

    const board = (await (await call("GET", "/api/board")).json()) as BoardDto;
    expect(board.threshold).toBe(4);
    expect(board.stickies.map((x) => x.id)).toEqual([s.id]);
    expect(activityTypes()).toEqual(["created"]);
  });

  it("rejects invalid input and placement outside the board", async () => {
    expect((await call("POST", "/api/stickies", { summary: "", x: 1, y: 1 })).status).toBe(400);
    expect((await call("POST", "/api/stickies", { summary: "a".repeat(81), x: 1, y: 1 })).status).toBe(400);
    const outside = await call("POST", "/api/stickies", { summary: "Nope", x: -500, y: 0 });
    expect(outside.status).toBe(422);
    expect(await outside.json()).toMatchObject({ code: "outside_board" });
  });

  it("moving within a quadrant only saves the position", async () => {
    const s = await create("Within");
    const res = await call("PUT", `/api/stickies/${s.id}/position`, { x: 600, y: 400 });
    expect(await res.json()).toMatchObject({ x: 600, y: 400, urgency: 4, importance: 4 });
    expect(activityTypes()).toEqual(["created"]);
  });

  it("moving across a boundary rescores and logs it", async () => {
    const s = await create("Cross");
    const res = await call("PUT", `/api/stickies/${s.id}/position`, {
      x: QUADRANT_WIDTH + 50,
      y: QUADRANT_HEIGHT + 50,
    });
    expect(await res.json()).toMatchObject({ urgency: 3, importance: 3 });
    expect(activityTypes()).toEqual(["created", "rescored"]);
    const logged = db.select().from(activity).all()[1]!;
    expect(logged.data).toMatchObject({ from: "do", to: "eliminate", via: "drag" });
  });

  it("refuses a move outside the board and keeps the old position", async () => {
    const s = await create("Stay");
    expect((await call("PUT", `/api/stickies/${s.id}/position`, { x: 99999, y: 0 })).status).toBe(422);
    const board = (await (await call("GET", "/api/board")).json()) as BoardDto;
    expect(board.stickies[0]).toMatchObject({ x: 100, y: 100 });
  });

  it("edits the summary and logs only real changes", async () => {
    const s = await create("Old");
    await call("PATCH", `/api/stickies/${s.id}`, { summary: "New" });
    await call("PATCH", `/api/stickies/${s.id}`, { summary: "New" });
    expect(activityTypes()).toEqual(["created", "edited"]);
  });

  it("deletes permanently and keeps the summary in the log", async () => {
    const s = await create("Delete me");
    expect((await call("DELETE", `/api/stickies/${s.id}`)).status).toBe(204);
    expect((await call("DELETE", `/api/stickies/${s.id}`)).status).toBe(404);
    const board = (await (await call("GET", "/api/board")).json()) as BoardDto;
    expect(board.stickies).toEqual([]);
    const deleted = db.select().from(activity).all().find((a) => a.type === "deleted");
    expect(deleted?.data).toEqual({ summary: "Delete me" });
  });

  it("returns 404 for unknown stickies and 400 for bad ids", async () => {
    expect((await call("PUT", "/api/stickies/999/position", { x: 1, y: 1 })).status).toBe(404);
    expect((await call("DELETE", "/api/stickies/abc")).status).toBe(400);
  });
});

describe("create with details", () => {
  it("stores details given at creation", async () => {
    const res = await call("POST", "/api/stickies", { summary: "Short", details: "The whole long text", x: 100, y: 100 });
    expect(res.status).toBe(201);
    expect(((await res.json()) as StickyDto).details).toBe("The whole long text");
  });
});
