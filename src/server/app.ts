import { Hono, type Context } from "hono";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { DEFAULT_USER_ID } from "../db/client.js";
import { settings, stickies } from "../db/schema.js";
import {
  DomainError,
  createSticky,
  deleteSticky,
  getBoard,
  moveSticky,
  updateSticky,
} from "../domain/stickies.js";
import { createStickyInput, moveStickyInput, updateStickyInput } from "../shared/api.js";

/** The single seam where real authentication will plug in (roadmap Phase 8). */
export function currentUserId(): number {
  return DEFAULT_USER_ID;
}

class BadRequest extends Error {}

async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const body: unknown = await c.req.json().catch(() => {
    throw new BadRequest("Body must be JSON");
  });
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequest(z.prettifyError(result.error));
  return result.data;
}

function parseId(c: Context): number {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) throw new BadRequest("Invalid id");
  return id;
}

export function createApp(db: Db) {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof BadRequest) return c.json({ error: err.message, code: "invalid_input" }, 400);
    if (err instanceof DomainError) {
      const status = err.code === "not_found" ? 404 : 422;
      return c.json({ error: err.message, code: err.code }, status);
    }
    console.error(err);
    return c.json({ error: "Internal error", code: "internal" }, 500);
  });

  app.get("/api/health", (c) => {
    try {
      const userId = currentUserId();
      const installed = db
        .select({ value: settings.value })
        .from(settings)
        .where(and(eq(settings.userId, userId), eq(settings.key, "installed_at")))
        .get();
      const open = db
        .select({ n: count() })
        .from(stickies)
        .where(and(eq(stickies.userId, userId), eq(stickies.status, "open")))
        .get();

      return c.json({
        status: "ok",
        db: "ok",
        installedAt: installed?.value ?? null,
        openStickies: open?.n ?? 0,
      });
    } catch (err) {
      return c.json({ status: "error", db: "error", error: String(err) }, 500);
    }
  });

  app.get("/api/board", (c) => c.json(getBoard(db, currentUserId())));

  app.post("/api/stickies", async (c) => {
    const input = await parseBody(c, createStickyInput);
    return c.json(createSticky(db, currentUserId(), input), 201);
  });

  app.patch("/api/stickies/:id", async (c) => {
    const input = await parseBody(c, updateStickyInput);
    return c.json(updateSticky(db, currentUserId(), parseId(c), input));
  });

  app.put("/api/stickies/:id/position", async (c) => {
    const input = await parseBody(c, moveStickyInput);
    return c.json(moveSticky(db, currentUserId(), parseId(c), input));
  });

  app.delete("/api/stickies/:id", (c) => {
    deleteSticky(db, currentUserId(), parseId(c));
    return c.body(null, 204);
  });

  return app;
}
