import { Hono, type Context } from "hono";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/client.js";
import { DEFAULT_USER_ID } from "../db/client.js";
import { settings, stickies } from "../db/schema.js";
import {
  DomainError,
  addSource,
  completeSticky,
  createSticky,
  deleteSticky,
  getBoard,
  getStickyDetail,
  listProjects,
  moveSticky,
  removeSource,
  reopenSticky,
  searchArchive,
  updateSticky,
} from "../domain/stickies.js";
import {
  addSourceInput,
  archiveQuery,
  completeStickyInput,
  createStickyInput,
  moveStickyInput,
  updateProfileInput,
  resetInput,
  setupInput,
  timelineQuery,
  type ResetResultDto,
  scanPromptQuery,
  setFocusInput,
  updateStickyInput,
} from "../shared/api.js";
import { getProfile, updateProfile } from "../domain/profile.js";
import { acceptProposal, listProposals, pendingCount, rejectProposal } from "../domain/proposals.js";
import { acceptInput, rejectInput } from "../shared/proposals.js";
import { buildEndOfDayPrompt, buildReviewTodayPrompt, buildScanPrompt } from "../domain/prompts.js";
import { getToday, listDailyReviews, setFocus } from "../domain/today.js";
import { getTimeline } from "../domain/timeline.js";
import { getChangeVersion } from "../domain/changes.js";
import { completeSetup, normalizeResetParts, resetInstance } from "../domain/instance.js";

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

function parseId(c: Context, name = "id"): number {
  const id = Number(c.req.param(name));
  if (!Number.isInteger(id) || id <= 0) throw new BadRequest(`Invalid ${name}`);
  return id;
}

function parseQuery<T extends z.ZodType>(c: Context, schema: T): z.infer<T> {
  const raw = Object.fromEntries(Object.entries(c.req.query()).filter(([, v]) => v !== ""));
  const result = schema.safeParse(raw);
  if (!result.success) throw new BadRequest(z.prettifyError(result.error));
  return result.data;
}

const STATUS_BY_CODE = { not_found: 404, outside_board: 422, conflict: 409, invalid_state: 409 } as const;

export interface AppOptions {
  /** Entry script of the web app this server serves; open tabs compare it with their own. */
  appVersion?: string | null;
  /** Folder for backups; "Start fresh" saves a copy here first (or empties it when asked). */
  backupDir?: string;
}

export function createApp(db: Db, options: AppOptions = {}) {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof BadRequest) return c.json({ error: err.message, code: "invalid_input" }, 400);
    if (err instanceof DomainError) {
      return c.json({ error: err.message, code: err.code }, STATUS_BY_CODE[err.code]);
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

  app.get("/api/profile", (c) => c.json(getProfile(db, currentUserId())));

  app.put("/api/profile", async (c) => {
    const input = await parseBody(c, updateProfileInput);
    return c.json(updateProfile(db, currentUserId(), input));
  });

  app.post("/api/setup", async (c) => {
    const input = await parseBody(c, setupInput);
    return c.json(completeSetup(db, currentUserId(), input));
  });

  app.post("/api/reset", async (c) => {
    const { parts: requested } = await parseBody(c, resetInput);
    const parts = normalizeResetParts(requested);
    const dir = options.backupDir;
    let backupFile: string | null = null;
    let backupsDeleted = 0;
    // A copy first, unless the point is to leave nothing behind.
    if (dir && !parts.includes("backups")) {
      mkdirSync(dir, { recursive: true });
      backupFile = `pre-reset-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
      await db.$client.backup(join(dir, backupFile));
    }
    resetInstance(db, currentUserId(), parts);
    if (dir && parts.includes("backups")) {
      for (const f of readdirSync(dir, { withFileTypes: true })) {
        if (f.isFile() && /.db(-wal|-shm|-journal)?$/.test(f.name)) {
          rmSync(join(dir, f.name), { force: true });
          if (f.name.endsWith(".db")) backupsDeleted++;
        }
      }
    }
    const result: ResetResultDto = { parts, backupFile, backupsDeleted };
    return c.json(result);
  });

  app.get("/api/proposals", (c) => {
    const all = c.req.query("status") === "all";
    return c.json(
      listProposals(db, currentUserId(), all ? { statuses: ["pending", "stale", "accepted", "rejected", "superseded"] } : {}),
    );
  });

  app.get("/api/prompts/scan", (c) => {
    const q = parseQuery(c, scanPromptQuery);
    return c.json({ text: buildScanPrompt(db, currentUserId(), q) });
  });

  app.get("/api/prompts/review-today", (c) => c.json({ text: buildReviewTodayPrompt() }));

  app.get("/api/prompts/end-of-day", (c) => {
    const q = parseQuery(c, scanPromptQuery);
    return c.json({ text: buildEndOfDayPrompt({ sources: q.sources }) });
  });

  app.get("/api/changes", (c) =>
    c.json({ ...getChangeVersion(db, currentUserId()), appVersion: options.appVersion ?? null }),
  );

  app.get("/api/today", (c) => c.json(getToday(db, currentUserId())));

  app.get("/api/reviews", (c) => c.json(listDailyReviews(db, currentUserId())));

  app.put("/api/stickies/:id/focus", async (c) => {
    const input = await parseBody(c, setFocusInput);
    return c.json(setFocus(db, currentUserId(), parseId(c), input.date));
  });

  app.get("/api/proposals/count", (c) => c.json({ pending: pendingCount(db, currentUserId()) }));

  app.post("/api/proposals/:id/accept", async (c) => {
    const input = await parseBody(c, acceptInput);
    return c.json(acceptProposal(db, currentUserId(), parseId(c), { ...input, via: "app" }));
  });

  app.post("/api/proposals/:id/reject", async (c) => {
    const input = await parseBody(c, rejectInput);
    return c.json(rejectProposal(db, currentUserId(), parseId(c), { ...input, via: "app" }));
  });

  app.get("/api/projects", (c) => c.json(listProjects(db, currentUserId())));

  app.get("/api/archive", (c) => c.json(searchArchive(db, currentUserId(), parseQuery(c, archiveQuery))));

  app.get("/api/timeline", (c) => c.json(getTimeline(db, currentUserId(), parseQuery(c, timelineQuery).from)));

  app.get("/api/stickies/:id", (c) => c.json(getStickyDetail(db, currentUserId(), parseId(c), { includeMerged: true })));

  app.post("/api/stickies/:id/complete", async (c) => {
    const { comment } = await parseBody(c, completeStickyInput);
    return c.json(completeSticky(db, currentUserId(), parseId(c), comment));
  });

  app.post("/api/stickies/:id/reopen", (c) => c.json(reopenSticky(db, currentUserId(), parseId(c))));

  app.post("/api/stickies/:id/sources", async (c) => {
    const input = await parseBody(c, addSourceInput);
    return c.json(addSource(db, currentUserId(), parseId(c), input), 201);
  });

  app.delete("/api/stickies/:id/sources/:sourceId", (c) => {
    removeSource(db, currentUserId(), parseId(c), parseId(c, "sourceId"));
    return c.body(null, 204);
  });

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
