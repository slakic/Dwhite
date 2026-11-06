import { Hono } from "hono";
import { and, count, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { DEFAULT_USER_ID } from "../db/client.js";
import { settings, stickies } from "../db/schema.js";

/** The single seam where real authentication will plug in (roadmap Phase 8). */
export function currentUserId(): number {
  return DEFAULT_USER_ID;
}

export function createApp(db: Db) {
  const app = new Hono();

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

  return app;
}
