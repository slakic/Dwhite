import { and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Db, Queryable } from "../db/client.js";
import { activity, settings, sourceRefs, stickies } from "../db/schema.js";
import {
  DEFAULT_THRESHOLD,
  clampIntoQuadrant,
  defaultScoresFor,
  findFreeSlot,
  quadrantAtSticky,
  quadrantOf,
  rescoreForQuadrant,
  type Quadrant,
} from "../shared/board.js";
import type {
  AddSourceInput,
  ArchiveItemDto,
  ArchiveQuery,
  BoardDto,
  CreateStickyInput,
  MoveStickyInput,
  SourceDto,
  StickyDetailDto,
  StickyDto,
  UpdateStickyInput,
} from "../shared/api.js";
import { reindexSticky, removeFromIndex, toMatchQuery } from "./search.js";
import { DomainError } from "./errors.js";
import { defaultSourceTitle, detectSource, urlSourceKey } from "./sources.js";

export { DomainError };

const sourceCount = sql<number>`(SELECT count(*) FROM source_refs r WHERE r.sticky_id = ${stickies.id})`.mapWith(
  Number,
);

type StickyRow = typeof stickies.$inferSelect & { sourceCount: number };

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
    completedAt: row.completedAt,
    sourceCount: row.sourceCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastTouchedAt: row.lastTouchedAt,
  };
}

function selectStickies(db: Queryable) {
  return db.select({ ...getTableColumns(stickies), sourceCount }).from(stickies);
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

export function getBoard(db: Queryable, userId: number): BoardDto {
  const rows = selectStickies(db)
    .where(and(eq(stickies.userId, userId), eq(stickies.status, "open")))
    .orderBy(asc(stickies.id))
    .all();
  return { threshold: getThreshold(db, userId), stickies: rows.map(toDto) };
}

function findSticky(db: Queryable, userId: number, id: number, statuses: Array<"open" | "done">): StickyRow {
  const row = selectStickies(db)
    .where(and(eq(stickies.id, id), eq(stickies.userId, userId), inArray(stickies.status, statuses)))
    .get();
  if (!row) throw new DomainError("not_found", `Sticky ${id} not found`);
  return row;
}

function reload(db: Queryable, userId: number, id: number): StickyDto {
  return toDto(findSticky(db, userId, id, ["open", "done"]));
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

function nowIso(): string {
  return new Date().toISOString();
}

export function getStickyDetail(db: Queryable, userId: number, id: number): StickyDetailDto {
  const row = findSticky(db, userId, id, ["open", "done"]);
  const sources: SourceDto[] = db
    .select({
      id: sourceRefs.id,
      source: sourceRefs.source,
      url: sourceRefs.url,
      title: sourceRefs.title,
      excerpt: sourceRefs.excerpt,
      createdAt: sourceRefs.createdAt,
    })
    .from(sourceRefs)
    .where(eq(sourceRefs.stickyId, id))
    .orderBy(asc(sourceRefs.id))
    .all();
  const history = db
    .select({ id: activity.id, type: activity.type, data: activity.data, origin: activity.origin, at: activity.at })
    .from(activity)
    .where(and(eq(activity.userId, userId), eq(activity.stickyId, id)))
    .orderBy(desc(activity.id))
    .limit(50)
    .all();
  return {
    sticky: toDto(row),
    aiRationale: row.aiRationale,
    sources,
    activity: history.map((a) => ({ ...a, data: a.data ?? null })),
  };
}

export function createSticky(db: Db, userId: number, input: CreateStickyInput): StickyDto {
  const quadrant = quadrantAtSticky(input.x, input.y);
  if (!quadrant) throw new DomainError("outside_board", "Stickies must be placed inside a quadrant");
  const scores = defaultScoresFor(quadrant, getThreshold(db, userId));

  return db.transaction((tx) => {
    const { id } = tx
      .insert(stickies)
      .values({ userId, summary: input.summary, ...clampIntoQuadrant(input.x, input.y, quadrant), ...scores })
      .returning({ id: stickies.id })
      .get();
    logActivity(tx, userId, id, "created", { quadrant, ...scores });
    reindexSticky(tx, id);
    return reload(tx, userId, id);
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
    const current = findSticky(tx, userId, id, ["open"]);
    const threshold = getThreshold(tx, userId);
    const from = quadrantOf(current.urgency, current.importance, threshold);
    const scores =
      from === target
        ? { urgency: current.urgency, importance: current.importance }
        : rescoreForQuadrant(current.urgency, current.importance, target, threshold);
    const now = nowIso();

    tx.update(stickies)
      .set({ ...clampIntoQuadrant(input.x, input.y, target), ...scores, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .run();

    if (from !== target) {
      logActivity(tx, userId, id, "rescored", {
        from,
        to: target,
        before: { urgency: current.urgency, importance: current.importance },
        after: scores,
        via: "drag",
      });
    }
    return reload(tx, userId, id);
  });
}

const EDITABLE_FIELDS = ["summary", "details", "deadline", "project"] as const;

/**
 * Edits fields from the detail panel. A score change that moves the sticky to another
 * quadrant also moves it to the first free slot there and logs "rescored".
 */
export function updateSticky(db: Db, userId: number, id: number, input: UpdateStickyInput): StickyDto {
  return db.transaction((tx) => {
    const current = findSticky(tx, userId, id, ["open"]);
    const threshold = getThreshold(tx, userId);
    const now = nowIso();
    const patch: Partial<typeof stickies.$inferInsert> = {};

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const field of EDITABLE_FIELDS) {
      const next = input[field];
      if (next === undefined || next === current[field]) continue;
      patch[field] = next as never;
      // Details can be long: log that they changed, not their content.
      changes[field] =
        field === "details" ? { from: `${current.details.length} chars`, to: `${String(next).length} chars` } : { from: current[field], to: next };
    }

    const urgency = input.urgency ?? current.urgency;
    const importance = input.importance ?? current.importance;
    const scoresChanged = urgency !== current.urgency || importance !== current.importance;
    if (scoresChanged) {
      patch.urgency = urgency;
      patch.importance = importance;
      const from = quadrantOf(current.urgency, current.importance, threshold);
      const to = quadrantOf(urgency, importance, threshold);
      if (from !== to) {
        const others = tx
          .select({ x: stickies.x, y: stickies.y })
          .from(stickies)
          .where(and(eq(stickies.userId, userId), eq(stickies.status, "open"), ne(stickies.id, id)))
          .all();
        Object.assign(patch, findFreeSlot(to, others));
      }
      logActivity(tx, userId, id, "rescored", {
        from,
        to,
        before: { urgency: current.urgency, importance: current.importance },
        after: { urgency, importance },
        via: "panel",
      });
    }

    if (Object.keys(patch).length === 0) return toDto(current);
    tx.update(stickies)
      .set({ ...patch, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .run();
    if (Object.keys(changes).length > 0) logActivity(tx, userId, id, "edited", { changes });
    reindexSticky(tx, id);
    return reload(tx, userId, id);
  });
}

export function completeSticky(db: Db, userId: number, id: number): StickyDto {
  return db.transaction((tx) => {
    findSticky(tx, userId, id, ["open"]);
    const now = nowIso();
    tx.update(stickies)
      .set({ status: "done", completedAt: now, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .run();
    logActivity(tx, userId, id, "completed", {});
    return reload(tx, userId, id);
  });
}

/** Back on the board at its last position, with its last scores. */
export function reopenSticky(db: Db, userId: number, id: number): StickyDto {
  return db.transaction((tx) => {
    findSticky(tx, userId, id, ["done"]);
    const now = nowIso();
    tx.update(stickies)
      .set({ status: "open", completedAt: null, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .run();
    logActivity(tx, userId, id, "reopened", {});
    return reload(tx, userId, id);
  });
}

/** Permanent delete (for mistakes and noise). The activity log keeps the summary. */
export function deleteSticky(db: Db, userId: number, id: number): void {
  db.transaction((tx) => {
    const current = findSticky(tx, userId, id, ["open", "done"]);
    tx.delete(stickies).where(eq(stickies.id, id)).run();
    removeFromIndex(tx, id);
    logActivity(tx, userId, id, "deleted", { summary: current.summary });
  });
}

export function addSource(db: Db, userId: number, stickyId: number, input: AddSourceInput): SourceDto {
  return db.transaction((tx) => {
    findSticky(tx, userId, stickyId, ["open", "done"]);
    const sourceKey = urlSourceKey(input.url);
    const existing = tx
      .select({ stickyId: sourceRefs.stickyId, summary: stickies.summary })
      .from(sourceRefs)
      .innerJoin(stickies, eq(stickies.id, sourceRefs.stickyId))
      .where(and(eq(sourceRefs.userId, userId), eq(sourceRefs.sourceKey, sourceKey)))
      .get();
    if (existing) {
      throw new DomainError(
        "conflict",
        existing.stickyId === stickyId
          ? "This link is already on this sticky"
          : `This link is already on sticky #${existing.stickyId} ("${existing.summary}")`,
      );
    }
    const title = input.title || defaultSourceTitle(input.url);
    const row = tx
      .insert(sourceRefs)
      .values({ userId, stickyId, source: detectSource(input.url), sourceKey, url: input.url, title })
      .returning({
        id: sourceRefs.id,
        source: sourceRefs.source,
        url: sourceRefs.url,
        title: sourceRefs.title,
        excerpt: sourceRefs.excerpt,
        createdAt: sourceRefs.createdAt,
      })
      .get();
    const now = nowIso();
    tx.update(stickies).set({ updatedAt: now, lastTouchedAt: now }).where(eq(stickies.id, stickyId)).run();
    logActivity(tx, userId, stickyId, "source_added", { title, url: input.url });
    reindexSticky(tx, stickyId);
    return row;
  });
}

export function removeSource(db: Db, userId: number, stickyId: number, sourceId: number): void {
  db.transaction((tx) => {
    findSticky(tx, userId, stickyId, ["open", "done"]);
    const row = tx
      .select()
      .from(sourceRefs)
      .where(and(eq(sourceRefs.id, sourceId), eq(sourceRefs.stickyId, stickyId)))
      .get();
    if (!row) throw new DomainError("not_found", `Source ${sourceId} not found`);
    tx.delete(sourceRefs).where(eq(sourceRefs.id, sourceId)).run();
    logActivity(tx, userId, stickyId, "source_removed", { title: row.title, url: row.url });
    reindexSticky(tx, stickyId);
  });
}

interface SearchFilters {
  status: "open" | "done" | "all";
  project?: string;
  completedFrom?: string;
  completedTo?: string;
  limit: number;
}

function searchInternal(db: Queryable, userId: number, q: string | undefined, f: SearchFilters): ArchiveItemDto[] {
  const filters = [eq(stickies.userId, userId)];
  filters.push(f.status === "all" ? inArray(stickies.status, ["open", "done"]) : eq(stickies.status, f.status));
  if (f.project) filters.push(eq(stickies.project, f.project));
  if (f.completedFrom) filters.push(gte(stickies.completedAt, f.completedFrom));
  if (f.completedTo) filters.push(lt(stickies.completedAt, f.completedTo));

  const match = q ? toMatchQuery(q) : null;
  if (!match) {
    return selectStickies(db)
      .where(and(...filters))
      .orderBy(desc(sql`coalesce(${stickies.completedAt}, ${stickies.updatedAt})`))
      .limit(f.limit)
      .all()
      .map((row) => ({ sticky: toDto(row), snippet: null }));
  }

  // snippet column -1 = best-matching column; matches wrapped in [[ ]] for the UI to highlight.
  const rows = db
    .select({
      ...getTableColumns(stickies),
      sourceCount,
      snippet: sql<string>`snippet(sticky_search, -1, '[[', ']]', '…', 12)`,
    })
    .from(stickies)
    .innerJoin(sql`sticky_search`, sql`sticky_search.rowid = ${stickies.id}`)
    .where(and(...filters, sql`sticky_search MATCH ${match}`))
    .orderBy(sql`bm25(sticky_search)`, desc(stickies.updatedAt))
    .limit(f.limit)
    .all();
  return rows.map(({ snippet, ...row }) => ({ sticky: toDto(row), snippet }));
}

/** Done stickies, newest first; with a query, best matches first and a highlighted snippet. */
export function searchArchive(db: Queryable, userId: number, query: ArchiveQuery): ArchiveItemDto[] {
  return searchInternal(db, userId, query.q, {
    status: "done",
    project: query.project,
    completedFrom: query.from,
    completedTo: query.to,
    limit: 200,
  });
}

/** Full-text search over open and/or done stickies (used by Claude to find duplicates). */
export function searchStickies(
  db: Queryable,
  userId: number,
  q: string,
  status: "open" | "done" | "all" = "all",
  limit = 10,
): ArchiveItemDto[] {
  if (!toMatchQuery(q)) return [];
  return searchInternal(db, userId, q, { status, limit });
}

export interface ListFilters {
  status?: "open" | "done";
  quadrant?: Quadrant;
  project?: string;
  focusDate?: string;
  /** Deadline on or before this YYYY-MM-DD. */
  deadlineBefore?: string;
  /** Not touched since this ISO instant. */
  untouchedSince?: string;
  limit?: number;
}

export function listStickies(db: Queryable, userId: number, f: ListFilters): StickyDto[] {
  const filters = [eq(stickies.userId, userId), eq(stickies.status, f.status ?? "open")];
  if (f.project) filters.push(eq(stickies.project, f.project));
  if (f.focusDate) filters.push(eq(stickies.focusDate, f.focusDate));
  if (f.deadlineBefore) filters.push(isNotNull(stickies.deadline), lte(stickies.deadline, f.deadlineBefore));
  if (f.untouchedSince) filters.push(lt(stickies.lastTouchedAt, f.untouchedSince));
  const threshold = getThreshold(db, userId);
  return selectStickies(db)
    .where(and(...filters))
    .orderBy(desc(stickies.importance), desc(stickies.urgency), asc(stickies.deadline), asc(stickies.id))
    .all()
    .map(toDto)
    .filter((s) => !f.quadrant || quadrantOf(s.urgency, s.importance, threshold) === f.quadrant)
    .slice(0, f.limit ?? 200);
}

export function listProjects(db: Queryable, userId: number): string[] {
  return db
    .selectDistinct({ project: stickies.project })
    .from(stickies)
    .where(and(eq(stickies.userId, userId), isNotNull(stickies.project), ne(stickies.status, "merged")))
    .orderBy(asc(stickies.project))
    .all()
    .map((r) => r.project!)
    .filter(Boolean);
}
