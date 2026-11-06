import type { SourceType } from "../db/schema.js";

const HOST_SOURCES: Array<[RegExp, SourceType]> = [
  [/(^|\.)slack\.com$/, "slack"],
  [/(^|\.)tldv\.io$/, "tldv"],
  [/(^|\.)youtrack\.cloud$|(^|\.)myjetbrains\.com$|^youtrack\./, "youtrack"],
  [/^mail\.google\.com$/, "gmail"],
  [/^calendar\.google\.com$/, "gcal"],
];

/** Best-effort source type from a link's host; unknown hosts are "other". */
export function detectSource(url: string): SourceType {
  const host = new URL(url).hostname.toLowerCase();
  return HOST_SOURCES.find(([re]) => re.test(host))?.[1] ?? "other";
}

/**
 * Stable key for a manually added link: the URL without fragment, trailing slash or
 * tracking parameters, lower-cased host. Tool-specific keys (e.g. Slack thread roots)
 * are added with the proposal engine (M5).
 */
export function urlSourceKey(url: string): string {
  const u = new URL(url);
  u.hash = "";
  for (const p of [...u.searchParams.keys()]) if (/^utm_/i.test(p)) u.searchParams.delete(p);
  u.hostname = u.hostname.toLowerCase();
  const s = u.toString();
  return `url:${s.endsWith("/") && u.pathname !== "/" ? s.slice(0, -1) : s}`;
}

/** Readable default title when the user doesn't give one. */
export function defaultSourceTitle(url: string): string {
  const u = new URL(url);
  const path = u.pathname === "/" ? "" : u.pathname;
  return (u.hostname + path).slice(0, 200);
}
