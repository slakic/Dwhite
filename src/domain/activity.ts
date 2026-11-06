import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import type { Queryable } from "../db/client.js";
import { activity, stickies } from "../db/schema.js";

export interface ActivityEvent {
  type: string;
  at: string;
  origin: "manual" | "proposal";
  data: Record<string, unknown> | null;
}

export interface StickyActivity {
  stickyId: number | null;
  /** Current summary, or the summary at deletion time. */
  summary: string;
  /** Current status; "deleted" when the sticky no longer exists. */
  status: "open" | "done" | "merged" | "deleted";
  events: ActivityEvent[];
}

/**
 * Everything recorded in Dwhite between two instants, grouped by sticky in order of first event.
 * This is the reliable "Recorded in Dwhite" half of a day summary.
 */
export function getActivity(db: Queryable, userId: number, start: string, end: string): StickyActivity[] {
  const rows = db
    .select()
    .from(activity)
    .where(and(eq(activity.userId, userId), gte(activity.at, start), lt(activity.at, end)))
    .orderBy(asc(activity.at), asc(activity.id))
    .all();

  const ids = [...new Set(rows.map((r) => r.stickyId).filter((id): id is number => id !== null))];
  const current = new Map(
    (ids.length
      ? db
          .select({ id: stickies.id, summary: stickies.summary, status: stickies.status })
          .from(stickies)
          .where(inArray(stickies.id, ids))
          .all()
      : []
    ).map((s) => [s.id, s]),
  );

  const groups = new Map<number | null, StickyActivity>();
  for (const r of rows) {
    let g = groups.get(r.stickyId);
    if (!g) {
      const s = r.stickyId !== null ? current.get(r.stickyId) : undefined;
      g = {
        stickyId: r.stickyId,
        summary: s?.summary ?? "",
        status: s?.status ?? "deleted",
        events: [],
      };
      groups.set(r.stickyId, g);
    }
    if (r.type === "deleted" && !g.summary) g.summary = String((r.data as { summary?: unknown } | null)?.summary ?? "");
    g.events.push({ type: r.type, at: r.at, origin: r.origin, data: r.data ?? null });
  }
  return [...groups.values()];
}
