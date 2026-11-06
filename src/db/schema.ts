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
