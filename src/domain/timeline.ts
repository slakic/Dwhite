import { and, asc, eq, inArray } from "drizzle-orm";
import type { Queryable } from "../db/client.js";
import { activity, stickies } from "../db/schema.js";
import type { OpenPeriod, TimelineItemDto } from "../shared/api.js";

/**
 * Every sticky with the periods it was open, oldest first. With `from`, stickies closed before
 * that instant are left out.
 *
 * A sticky row only knows its latest done date (reopening clears it), so earlier done/reopened
 * times and the time of a merge come from the activity log.
 */
export function getTimeline(db: Queryable, userId: number, from?: string): TimelineItemDto[] {
  const rows = db
    .select()
    .from(stickies)
    .where(eq(stickies.userId, userId))
    .orderBy(asc(stickies.createdAt), asc(stickies.id))
    .all();
  const events = db
    .select({ stickyId: activity.stickyId, type: activity.type, data: activity.data, at: activity.at })
    .from(activity)
    .where(and(eq(activity.userId, userId), inArray(activity.type, ["completed", "reopened", "merged"])))
    .orderBy(asc(activity.id))
    .all();

  const byId = new Map<number, typeof events>();
  for (const e of events) {
    if (e.stickyId === null) continue;
    const list = byId.get(e.stickyId);
    if (list) list.push(e);
    else byId.set(e.stickyId, [e]);
  }

  const items = rows.map((s): TimelineItemDto => {
    const periods: OpenPeriod[] = [{ from: s.createdAt, to: null }];
    let mergedAt: string | null = null;
    for (const e of byId.get(s.id) ?? []) {
      const last = periods.at(-1)!;
      if (e.type === "completed") last.to = e.at;
      else if (e.type === "reopened" && last.to !== null) periods.push({ from: e.at, to: null });
      // The sticky that was kept logs "merged" too, with `from` instead of `into`.
      else if (e.type === "merged" && e.data?.into) mergedAt = e.at;
    }
    // The row decides how it ended; the log only fills in what the row no longer knows.
    periods.at(-1)!.to = s.status === "done" ? s.completedAt : s.status === "merged" ? (mergedAt ?? s.updatedAt) : null;
    return {
      id: s.id,
      summary: s.summary,
      project: s.project,
      urgency: s.urgency,
      importance: s.importance,
      status: s.status,
      mergedIntoId: s.mergedIntoId,
      openPeriods: periods,
    };
  });

  if (!from) return items;
  const start = Date.parse(from);
  return items.filter((i) => {
    const end = i.openPeriods.at(-1)!.to;
    return end === null || Date.parse(end) >= start;
  });
}
