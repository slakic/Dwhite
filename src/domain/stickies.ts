import { and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Queryable } from "../db/client.js";
import { activity, settings, sourceRefs, stickies, type SourceType } from "../db/schema.js";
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
import { defaultSourceTitle, detectSource, sourceKeyFor } from "./sources.js";

export { DomainError };

/** Who made a change: the user directly, or an accepted proposal. */
export interface ChangeMeta {
  origin: "manual" | "proposal";
  proposalId?: number;
}
const MANUAL: ChangeMeta = { origin: "manual" };

const sourceCount = sql<number>`(SELECT count(*) FROM source_refs r WHERE r.sticky_id = ${stickies.id})`.mapWith(
  Number,
);

export type StickyRow = typeof stickies.$inferSelect & { sourceCount: number };

export function toDto(row: StickyRow): StickyDto {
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

export function findSticky(
  db: Queryable,
  userId: number,
  id: number,
  statuses: Array<"open" | "done" | "merged">,
): StickyRow {
  const row = selectStickies(db)
    .where(and(eq(stickies.id, id), eq(stickies.userId, userId), inArray(stickies.status, statuses)))
    .get();
  if (!row) throw new DomainError("not_found", `Sticky ${id} not found`);
  return row;
}

/** The sticky in any status, or undefined. */
export function peekSticky(db: Queryable, userId: number, id: number): StickyRow | undefined {
  return selectStickies(db)
    .where(and(eq(stickies.id, id), eq(stickies.userId, userId)))
    .get();
}

export function reload(db: Queryable, userId: number, id: number): StickyDto {
  return toDto(findSticky(db, userId, id, ["open", "done", "merged"]));
}

export function logActivity(
  db: Queryable,
  userId: number,
  stickyId: number | null,
  type: string,
  data: Record<string, unknown>,
  meta: ChangeMeta = MANUAL,
): void {
  db.insert(activity).values({ userId, stickyId, type, data, origin: meta.origin, proposalId: meta.proposalId }).run();
}

/** Open stickies' positions, for finding a free slot. */
export function occupiedPositions(db: Queryable, userId: number, exceptId?: number) {
  const filters = [eq(stickies.userId, userId), eq(stickies.status, "open")];
  if (exceptId !== undefined) filters.push(ne(stickies.id, exceptId));
  return db.select({ x: stickies.x, y: stickies.y }).from(stickies).where(and(...filters)).all();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function listSources(db: Queryable, stickyId: number): SourceDto[] {
  return db
    .select({
      id: sourceRefs.id,
      source: sourceRefs.source,
      url: sourceRefs.url,
      title: sourceRefs.title,
      excerpt: sourceRefs.excerpt,
      createdAt: sourceRefs.createdAt,
    })
    .from(sourceRefs)
    .where(eq(sourceRefs.stickyId, stickyId))
    .orderBy(asc(sourceRefs.id))
    .all();
}

/** Merged stickies are only found with `includeMerged` (the timeline shows them; Claude's tools don't). */
export function getStickyDetail(db: Queryable, userId: number, id: number, opts: { includeMerged?: boolean } = {}): StickyDetailDto {
  const row = findSticky(db, userId, id, opts.includeMerged ? ["open", "done", "merged"] : ["open", "done"]);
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
    sources: listSources(db, id),
    activity: history.map((a) => ({ ...a, data: a.data ?? null })),
  };
}

export function createSticky(db: Queryable, userId: number, input: CreateStickyInput): StickyDto {
  const quadrant = quadrantAtSticky(input.x, input.y);
  if (!quadrant) throw new DomainError("outside_board", "Stickies must be placed inside a quadrant");
  const scores = defaultScoresFor(quadrant, getThreshold(db, userId));

  return db.transaction((tx) => {
    const { id } = tx
      .insert(stickies)
      .values({ userId, summary: input.summary, details: input.details ?? "", ...clampIntoQuadrant(input.x, input.y, quadrant), ...scores })
      .returning({ id: stickies.id })
      .get();
    logActivity(tx, userId, id, "created", { quadrant, ...scores });
    reindexSticky(tx, id);
    return reload(tx, userId, id);
  });
}

/** Creates a sticky with given scores in the first free slot of its quadrant (used by proposals). */
export function createScoredSticky(
  db: Queryable,
  userId: number,
  input: {
    summary: string;
    details?: string;
    urgency: number;
    importance: number;
    deadline?: string | null;
    project?: string | null;
    aiRationale?: string | null;
  },
  meta: ChangeMeta,
): StickyDto {
  return db.transaction((tx) => {
    const threshold = getThreshold(tx, userId);
    const quadrant = quadrantOf(input.urgency, input.importance, threshold);
    const slot = findFreeSlot(quadrant, occupiedPositions(tx, userId));
    const { id } = tx
      .insert(stickies)
      .values({
        userId,
        summary: input.summary,
        details: input.details ?? "",
        urgency: input.urgency,
        importance: input.importance,
        deadline: input.deadline ?? null,
        project: input.project || null,
        aiRationale: input.aiRationale || null,
        ...slot,
      })
      .returning({ id: stickies.id })
      .get();
    logActivity(tx, userId, id, "created", { quadrant, urgency: input.urgency, importance: input.importance }, meta);
    reindexSticky(tx, id);
    return reload(tx, userId, id);
  });
}

/**
 * Saves a new position. Within a quadrant this is cosmetic and not logged.
 * Crossing into another quadrant rescores the crossing axis and logs "rescored".
 */
export function moveSticky(db: Queryable, userId: number, id: number, input: MoveStickyInput): StickyDto {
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
 * Edits fields (detail panel or accepted proposal). A score change that moves the sticky to another
 * quadrant also moves it to the first free slot there and logs "rescored".
 */
export function updateSticky(
  db: Queryable,
  userId: number,
  id: number,
  input: UpdateStickyInput & { aiRationale?: string },
  meta: ChangeMeta = MANUAL,
): StickyDto {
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
        field === "details"
          ? { from: `${current.details.length} chars`, to: `${String(next).length} chars` }
          : { from: current[field], to: next };
    }

    const urgency = input.urgency ?? current.urgency;
    const importance = input.importance ?? current.importance;
    if (urgency !== current.urgency || importance !== current.importance) {
      patch.urgency = urgency;
      patch.importance = importance;
      const from = quadrantOf(current.urgency, current.importance, threshold);
      const to = quadrantOf(urgency, importance, threshold);
      if (from !== to) Object.assign(patch, findFreeSlot(to, occupiedPositions(tx, userId, id)));
      logActivity(
        tx,
        userId,
        id,
        "rescored",
        {
          from,
          to,
          before: { urgency: current.urgency, importance: current.importance },
          after: { urgency, importance },
          via: meta.origin === "proposal" ? "proposal" : "panel",
        },
        meta,
      );
    }
    if (input.aiRationale !== undefined && input.aiRationale !== current.aiRationale) patch.aiRationale = input.aiRationale;

    if (Object.keys(patch).length === 0) return toDto(current);
    tx.update(stickies)
      .set({ ...patch, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .run();
    if (Object.keys(changes).length > 0) logActivity(tx, userId, id, "edited", { changes }, meta);
    reindexSticky(tx, id);
    return reload(tx, userId, id);
  });
}

/** Closing needs a comment; it is kept in the history with the "completed" entry. */
export function completeSticky(db: Queryable, userId: number, id: number, comment: string, meta: ChangeMeta = MANUAL): StickyDto {
  const text = comment.trim();
  if (!text) throw new DomainError("invalid_state", "A closing comment is required");
  return db.transaction((tx) => {
    findSticky(tx, userId, id, ["open"]);
    const now = nowIso();
    tx.update(stickies)
      .set({ status: "done", completedAt: now, updatedAt: now, lastTouchedAt: now })
      .where(eq(stickies.id, id))
      .run();
    logActivity(tx, userId, id, "completed", { comment: text }, meta);
    return reload(tx, userId, id);
  });
}

/** Back on the board at its last position, with its last scores. */
export function reopenSticky(db: Queryable, userId: number, id: number): StickyDto {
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
export function deleteSticky(db: Queryable, userId: number, id: number): void {
  db.transaction((tx) => {
    const current = findSticky(tx, userId, id, ["open", "done"]);
    tx.delete(stickies).where(eq(stickies.id, id)).run();
    removeFromIndex(tx, id);
    logActivity(tx, userId, id, "deleted", { summary: current.summary });
  });
}

/** Which sticky (if any) already owns a source key. */
export function findSourceOwner(db: Queryable, userId: number, sourceKey: string) {
  return db
    .select({ stickyId: sourceRefs.stickyId, summary: stickies.summary, status: stickies.status })
    .from(sourceRefs)
    .innerJoin(stickies, eq(stickies.id, sourceRefs.stickyId))
    .where(and(eq(sourceRefs.userId, userId), eq(sourceRefs.sourceKey, sourceKey)))
    .get();
}

export interface NewSourceRef {
  source: SourceType;
  sourceKey: string;
  url: string | null;
  title: string;
  excerpt?: string | null;
}

/** Inserts a source link (caller has checked ownership), logs it and refreshes the search index. */
export function attachSource(
  db: Queryable,
  userId: number,
  stickyId: number,
  ref: NewSourceRef,
  meta: ChangeMeta = MANUAL,
): SourceDto {
  const row = db
    .insert(sourceRefs)
    .values({
      userId,
      stickyId,
      source: ref.source,
      sourceKey: ref.sourceKey,
      url: ref.url,
      title: ref.title,
      excerpt: ref.excerpt ?? null,
    })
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
  db.update(stickies).set({ updatedAt: now, lastTouchedAt: now }).where(eq(stickies.id, stickyId)).run();
  logActivity(db, userId, stickyId, "source_added", { title: ref.title, url: ref.url }, meta);
  reindexSticky(db, stickyId);
  return row;
}

export function addSource(db: Queryable, userId: number, stickyId: number, input: AddSourceInput): SourceDto {
  return db.transaction((tx) => {
    findSticky(tx, userId, stickyId, ["open", "done"]);
    const source = detectSource(input.url);
    const sourceKey = sourceKeyFor({ source, url: input.url });
    const existing = findSourceOwner(tx, userId, sourceKey);
    if (existing) {
      throw new DomainError(
        "conflict",
        existing.stickyId === stickyId
          ? "This link is already on this sticky"
          : `This link is already on sticky #${existing.stickyId} ("${existing.summary}")`,
      );
    }
    const title = input.title || defaultSourceTitle(input.url);
    return attachSource(tx, userId, stickyId, { source, sourceKey, url: input.url, title });
  });
}

export function removeSource(db: Queryable, userId: number, stickyId: number, sourceId: number): void {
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
