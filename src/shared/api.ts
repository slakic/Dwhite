import { z } from "zod";
import { MAX_SUMMARY_LENGTH } from "./board.js";

export const MAX_DETAILS_LENGTH = 20_000;
export const MAX_PROJECT_LENGTH = 60;
export const MAX_SOURCE_TITLE_LENGTH = 200;

export const summarySchema = z.string().trim().min(1, "Summary is required").max(MAX_SUMMARY_LENGTH);
const coordinate = z.number().finite();
const score = z.number().int().min(1).max(5);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
/** Empty string clears the project. */
const project = z
  .string()
  .trim()
  .max(MAX_PROJECT_LENGTH)
  .transform((v) => (v === "" ? null : v));

export const createStickyInput = z.object({
  summary: summarySchema,
  details: z.string().max(MAX_DETAILS_LENGTH).optional(),
  x: coordinate,
  y: coordinate,
});
export const moveStickyInput = z.object({ x: coordinate, y: coordinate });
export const updateStickyInput = z
  .object({
    summary: summarySchema,
    details: z.string().max(MAX_DETAILS_LENGTH),
    urgency: score,
    importance: score,
    deadline: isoDate.nullable(),
    project: project.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export const MAX_COMMENT_LENGTH = 2000;
export const closingComment = z.string().trim().min(1, "A closing comment is required").max(MAX_COMMENT_LENGTH);
export const completeStickyInput = z.object({ comment: closingComment });
export const addSourceInput = z.object({
  url: z.url({ protocol: /^https?$/ }),
  title: z.string().trim().max(MAX_SOURCE_TITLE_LENGTH).optional(),
});
export const archiveQuery = z.object({
  q: z.string().trim().max(200).optional(),
  project: z.string().trim().max(MAX_PROJECT_LENGTH).optional(),
  /** Completed at or after this instant (the client sends local-day boundaries as ISO). */
  from: z.iso.datetime().optional(),
  /** Completed before this instant. */
  to: z.iso.datetime().optional(),
});

export const timelineQuery = z.object({
  /** Leave out stickies closed before this instant. */
  from: z.iso.datetime().optional(),
});

export const MAX_ABOUT_ME_LENGTH = 10_000;
/** Tools a scan can cover. Which ones are actually connected is decided in Claude, not Dwhite. */
export const SCAN_TARGETS = ["slack", "tldv", "youtrack", "gmail", "gcal"] as const;
export type ScanTarget = (typeof SCAN_TARGETS)[number];
export const MAX_NAME_LENGTH = 60;
export const MAX_FOCUS_LIMIT = 10;
export const updateProfileInput = z
  .object({
    name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
    aboutMe: z.string().max(MAX_ABOUT_ME_LENGTH),
    focusLimit: z.number().int().min(1).max(MAX_FOCUS_LIMIT),
    timezone: z.string().trim().min(1).max(64),
    scanSources: z.array(z.enum(SCAN_TARGETS)).min(1).max(SCAN_TARGETS.length),
  })
  .partial();
export const scanPromptQuery = z.object({
  /** Comma-separated scan targets; default: the user's scan sources. */
  sources: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const list = [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))];
      const bad = list.filter((s) => !(SCAN_TARGETS as readonly string[]).includes(s));
      if (bad.length) {
        ctx.addIssue({ code: "custom", message: `Unknown source(s): ${bad.join(", ")}` });
        return z.NEVER;
      }
      return list as ScanTarget[];
    }),
  project: z.string().trim().max(MAX_PROJECT_LENGTH).optional(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileInput>;

/** First-run welcome: the profile fields, or skip to start with defaults. */
export const setupInput = z.union([z.object({ skip: z.literal(true) }), updateProfileInput.required({ name: true, timezone: true })]);
export type SetupInput = z.infer<typeof setupInput>;

/** What "Start fresh" can remove. Removing stickies also clears the inbox (proposals point at stickies). */
export const RESET_PARTS = ["stickies", "profile", "inbox", "reviews", "backups"] as const;
export type ResetPart = (typeof RESET_PARTS)[number];
export const RESET_CONFIRMATION = "START FRESH";
export const resetInput = z.object({
  parts: z.array(z.enum(RESET_PARTS)).min(1),
  confirm: z.literal(RESET_CONFIRMATION, { error: `Type ${RESET_CONFIRMATION} to confirm` }),
});
export interface ResetResultDto {
  /** Parts actually removed (stickies implies inbox). */
  parts: ResetPart[];
  /** Backup taken before the reset (file name in the backups folder), if any. */
  backupFile: string | null;
  backupsDeleted: number;
}
export type CreateStickyInput = z.infer<typeof createStickyInput>;
export type MoveStickyInput = z.infer<typeof moveStickyInput>;
export type UpdateStickyInput = z.infer<typeof updateStickyInput>;
export type AddSourceInput = z.infer<typeof addSourceInput>;
export type ArchiveQuery = z.infer<typeof archiveQuery>;

export interface StickyDto {
  id: number;
  summary: string;
  details: string;
  urgency: number;
  importance: number;
  x: number;
  y: number;
  project: string | null;
  deadline: string | null;
  status: "open" | "done" | "merged";
  focusDate: string | null;
  completedAt: string | null;
  sourceCount: number;
  createdAt: string;
  updatedAt: string;
  lastTouchedAt: string;
}

export interface SourceDto {
  id: number;
  source: string;
  url: string | null;
  title: string;
  excerpt: string | null;
  createdAt: string;
}

export interface ActivityDto {
  id: number;
  type: string;
  data: Record<string, unknown> | null;
  origin: "manual" | "proposal";
  at: string;
}

export interface StickyDetailDto {
  sticky: StickyDto;
  aiRationale: string | null;
  sources: SourceDto[];
  activity: ActivityDto[];
}

export interface BoardDto {
  threshold: number;
  stickies: StickyDto[];
}

export interface ArchiveItemDto {
  sticky: StickyDto;
  /** Search hit excerpt with matches wrapped in [[ ]], or null without a query. */
  snippet: string | null;
}

/** A stretch of time a sticky was open; `to` is null while it still is. */
export interface OpenPeriod {
  from: string;
  to: string | null;
}

export interface TimelineItemDto {
  id: number;
  summary: string;
  project: string | null;
  urgency: number;
  importance: number;
  status: StickyDto["status"];
  mergedIntoId: number | null;
  /** Oldest first, never empty. More than one when the sticky was done and reopened. */
  openPeriods: OpenPeriod[];
}

export interface ApiError {
  error: string;
  code: string;
}

export interface ProfileDto {
  name: string;
  /** False on a new instance until the welcome screen is finished or skipped. */
  setupComplete: boolean;
  aboutMe: string;
  /** IANA zone (e.g. Europe/Belgrade); null until the web app has reported one. */
  timezone: string | null;
  focusLimit: number;
  neglectedDays: number;
  firstScanLookbackDays: number;
  /** Sources the "What's new" scan covers by default. */
  scanSources: ScanTarget[];
}

export const setFocusInput = z.object({ date: isoDate.nullable() });
export const MAX_REVIEW_LENGTH = 20_000;

export interface DailyReviewDto {
  date: string;
  summaryMarkdown: string;
  createdAt: string;
  updatedAt: string;
}

export interface TodayDto {
  /** Today in the user's time zone (YYYY-MM-DD). */
  date: string;
  timezone: string;
  focusLimit: number;
  neglectedDays: number;
  /** Focus stickies for today, open ones first; done ones show progress. */
  focus: StickyDto[];
  /** Open stickies due within 3 days or overdue, soonest first. */
  deadlines: StickyDto[];
  /** Open stickies not touched for neglectedDays, oldest first. */
  neglected: StickyDto[];
  pendingProposals: number;
  /** The most recent review before today (usually yesterday's). */
  lastReview: DailyReviewDto | null;
}
