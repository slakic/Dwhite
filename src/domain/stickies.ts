import { and, asc, eq } from "drizzle-orm";
import type { Db, Queryable } from "../db/client.js";
import { activity, settings, stickies } from "../db/schema.js";
import {
  DEFAULT_THRESHOLD,
  clampIntoQuadrant,
  defaultScoresFor,
  quadrantAtSticky,
  quadrantOf,
  rescoreForQuadrant,
} from "../shared/board.js";
import type {
  BoardDto,
  CreateStickyInput,
  MoveStickyInput,
  StickyDto,
  UpdateStickyInput,
} from "../shared/api.js";

export class DomainError extends Error {
  constructor(
    public readonly code: "not_found" | "outside_board",
    message: string,
  ) {
    super(message);
  }
}

type StickyRow = typeof stickies.$inferSelect;

function toDto(row: StickyRow): StickyDto {
  return {
    id: row.id,
    summary: row.summary,
    details: row.details,
    urgency: row.urgency,
    importance: row.importance,
    x: row.x,
    y: row.y,
    project: row.project,
    deadline: row.deadline,
    status: row.status,
    focusDate: row.focusDate,
    updatedAt: row.updatedAt,
  };
}

export function getThreshold(db: Queryable, userId: number): number {
  const row = db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.userId, userId), eq(settings.key, "quadrant_threshold")))
    .get();
  const n = Number(row?.value);
  return Number.isInteger(n) && n >= 2 && n <= 5 ? n : DEFAULT_THRESHOLD;
}

export function getBoard(db: Db, userId: number): BoardDto {
  const rows = db
    .select()
    .from(stickies)
    .where(and(eq(stickies.userId, userId), eq(stickies.status, "open")))
    .orderBy(asc(stickies.id))
    .all();
  return { threshold: getThreshold(db, userId), stickies: rows.map(toDto) };
}

function findOpen(db: Queryable, userId: number, id: number): StickyRow {
  const row = db
    .select()
    .from(stickies)
    .where(and(eq(stickies.id, id), eq(stickies.userId, userId), eq(stickies.status, "open")))
    .get();
  if (!row) throw new DomainError("not_found", `Sticky ${id} not found`);
  return row;
}

function logActivity(
  db: Queryable,
  userId: number,
  stickyId: number,
  type: string,
  data: Record<string, unknown>,
): void {
  db.insert(activity).values({ userId, stickyId, type, data, origin: "manual" }).run();
}

export function createSticky(db: Db, userId: number, input: CreateStickyInput): StickyDto {
  const quadrant = quadrantAtSticky(input.x, input.y);
  if (!quadrant) throw new DomainError("outside_board", "Stickies must be placed inside a quadrant");
  const scores = defaultScoresFor(quadrant, getThreshold(db, userId));

  return db.transaction((tx) => {
    const row = tx
      .insert(stickies)
      .values({ userId, summary: input.summary, ...clampIntoQuadrant(input.x, input.y, quadrant), ...scores })
      .returning()
      .get();
    logActivity(tx, userId, row.id, "created", { quadrant, ...scores });
    return toDto(row);
  });
}

/**
 * Saves a new position. Within a quadrant this is cosmetic and not logged.
 * Crossing into another quadrant rescores the crossing axis and logs "rescored".
 */
export function moveSticky(db: Db, userId: number, id: number, input: MoveStickyInput): StickyDto {
  const target = quadrantAtSticky(input.x, input.y);
  if (!target) throw new DomainError("outside_board", "Stickies must stay inside a quadrant");

  return db.transaction((tx) => {
    const current = findOpen(tx, userId, id);
    const threshold = getThreshold(tx, userId);
    const from = quadrantOf(current.urgency, current.importance, threshold);
    const scores =
      from === target
        ? { urgency: current.urgency, importance: current.importance }
        : rescoreForQuadrant(current.urgency, current.importance, target, threshold);
    const now = new Date().toISOString();

    const row = tx
      .update(stickies)
      .set({ ...clampIntoQuadrant(input.x, input.y, target), ...scores, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .returning()
      .get();

    if (from !== target) {
      logActivity(tx, userId, id, "rescored", {
        from,
        to: target,
        before: { urgency: current.urgency, importance: current.importance },
        after: scores,
        via: "drag",
      });
    }
    return toDto(row);
  });
}

export function updateSticky(db: Db, userId: number, id: number, input: UpdateStickyInput): StickyDto {
  return db.transaction((tx) => {
    const current = findOpen(tx, userId, id);
    if (current.summary === input.summary) return toDto(current);
    const now = new Date().toISOString();
    const row = tx
      .update(stickies)
      .set({ summary: input.summary, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .returning()
      .get();
    logActivity(tx, userId, id, "edited", {
      field: "summary",
      from: current.summary,
      to: input.summary,
    });
    return toDto(row);
  });
}

/** Permanent delete (for mistakes and noise). The activity log keeps the summary. */
export function deleteSticky(db: Db, userId: number, id: number): void {
  db.transaction((tx) => {
    const current = findOpen(tx, userId, id);
    tx.delete(stickies).where(eq(stickies.id, id)).run();
    logActivity(tx, userId, id, "deleted", { summary: current.summary });
  });
}
