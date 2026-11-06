import { sql } from "drizzle-orm";
import type { Queryable } from "../db/client.js";

/**
 * Keeps the FTS5 index (sticky_search, rowid = sticky id) in sync with a sticky and its source titles.
 * Call inside the same transaction as the change.
 */
export function reindexSticky(db: Queryable, stickyId: number): void {
  db.run(sql`DELETE FROM sticky_search WHERE rowid = ${stickyId}`);
  db.run(sql`
    INSERT INTO sticky_search (rowid, summary, details, project, sources)
    SELECT s.id, s.summary, s.details, coalesce(s.project, ''),
      coalesce((SELECT group_concat(r.title, ' ') FROM source_refs r WHERE r.sticky_id = s.id), '')
    FROM stickies s WHERE s.id = ${stickyId}
  `);
}

export function removeFromIndex(db: Queryable, stickyId: number): void {
  db.run(sql`DELETE FROM sticky_search WHERE rowid = ${stickyId}`);
}

/**
 * Turns free text into a safe FTS5 query: every word must match, each as a prefix.
 * "roadmap rev" → "roadmap"* "rev"*. Returns null when nothing searchable remains.
 */
export function toMatchQuery(input: string): string | null {
  const words = input
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12);
  if (words.length === 0) return null;
  return words.map((w) => `"${w.replace(/"/g, "")}"*`).join(" ");
}
