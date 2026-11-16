import { and, eq } from "drizzle-orm";
import type { Db, Queryable } from "../db/client.js";
import { settings, users } from "../db/schema.js";
import { SCAN_TARGETS, type ProfileDto, type ScanTarget, type UpdateProfileInput } from "../shared/api.js";
import { isValidTimeZone } from "./time.js";
import { DomainError } from "./errors.js";

/** Used until the web app reports the browser's zone. */
export const FALLBACK_TIME_ZONE = "UTC";

export function getSetting(db: Queryable, userId: number, key: string): string | undefined {
  return db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.userId, userId), eq(settings.key, key)))
    .get()?.value;
}

export const SETUP_COMPLETED_KEY = "setup_completed_at";

export function setSetting(db: Queryable, userId: number, key: string, value: string): void {
  db.insert(settings)
    .values({ userId, key, value })
    .onConflictDoUpdate({ target: [settings.userId, settings.key], set: { value } })
    .run();
}

function intSetting(db: Queryable, userId: number, key: string, fallback: number): number {
  const n = Number(getSetting(db, userId, key));
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Slack is the first integration (roadmap Phase 3). */
export const DEFAULT_SCAN_SOURCES: ScanTarget[] = ["slack"];

function scanSources(db: Queryable, userId: number): ScanTarget[] {
  try {
    const parsed = JSON.parse(getSetting(db, userId, "scan_sources") ?? "null") as unknown;
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((s): s is ScanTarget => (SCAN_TARGETS as readonly unknown[]).includes(s));
      if (valid.length) return valid;
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_SCAN_SOURCES;
}

export function getTimeZone(db: Queryable, userId: number): string {
  const tz = getSetting(db, userId, "timezone");
  return tz && isValidTimeZone(tz) ? tz : FALLBACK_TIME_ZONE;
}

export function getProfile(db: Queryable, userId: number): ProfileDto {
  const tz = getSetting(db, userId, "timezone");
  const user = db.select({ name: users.name }).from(users).where(eq(users.id, userId)).get();
  return {
    name: user?.name ?? "Me",
    setupComplete: getSetting(db, userId, SETUP_COMPLETED_KEY) !== undefined,
    aboutMe: getSetting(db, userId, "about_me") ?? "",
    timezone: tz && isValidTimeZone(tz) ? tz : null,
    focusLimit: intSetting(db, userId, "focus_limit", 5),
    neglectedDays: intSetting(db, userId, "neglected_days", 14),
    firstScanLookbackDays: intSetting(db, userId, "first_scan_lookback_days", 7),
    scanSources: scanSources(db, userId),
  };
}

export function updateProfile(db: Db, userId: number, input: UpdateProfileInput): ProfileDto {
  if (input.timezone !== undefined && !isValidTimeZone(input.timezone)) {
    throw new DomainError("invalid_state", `Unknown time zone "${input.timezone}"`);
  }
  db.transaction((tx) => {
    if (input.name !== undefined) tx.update(users).set({ name: input.name }).where(eq(users.id, userId)).run();
    if (input.focusLimit !== undefined) setSetting(tx, userId, "focus_limit", String(input.focusLimit));
    if (input.aboutMe !== undefined) setSetting(tx, userId, "about_me", input.aboutMe);
    if (input.timezone !== undefined) setSetting(tx, userId, "timezone", input.timezone);
    if (input.scanSources !== undefined) {
      // Stored in a fixed order so prompts are stable.
      const ordered = SCAN_TARGETS.filter((s) => input.scanSources!.includes(s));
      setSetting(tx, userId, "scan_sources", JSON.stringify(ordered));
    }
  });
  return getProfile(db, userId);
}
