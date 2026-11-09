import { sql } from "drizzle-orm";
import type { Queryable } from "../db/client.js";

export interface ChangeVersion {
  /** Opaque; changes whenever anything visible in the app may have changed. */
  version: string;
  pendingProposals: number;
}

/**
 * A cheap fingerprint of everything the app shows. Claude changes the board from outside the
 * app (MCP), so the web app polls this and refetches only when it moves.
 * Every board change writes an activity row; proposals and reviews are covered separately.
 */
export function getChangeVersion(db: Queryable, userId: number): ChangeVersion {
  const row = db.get<{ a: number | null; p: number | null; pending: number; stale: number; r: string | null }>(sql`
    SELECT
      (SELECT max(id) FROM activity WHERE user_id = ${userId}) AS a,
      (SELECT max(id) FROM proposals WHERE user_id = ${userId}) AS p,
      (SELECT count(*) FROM proposals WHERE user_id = ${userId} AND status IN ('pending', 'stale')) AS pending,
      (SELECT count(*) FROM proposals WHERE user_id = ${userId} AND status = 'stale') AS stale,
      (SELECT max(updated_at) FROM daily_reviews WHERE user_id = ${userId}) AS r
  `);
  return {
    version: [row.a ?? 0, row.p ?? 0, row.pending, row.stale, row.r ?? ""].join(":"),
    pendingProposals: row.pending,
  };
}
