import { and, desc, eq, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";
import type { Queryable } from "../db/client.js";
import { proposalBatches, proposals, scanState, sourceRefs, stickies, type SourceType } from "../db/schema.js";
import {
  PROPOSAL_SCHEMAS,
  type ApplyResult,
  type BatchDto,
  type BatchInput,
  type ProposalDto,
  type ProposalEdits,
  type ProposalInput,
  type ProposalWarning,
  type SourceRefInput,
} from "../shared/proposals.js";
import { DomainError } from "./errors.js";
import { getProfile } from "./profile.js";
import { reindexSticky, removeFromIndex } from "./search.js";
import { sourceKeyFor } from "./sources.js";
import {
  attachSource,
  completeSticky,
  createScoredSticky,
  findSourceOwner,
  findSticky,
  logActivity,
  nowIso,
  peekSticky,
  updateSticky,
  type ChangeMeta,
} from "./stickies.js";

type ProposalRow = typeof proposals.$inferSelect;
type Via = "app" | "chat";

const TARGETED_KINDS = new Set(["update", "move", "merge", "complete"]);

/** Fields of a submitted proposal that are stored in `payload` (the rest have their own columns). */
function payloadOf(p: ProposalInput): Record<string, unknown> {
  const { kind: _k, rationale: _r, ...rest } = p as ProposalInput & { rationale?: string };
  const copy: Record<string, unknown> = { ...rest };
  delete copy.sources;
  if (TARGETED_KINDS.has(p.kind)) delete copy.stickyId;
  return copy;
}

/** Rebuilds the full proposal input from a stored row (plus optional edits), validated for its kind. */
function inputOf(row: ProposalRow, edits: ProposalEdits = {}): ProposalInput {
  const schema = PROPOSAL_SCHEMAS[row.kind];
  const allowed = EDITABLE[row.kind];
  const relevantEdits = Object.fromEntries(Object.entries(edits).filter(([k]) => allowed.includes(k)));
  const candidate = {
    kind: row.kind,
    ...(TARGETED_KINDS.has(row.kind) ? { stickyId: row.targetStickyId } : {}),
    ...row.payload,
    rationale: row.rationale,
    sources: row.sourceRefs,
    ...relevantEdits,
  };
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) throw new DomainError("invalid_state", `Invalid edits: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  return parsed.data as ProposalInput;
}

/** Fields the user may change while accepting, per kind. A question's answer is handled separately. */
const EDITABLE: Record<ProposalRow["kind"], string[]> = {
  create: ["summary", "details", "urgency", "importance", "deadline", "project"],
  update: ["summary", "details", "appendDetails", "deadline", "project"],
  move: ["urgency", "importance"],
  merge: ["summary"],
  complete: ["comment"],
  set_focus: ["stickyIds"],
  question: [],
};

function keysOf(sources: SourceRefInput[] | undefined): string[] {
  return [...new Set((sources ?? []).map((s) => sourceKeyFor(s)))];
}

function targetIds(p: ProposalInput): number[] {
  switch (p.kind) {
    case "update":
    case "move":
    case "complete":
      return [p.stickyId];
    case "merge":
      return [p.stickyId, p.mergeStickyId];
    case "set_focus":
      return p.stickyIds;
    case "question":
      return p.stickyId ? [p.stickyId] : [];
    default:
      return [];
  }
}

function warningsFor(db: Queryable, userId: number, p: ProposalInput, keys: string[]): ProposalWarning[] {
  const warnings: ProposalWarning[] = [];
  const own = "stickyId" in p && TARGETED_KINDS.has(p.kind) ? p.stickyId : undefined;
  for (const key of keys) {
    const owner = findSourceOwner(db, userId, key);
    if (owner && owner.stickyId !== own) {
      warnings.push({
        code: "source_already_linked",
        message: `Source already on sticky #${owner.stickyId} ("${owner.summary}", ${owner.status})`,
        stickyId: owner.stickyId,
      });
    }
  }
  if (p.kind === "set_focus") {
    const limit = getProfile(db, userId).focusLimit;
    if (p.stickyIds.length > limit) {
      warnings.push({ code: "focus_over_limit", message: `${p.stickyIds.length} stickies; your focus limit is ${limit}` });
    }
  }
  return warnings;
}

export interface SubmitResult {
  batchId: number;
  results: Array<{ index: number; id?: number; error?: string; warnings?: ProposalWarning[]; superseded?: number[] }>;
}

/**
 * Stores a batch of proposals. Each proposal is checked on its own: invalid ones are reported and skipped.
 * Older pending proposals citing the same source (or the same focus day) are superseded.
 * Sources scanned with status "ok" advance their scan state.
 */
export function submitProposals(db: Queryable, userId: number, batch: BatchInput, items: ProposalInput[]): SubmitResult {
  return db.transaction((tx) => {
    const sourcesScanned = batch.sourcesScanned ?? [];
    const { id: batchId } = tx
      .insert(proposalBatches)
      .values({ userId, origin: batch.origin ?? "chat", scopeNote: batch.scopeNote ?? null, sourcesScanned })
      .returning({ id: proposalBatches.id })
      .get();

    const results: SubmitResult["results"] = [];
    items.forEach((p, index) => {
      try {
        const ids = targetIds(p);
        const versions: Record<string, string> = {};
        for (const id of ids) {
          const s = peekSticky(tx, userId, id);
          if (!s) throw new Error(`Sticky ${id} not found`);
          if (p.kind !== "question" && s.status !== "open") throw new Error(`Sticky ${id} is ${s.status}, not open`);
          versions[id] = s.updatedAt;
        }
        const sources = "sources" in p ? (p.sources ?? []) : [];
        const keys = keysOf(sources);
        const warnings = warningsFor(tx, userId, p, keys);

        const superseded: number[] = [];
        for (const key of keys) {
          const older = tx
            .select({ id: proposals.id })
            .from(proposals)
            .where(and(eq(proposals.userId, userId), eq(proposals.status, "pending"), like(proposals.sourceKeys, `% ${key} %`)))
            .all();
          superseded.push(...older.map((o) => o.id));
        }
        if (p.kind === "set_focus") {
          const sameDay = tx
            .select({ id: proposals.id })
            .from(proposals)
            .where(
              and(
                eq(proposals.userId, userId),
                eq(proposals.status, "pending"),
                eq(proposals.kind, "set_focus"),
                sql`json_extract(${proposals.payload}, '$.date') = ${p.date}`,
              ),
            )
            .all();
          superseded.push(...sameDay.map((o) => o.id));
        }
        const uniqueSuperseded = [...new Set(superseded)];
        if (uniqueSuperseded.length) {
          tx.update(proposals)
            .set({ status: "superseded", decidedAt: nowIso() })
            .where(inArray(proposals.id, uniqueSuperseded))
            .run();
        }

        const { id } = tx
          .insert(proposals)
          .values({
            userId,
            batchId,
            kind: p.kind,
            targetStickyId: TARGETED_KINDS.has(p.kind) || p.kind === "question" ? (ids[0] ?? null) : null,
            targetVersions: Object.keys(versions).length ? versions : null,
            payload: payloadOf(p),
            rationale: p.rationale ?? "",
            sourceRefs: sources,
            sourceKeys: keys.length ? ` ${keys.join(" ")} ` : "",
            warnings,
          })
          .returning({ id: proposals.id })
          .get();
        results.push({
          index,
          id,
          ...(warnings.length ? { warnings } : {}),
          ...(uniqueSuperseded.length ? { superseded: uniqueSuperseded } : {}),
        });
      } catch (err) {
        results.push({ index, error: err instanceof Error ? err.message : String(err) });
      }
    });

    const now = nowIso();
    for (const s of sourcesScanned) {
      if (s.status !== "ok") continue;
      const to = s.to ?? now;
      tx.insert(scanState)
        .values({ userId, source: s.source, lastScannedTo: to, lastBatchId: batchId })
        .onConflictDoUpdate({
          target: [scanState.userId, scanState.source],
          set: {
            lastScannedTo: sql`max(${scanState.lastScannedTo}, excluded.last_scanned_to)`,
            lastBatchId: batchId,
          },
        })
        .run();
    }
    return { batchId, results };
  });
}

function toDto(db: Queryable, row: ProposalRow): ProposalDto {
  const target = row.targetStickyId ? peekSticky(db, row.userId, row.targetStickyId) : undefined;
  return {
    id: row.id,
    batchId: row.batchId,
    kind: row.kind,
    status: row.status,
    targetStickyId: row.targetStickyId,
    targetSummary: target?.summary ?? null,
    payload: row.payload,
    rationale: row.rationale,
    sources: row.sourceRefs as SourceRefInput[],
    warnings: row.warnings as ProposalWarning[],
    answer: row.answer,
    resultStickyId: row.resultStickyId,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    decidedVia: row.decidedVia,
  };
}

export function getProposal(db: Queryable, userId: number, id: number): ProposalDto {
  return toDto(db, loadRow(db, userId, id));
}

function loadRow(db: Queryable, userId: number, id: number): ProposalRow {
  const row = db
    .select()
    .from(proposals)
    .where(and(eq(proposals.id, id), eq(proposals.userId, userId)))
    .get();
  if (!row) throw new DomainError("not_found", `Proposal ${id} not found`);
  return row;
}

/** Proposals grouped by batch, newest batch first. Default: pending and stale ones. */
export function listProposals(
  db: Queryable,
  userId: number,
  opts: { statuses?: ProposalDto["status"][]; batchId?: number } = {},
): BatchDto[] {
  const statuses = opts.statuses ?? ["pending", "stale"];
  const filters = [eq(proposals.userId, userId), inArray(proposals.status, statuses)];
  if (opts.batchId) filters.push(eq(proposals.batchId, opts.batchId));
  const rows = db
    .select()
    .from(proposals)
    .where(and(...filters))
    .orderBy(desc(proposals.batchId), proposals.id)
    .all();
  if (rows.length === 0) return [];
  const batchRows = db
    .select()
    .from(proposalBatches)
    .where(inArray(proposalBatches.id, [...new Set(rows.map((r) => r.batchId))]))
    .orderBy(desc(proposalBatches.id))
    .all();
  return batchRows.map((b) => ({
    id: b.id,
    origin: b.origin,
    scopeNote: b.scopeNote,
    sourcesScanned: b.sourcesScanned as BatchDto["sourcesScanned"],
    createdAt: b.createdAt,
    proposals: rows.filter((r) => r.batchId === b.id).map((r) => toDto(db, r)),
  }));
}

export function pendingCount(db: Queryable, userId: number): number {
  return db
    .select({ n: sql<number>`count(*)` })
    .from(proposals)
    .where(and(eq(proposals.userId, userId), inArray(proposals.status, ["pending", "stale"])))
    .get()!.n;
}

class StaleError extends Error {}

/**
 * Applies one proposal. Idempotent: accepting an accepted proposal returns its result again.
 * A proposal whose target changed since it was made becomes "stale" and needs `force` to apply.
 */
export function acceptProposal(
  db: Queryable,
  userId: number,
  id: number,
  opts: { edits?: ProposalEdits; force?: boolean; via: Via },
): ApplyResult {
  const row = loadRow(db, userId, id);
  if (row.status === "accepted") return { id, ok: true, status: "accepted", stickyId: row.resultStickyId ?? undefined };
  if (row.status === "rejected" || row.status === "superseded") {
    return { id, ok: false, status: row.status, error: `Proposal ${id} is ${row.status}` };
  }
  if (row.kind === "question" && !opts.edits?.answer) {
    return { id, ok: false, status: row.status, error: "A question is accepted by answering it: give edits.answer" };
  }

  try {
    return db.transaction((tx) => {
      const input = inputOf(row, opts.edits);
      checkTargets(tx, userId, row, opts.force ?? false);
      const meta: ChangeMeta = { origin: "proposal", proposalId: id };
      const notes: string[] = [];
      const stickyId = applyInput(tx, userId, input, meta, opts.force ?? false, notes);
      tx.update(proposals)
        .set({
          status: "accepted",
          decidedAt: nowIso(),
          decidedVia: opts.via,
          resultStickyId: stickyId ?? null,
          answer: input.kind === "question" ? (opts.edits?.answer ?? null) : row.answer,
        })
        .where(eq(proposals.id, id))
        .run();
      return { id, ok: true, status: "accepted" as const, ...(stickyId ? { stickyId } : {}), ...(notes.length ? { notes } : {}) };
    });
  } catch (err) {
    if (err instanceof StaleError) {
      db.update(proposals).set({ status: "stale" }).where(eq(proposals.id, id)).run();
      return { id, ok: false, status: "stale", error: err.message };
    }
    if (err instanceof DomainError) return { id, ok: false, status: row.status, error: err.message };
    throw err;
  }
}

function checkTargets(db: Queryable, userId: number, row: ProposalRow, force: boolean): void {
  for (const [idStr, version] of Object.entries(row.targetVersions ?? {})) {
    const s = peekSticky(db, userId, Number(idStr));
    if (row.kind === "question") continue;
    if (!s) throw new StaleError(`Sticky ${idStr} no longer exists`);
    if (s.status !== "open") throw new StaleError(`Sticky ${idStr} is ${s.status} now`);
    if (s.updatedAt !== version && !force) {
      throw new StaleError(`Sticky ${idStr} changed after this was proposed; review it and accept with force to apply anyway`);
    }
  }
}

/** Resolves sources for a sticky: returns the ones to attach, failing (or skipping with force) on conflicts. */
function resolveSources(
  db: Queryable,
  userId: number,
  sources: SourceRefInput[] | undefined,
  stickyId: number | null,
  force: boolean,
  notes: string[],
) {
  const toAttach: Array<SourceRefInput & { key: string }> = [];
  for (const ref of sources ?? []) {
    const key = sourceKeyFor(ref);
    if (toAttach.some((t) => t.key === key)) continue;
    const owner = findSourceOwner(db, userId, key);
    if (owner && owner.stickyId === stickyId) continue;
    if (owner) {
      if (!force) throw new DomainError("conflict", `"${ref.title}" is already on sticky #${owner.stickyId} ("${owner.summary}")`);
      notes.push(`Skipped "${ref.title}": already on sticky #${owner.stickyId}`);
      continue;
    }
    toAttach.push({ ...ref, key });
  }
  return toAttach;
}

function attachAll(db: Queryable, userId: number, stickyId: number, refs: Array<SourceRefInput & { key: string }>, meta: ChangeMeta) {
  for (const r of refs) {
    attachSource(
      db,
      userId,
      stickyId,
      { source: r.source as SourceType, sourceKey: r.key, url: r.url ?? null, title: r.title, excerpt: r.excerpt ?? null },
      meta,
    );
  }
}

function applyInput(
  db: Queryable,
  userId: number,
  p: ProposalInput,
  meta: ChangeMeta,
  force: boolean,
  notes: string[],
): number | undefined {
  switch (p.kind) {
    case "create": {
      const refs = resolveSources(db, userId, p.sources, null, force, notes);
      const s = createScoredSticky(
        db,
        userId,
        {
          summary: p.summary,
          details: p.details,
          urgency: p.urgency,
          importance: p.importance,
          deadline: p.deadline,
          project: p.project,
          aiRationale: p.rationale,
        },
        meta,
      );
      attachAll(db, userId, s.id, refs, meta);
      return s.id;
    }
    case "update": {
      const current = findSticky(db, userId, p.stickyId, ["open"]);
      const refs = resolveSources(db, userId, p.sources, p.stickyId, force, notes);
      let details = p.details;
      if (p.appendDetails) {
        const base = details ?? current.details;
        details = base ? `${base}\n\n${p.appendDetails}` : p.appendDetails;
      }
      updateSticky(
        db,
        userId,
        p.stickyId,
        { summary: p.summary, details, deadline: p.deadline, project: p.project === "" ? null : p.project },
        meta,
      );
      attachAll(db, userId, p.stickyId, refs, meta);
      return p.stickyId;
    }
    case "move":
      updateSticky(db, userId, p.stickyId, { urgency: p.urgency, importance: p.importance, aiRationale: p.rationale }, meta);
      return p.stickyId;
    case "complete": {
      const refs = resolveSources(db, userId, p.sources, p.stickyId, force, notes);
      attachAll(db, userId, p.stickyId, refs, meta);
      completeSticky(db, userId, p.stickyId, p.comment ?? p.rationale, meta);
      return p.stickyId;
    }
    case "merge":
      return applyMerge(db, userId, p.stickyId, p.mergeStickyId, p.summary, meta);
    case "set_focus":
      applyFocus(db, userId, p.date, p.stickyIds, meta, notes);
      return undefined;
    case "question":
      return p.stickyId;
  }
}

/** Folds `absorbId` into `keepId`: links move over, details are appended, scores take the higher of each. */
function applyMerge(db: Queryable, userId: number, keepId: number, absorbId: number, summary: string | undefined, meta: ChangeMeta) {
  const keep = findSticky(db, userId, keepId, ["open"]);
  const absorb = findSticky(db, userId, absorbId, ["open"]);
  const merged = absorb.details ? `Merged from #${absorb.id} "${absorb.summary}":\n${absorb.details}` : `Merged from #${absorb.id} "${absorb.summary}"`;
  const earliest = [keep.deadline, absorb.deadline].filter((d): d is string => Boolean(d)).sort()[0] ?? null;

  db.update(sourceRefs).set({ stickyId: keep.id }).where(eq(sourceRefs.stickyId, absorb.id)).run();
  updateSticky(
    db,
    userId,
    keep.id,
    {
      summary: summary ?? keep.summary,
      details: keep.details ? `${keep.details}\n\n---\n${merged}` : merged,
      urgency: Math.max(keep.urgency, absorb.urgency),
      importance: Math.max(keep.importance, absorb.importance),
      deadline: earliest,
      project: keep.project ?? absorb.project,
    },
    meta,
  );
  const now = nowIso();
  db.update(stickies)
    .set({ status: "merged", mergedIntoId: keep.id, updatedAt: now, lastTouchedAt: now })
    .where(eq(stickies.id, absorb.id))
    .run();
  removeFromIndex(db, absorb.id);
  reindexSticky(db, keep.id);
  logActivity(db, userId, absorb.id, "merged", { into: keep.id }, meta);
  logActivity(db, userId, keep.id, "merged", { from: absorb.id, summary: absorb.summary }, meta);
  return keep.id;
}

/** Makes exactly these open stickies the focus for `date`. Focus doesn't count as an edit (no staleness). */
function applyFocus(db: Queryable, userId: number, date: string, ids: number[], meta: ChangeMeta, notes: string[]) {
  const open = db
    .select({ id: stickies.id })
    .from(stickies)
    .where(and(eq(stickies.userId, userId), eq(stickies.status, "open"), inArray(stickies.id, ids)))
    .all()
    .map((r) => r.id);
  for (const id of ids) if (!open.includes(id)) notes.push(`Skipped #${id}: not open`);
  if (open.length === 0) throw new DomainError("invalid_state", "None of these stickies are open");
  db.update(stickies)
    .set({ focusDate: null })
    .where(and(eq(stickies.userId, userId), eq(stickies.focusDate, date)))
    .run();
  db.update(stickies)
    .set({ focusDate: date })
    .where(inArray(stickies.id, open))
    .run();
  for (const id of open) logActivity(db, userId, id, "focus_set", { date }, meta);
}

export function rejectProposal(db: Queryable, userId: number, id: number, opts: { reason?: string; via: Via }): ApplyResult {
  const row = loadRow(db, userId, id);
  if (row.status === "rejected") return { id, ok: true, status: "rejected" };
  if (row.status !== "pending" && row.status !== "stale") {
    return { id, ok: false, status: row.status, error: `Proposal ${id} is ${row.status}` };
  }
  db.update(proposals)
    .set({ status: "rejected", decidedAt: nowIso(), decidedVia: opts.via, decisionNote: opts.reason ?? null })
    .where(eq(proposals.id, id))
    .run();
  return { id, ok: true, status: "rejected" };
}

export interface SourceLookup {
  key: string;
  linkedSticky: { id: number; summary: string; status: string } | null;
  pendingProposalIds: number[];
}

/** For each source: is it already on a sticky, or cited by a pending proposal? */
export function findBySource(db: Queryable, userId: number, refs: Array<Pick<SourceRefInput, "source" | "url" | "externalId" | "excerpt" | "title">>): SourceLookup[] {
  return refs.map((ref) => {
    const key = sourceKeyFor(ref);
    const owner = findSourceOwner(db, userId, key);
    const pending = db
      .select({ id: proposals.id })
      .from(proposals)
      .where(and(eq(proposals.userId, userId), inArray(proposals.status, ["pending", "stale"]), like(proposals.sourceKeys, `% ${key} %`)))
      .all();
    return {
      key,
      linkedSticky: owner ? { id: owner.stickyId, summary: owner.summary, status: owner.status } : null,
      pendingProposalIds: pending.map((p) => p.id),
    };
  });
}

export function getScanState(db: Queryable, userId: number): Record<string, { lastScannedTo: string; lastBatchId: number | null }> {
  return Object.fromEntries(
    db
      .select()
      .from(scanState)
      .where(eq(scanState.userId, userId))
      .all()
      .map((s) => [s.source, { lastScannedTo: s.lastScannedTo, lastBatchId: s.lastBatchId }]),
  );
}

/** Answered questions Claude hasn't seen yet; marks them as delivered. */
export function takeAnsweredQuestions(db: Queryable, userId: number) {
  const rows = db
    .select()
    .from(proposals)
    .where(
      and(
        eq(proposals.userId, userId),
        eq(proposals.kind, "question"),
        eq(proposals.status, "accepted"),
        isNotNull(proposals.answer),
        isNull(proposals.deliveredAt),
      ),
    )
    .all();
  if (rows.length) {
    db.update(proposals)
      .set({ deliveredAt: nowIso() })
      .where(inArray(proposals.id, rows.map((r) => r.id)))
      .run();
  }
  return rows.map((r) => ({
    proposalId: r.id,
    question: String(r.payload.question ?? ""),
    answer: r.answer!,
    stickyId: r.targetStickyId,
  }));
}
