/**
 * Instance lifecycle: the first-run welcome and "Start fresh".
 * A new database has no setup_completed_at setting; the web app shows the welcome until it is set.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { DEFAULT_SETTINGS } from "../db/client.js";
import {
  activity,
  dailyReviews,
  proposalBatches,
  proposals,
  scanState,
  settings,
  sourceRefs,
  stickies,
  users,
} from "../db/schema.js";
import type { ProfileDto, ResetPart, SetupInput } from "../shared/api.js";
import { RESET_PARTS } from "../shared/api.js";
import { getProfile, SETUP_COMPLETED_KEY, setSetting, updateProfile } from "./profile.js";

/** Finishes (or skips) the welcome. Skipping keeps the defaults; the time zone is reported by the app later. */
export function completeSetup(db: Db, userId: number, input: SetupInput): ProfileDto {
  if (!("skip" in input)) updateProfile(db, userId, input);
  setSetting(db, userId, SETUP_COMPLETED_KEY, new Date().toISOString());
  return getProfile(db, userId);
}

/** Removing stickies also removes the inbox: proposals point at sticky ids that would no longer exist. */
export function normalizeResetParts(parts: readonly ResetPart[]): ResetPart[] {
  const set = new Set(parts);
  if (set.has("stickies")) set.add("inbox");
  return RESET_PARTS.filter((p) => set.has(p));
}

/**
 * Deletes the chosen data in one transaction. Backup files are the caller's job (they live outside
 * the database). Removing the profile brings the welcome screen back.
 */
export function resetInstance(db: Db, userId: number, requested: readonly ResetPart[]): ResetPart[] {
  const parts = normalizeResetParts(requested);
  const has = (p: ResetPart) => parts.includes(p);

  db.transaction((tx) => {
    if (has("inbox")) {
      tx.delete(proposals).where(eq(proposals.userId, userId)).run();
      tx.delete(proposalBatches).where(eq(proposalBatches.userId, userId)).run();
      tx.delete(scanState).where(eq(scanState.userId, userId)).run();
    }
    if (has("stickies")) {
      const ids = tx.select({ id: stickies.id }).from(stickies).where(eq(stickies.userId, userId)).all();
      for (const { id } of ids) tx.run(sql`DELETE FROM sticky_search WHERE rowid = ${id}`);
      tx.delete(sourceRefs).where(eq(sourceRefs.userId, userId)).run();
      tx.delete(activity).where(eq(activity.userId, userId)).run();
      tx.delete(stickies).where(eq(stickies.userId, userId)).run();
    }
    if (has("reviews")) {
      tx.delete(dailyReviews).where(eq(dailyReviews.userId, userId)).run();
    }
    if (has("profile")) {
      // Everything except when Dwhite was installed goes back to the defaults.
      tx.delete(settings)
        .where(and(eq(settings.userId, userId), ne(settings.key, "installed_at")))
        .run();
      tx.insert(settings)
        .values(Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ userId, key, value })))
        .onConflictDoNothing()
        .run();
      tx.update(users).set({ name: "Me" }).where(eq(users.id, userId)).run();
    }
  });

  // Don't leave removed rows readable in free pages or the write-ahead log.
  db.$client.exec("VACUUM");
  db.$client.pragma("wal_checkpoint(TRUNCATE)");
  return parts;
}
