import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

/** Single seeded user for now; every table carries user_id so real auth can plug in later. */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull().default(now),
});

export const stickies = sqliteTable(
  "stickies",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    summary: text("summary").notNull(),
    details: text("details").notNull().default(""),
    urgency: integer("urgency").notNull().default(3),
    importance: integer("importance").notNull().default(3),
    x: real("x").notNull().default(0),
    y: real("y").notNull().default(0),
    project: text("project"),
    deadline: text("deadline"),
    aiRationale: text("ai_rationale"),
    status: text("status", { enum: ["open", "done", "merged"] })
      .notNull()
      .default("open"),
    mergedIntoId: integer("merged_into_id"),
    focusDate: text("focus_date"),
    completedAt: text("completed_at"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
    lastTouchedAt: text("last_touched_at").notNull().default(now),
  },
  (t) => [
    index("stickies_user_status_idx").on(t.userId, t.status),
    check("stickies_summary_len", sql`length(${t.summary}) between 1 and 80`),
    check("stickies_urgency_range", sql`${t.urgency} between 1 and 5`),
    check("stickies_importance_range", sql`${t.importance} between 1 and 5`),
  ],
);

export const activity = sqliteTable(
  "activity",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    stickyId: integer("sticky_id"),
    type: text("type").notNull(),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>(),
    origin: text("origin", { enum: ["manual", "proposal"] }).notNull(),
    proposalId: integer("proposal_id"),
    at: text("at").notNull().default(now),
  },
  (t) => [index("activity_user_at_idx").on(t.userId, t.at)],
);

export const settings = sqliteTable(
  "settings",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    key: text("key").notNull(),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export const SOURCE_TYPES = ["slack", "tldv", "youtrack", "gmail", "gcal", "manual", "other"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Where a sticky came from. A source belongs to at most one sticky (the basis of duplicate detection). */
export const sourceRefs = sqliteTable(
  "source_refs",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    stickyId: integer("sticky_id")
      .notNull()
      .references(() => stickies.id, { onDelete: "cascade" }),
    source: text("source", { enum: SOURCE_TYPES }).notNull(),
    sourceKey: text("source_key").notNull(),
    url: text("url"),
    title: text("title").notNull().default(""),
    excerpt: text("excerpt"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("source_refs_user_key_idx").on(t.userId, t.sourceKey),
    index("source_refs_sticky_idx").on(t.stickyId),
  ],
);

export const PROPOSAL_KINDS = ["create", "update", "move", "merge", "complete", "set_focus", "question"] as const;
export const PROPOSAL_STATUSES = ["pending", "accepted", "rejected", "superseded", "stale"] as const;

/** One scan or request from Claude (or, later, the "What's new" button). */
export const proposalBatches = sqliteTable(
  "proposal_batches",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    origin: text("origin", { enum: ["chat", "button", "app"] }).notNull(),
    scopeNote: text("scope_note"),
    sourcesScanned: text("sources_scanned", { mode: "json" }).$type<unknown[]>().notNull(),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("proposal_batches_user_idx").on(t.userId, t.createdAt)],
);

/** A suggested change to the board. Nothing changes until it is accepted. */
export const proposals = sqliteTable(
  "proposals",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    batchId: integer("batch_id")
      .notNull()
      .references(() => proposalBatches.id),
    kind: text("kind", { enum: PROPOSAL_KINDS }).notNull(),
    targetStickyId: integer("target_sticky_id"),
    /** updated_at of the target(s) when proposed; a mismatch on apply means the proposal is stale. */
    targetVersions: text("target_versions", { mode: "json" }).$type<Record<string, string>>(),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    rationale: text("rationale").notNull().default(""),
    sourceRefs: text("source_refs", { mode: "json" }).$type<unknown[]>().notNull(),
    /** Normalized keys of source_refs, space-separated with leading/trailing space, for lookups. */
    sourceKeys: text("source_keys").notNull().default(""),
    warnings: text("warnings", { mode: "json" }).$type<unknown[]>().notNull(),
    status: text("status", { enum: PROPOSAL_STATUSES }).notNull().default("pending"),
    answer: text("answer"),
    /** Why it was rejected, or a note added when accepting. */
    decisionNote: text("decision_note"),
    resultStickyId: integer("result_sticky_id"),
    decidedAt: text("decided_at"),
    decidedVia: text("decided_via", { enum: ["app", "chat"] }),
    /** For answered questions: when Claude last received the answer via get_context. */
    deliveredAt: text("delivered_at"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("proposals_user_status_idx").on(t.userId, t.status), index("proposals_batch_idx").on(t.batchId)],
);

/** How far each source has been scanned; offered to Claude as the starting point of the next scan. */
export const scanState = sqliteTable(
  "scan_state",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    source: text("source").notNull(),
    lastScannedTo: text("last_scanned_to").notNull(),
    lastBatchId: integer("last_batch_id"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.source] })],
);

/** End-of-day summary written by Claude (one per local day; saving again replaces it). */
export const dailyReviews = sqliteTable(
  "daily_reviews",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    date: text("date").notNull(),
    summaryMarkdown: text("summary_markdown").notNull(),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("daily_reviews_user_date_idx").on(t.userId, t.date)],
);
