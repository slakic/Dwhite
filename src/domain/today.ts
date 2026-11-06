import { and, desc, eq, getTableColumns, inArray, lt, sql } from "drizzle-orm";
import type { Queryable } from "../db/client.js";
import { dailyReviews, stickies } from "../db/schema.js";
import type { DailyReviewDto, TodayDto } from "../shared/api.js";
import { DomainError } from "./errors.js";
import { getProfile, getTimeZone } from "./profile.js";
import { pendingCount } from "./proposals.js";
import { findSticky, listStickies, logActivity, reload, toDto } from "./stickies.js";
import { addDays, localDate } from "./time.js";

export const DEADLINE_WINDOW_DAYS = 3;

const sourceCount = sql<number>`(SELECT count(*) FROM source_refs r WHERE r.sticky_id = ${stickies.id})`.mapWith(Number);

/**
 * The morning view, computed without AI: today's focus (including ones already done today),
 * deadlines within 3 days or overdue, neglected stickies and the inbox count.
 */
export function getToday(db: Queryable, userId: number, now = new Date()): TodayDto {
  const timeZone = getTimeZone(db, userId);
  const profile = getProfile(db, userId);
  const date = localDate(now, timeZone);

  const focus = db
    .select({ ...getTableColumns(stickies), sourceCount })
    .from(stickies)
    .where(and(eq(stickies.userId, userId), eq(stickies.focusDate, date), inArray(stickies.status, ["open", "done"])))
    // Open ones first, then the ones already done today.
    .orderBy(sql`${stickies.status} = 'done'`, desc(stickies.importance), desc(stickies.urgency))
    .all()
    .map(toDto);

  const deadlines = listStickies(db, userId, { deadlineBefore: addDays(date, DEADLINE_WINDOW_DAYS) }).sort((a, b) =>
    a.deadline! < b.deadline! ? -1 : a.deadline! > b.deadline! ? 1 : b.importance - a.importance,
  );

  const neglectedSince = new Date(now.getTime() - profile.neglectedDays * 86_400_000).toISOString();
  const neglected = listStickies(db, userId, { untouchedSince: neglectedSince }).sort((a, b) =>
    a.lastTouchedAt.localeCompare(b.lastTouchedAt),
  );

  const lastReview = db
    .select()
    .from(dailyReviews)
    .where(and(eq(dailyReviews.userId, userId), lt(dailyReviews.date, date)))
    .orderBy(desc(dailyReviews.date))
    .limit(1)
    .get();

  return {
    date,
    timezone: timeZone,
    focusLimit: profile.focusLimit,
    neglectedDays: profile.neglectedDays,
    focus,
    deadlines,
    neglected,
    pendingProposals: pendingCount(db, userId),
    lastReview: lastReview ? reviewDto(lastReview) : null,
  };
}

/** Manually puts a sticky in (date) or out (null) of a day's focus. Focus is not an edit: no staleness. */
export function setFocus(db: Queryable, userId: number, id: number, date: string | null) {
  return db.transaction((tx) => {
    const s = findSticky(tx, userId, id, ["open"]);
    if (s.focusDate === date) return reload(tx, userId, id);
    tx.update(stickies).set({ focusDate: date }).where(eq(stickies.id, id)).run();
    logActivity(tx, userId, id, date ? "focus_set" : "focus_cleared", { date: date ?? s.focusDate });
    return reload(tx, userId, id);
  });
}

function reviewDto(r: typeof dailyReviews.$inferSelect): DailyReviewDto {
  return { date: r.date, summaryMarkdown: r.summaryMarkdown, createdAt: r.createdAt, updatedAt: r.updatedAt };
}

/** Saves the day's summary; saving again for the same day replaces it. */
export function saveDailyReview(db: Queryable, userId: number, date: string, summaryMarkdown: string): DailyReviewDto {
  if (!summaryMarkdown.trim()) throw new DomainError("invalid_state", "The summary is empty");
  const now = new Date().toISOString();
  db.insert(dailyReviews)
    .values({ userId, date, summaryMarkdown })
    .onConflictDoUpdate({ target: [dailyReviews.userId, dailyReviews.date], set: { summaryMarkdown, updatedAt: now } })
    .run();
  return getDailyReview(db, userId, date)!;
}

export function getDailyReview(db: Queryable, userId: number, date: string): DailyReviewDto | null {
  const r = db
    .select()
    .from(dailyReviews)
    .where(and(eq(dailyReviews.userId, userId), eq(dailyReviews.date, date)))
    .get();
  return r ? reviewDto(r) : null;
}

export function listDailyReviews(db: Queryable, userId: number, limit = 60): DailyReviewDto[] {
  return db
    .select()
    .from(dailyReviews)
    .where(eq(dailyReviews.userId, userId))
    .orderBy(desc(dailyReviews.date))
    .limit(limit)
    .all()
    .map(reviewDto);
}

