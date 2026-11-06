import { and, eq } from "drizzle-orm";
import type { Db, Queryable } from "../db/client.js";
import { settings } from "../db/schema.js";
import type { ProfileDto, UpdateProfileInput } from "../shared/api.js";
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

function setSetting(db: Queryable, userId: number, key: string, value: string): void {
  db.insert(settings)
    .values({ userId, key, value })
    .onConflictDoUpdate({ target: [settings.userId, settings.key], set: { value } })
    .run();
}

function intSetting(db: Queryable, userId: number, key: string, fallback: number): number {
  const n = Number(getSetting(db, userId, key));
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function getTimeZone(db: Queryable, userId: number): string {
  const tz = getSetting(db, userId, "timezone");
  return tz && isValidTimeZone(tz) ? tz : FALLBACK_TIME_ZONE;
}

export function getProfile(db: Queryable, userId: number): ProfileDto {
  const tz = getSetting(db, userId, "timezone");
  return {
    aboutMe: getSetting(db, userId, "about_me") ?? "",
    timezone: tz && isValidTimeZone(tz) ? tz : null,
    focusLimit: intSetting(db, userId, "focus_limit", 5),
    neglectedDays: intSetting(db, userId, "neglected_days", 14),
    firstScanLookbackDays: intSetting(db, userId, "first_scan_lookback_days", 7),
  };
}

export function updateProfile(db: Db, userId: number, input: UpdateProfileInput): ProfileDto {
  if (input.timezone !== undefined && !isValidTimeZone(input.timezone)) {
    throw new DomainError("invalid_state", `Unknown time zone "${input.timezone}"`);
  }
  db.transaction((tx) => {
    if (input.aboutMe !== undefined) setSetting(tx, userId, "about_me", input.aboutMe);
    if (input.timezone !== undefined) setSetting(tx, userId, "timezone", input.timezone);
  });
  return getProfile(db, userId);
}
