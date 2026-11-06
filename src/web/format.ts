import type { ActivityDto } from "../shared/api";
import { quadrantInfo, type Quadrant } from "../shared/board";

const DAY = 86_400_000;

function localMidnight(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Tomorrow", "Fri", "12 Nov", or "2d overdue" for a YYYY-MM-DD deadline. */
export function deadlineLabel(deadline: string, now = new Date()): { text: string; tone: "overdue" | "soon" | "later" } {
  const [y, m, d] = deadline.split("-").map(Number) as [number, number, number];
  const due = new Date(y, m - 1, d);
  const days = Math.round((localMidnight(due) - localMidnight(now)) / DAY);
  if (days < 0) return { text: `${-days}d overdue`, tone: "overdue" };
  if (days === 0) return { text: "Today", tone: "soon" };
  if (days === 1) return { text: "Tomorrow", tone: "soon" };
  if (days < 7) return { text: due.toLocaleDateString(undefined, { weekday: "short" }), tone: days <= 3 ? "soon" : "later" };
  return { text: due.toLocaleDateString(undefined, { day: "numeric", month: "short" }), tone: "later" };
}

export function dateTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const q = (id: unknown) => (typeof id === "string" ? quadrantInfo(id as Quadrant).label : "?");

/** One readable line for an activity entry. */
export function describeActivity(a: ActivityDto): string {
  const d = a.data ?? {};
  switch (a.type) {
    case "created":
      return `Created in ${q(d.quadrant)}`;
    case "rescored": {
      const before = d.before as { urgency: number; importance: number } | undefined;
      const after = d.after as { urgency: number; importance: number } | undefined;
      const scores = before && after ? ` (U${before.urgency}→${after.urgency}, I${before.importance}→${after.importance})` : "";
      return d.from === d.to ? `Rescored${scores}` : `Moved ${q(d.from)} → ${q(d.to)}${scores}`;
    }
    case "edited":
      return `Edited ${Object.keys((d.changes as object) ?? {}).join(", ")}`;
    case "completed":
      return "Marked done";
    case "reopened":
      return "Reopened";
    case "source_added":
      return `Added link: ${String(d.title ?? "")}`;
    case "source_removed":
      return `Removed link: ${String(d.title ?? "")}`;
    case "focus_set":
      return `Focus for ${String(d.date ?? "")}`;
    case "focus_cleared":
      return `Removed from focus (${String(d.date ?? "")})`;
    case "merged":
      return d.into ? `Merged into #${String(d.into)}` : `Merged in #${String(d.from)} "${String(d.summary ?? "")}"`;
    default:
      return a.type;
  }
}

/** Splits a search snippet with [[match]] markers into plain and highlighted parts. */
export function snippetParts(snippet: string): Array<{ text: string; hit: boolean }> {
  return snippet
    .split(/(\[\[.*?\]\])/)
    .filter(Boolean)
    .map((part) => (part.startsWith("[[") ? { text: part.slice(2, -2), hit: true } : { text: part, hit: false }));
}

export const SOURCE_LABELS: Record<string, string> = {
  slack: "Slack",
  tldv: "tl;dv",
  youtrack: "YouTrack",
  gmail: "Gmail",
  gcal: "Calendar",
  manual: "Link",
  other: "Link",
};
