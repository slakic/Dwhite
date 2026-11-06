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

export const createStickyInput = z.object({ summary: summarySchema, x: coordinate, y: coordinate });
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

export const MAX_ABOUT_ME_LENGTH = 10_000;
export const updateProfileInput = z
  .object({
    aboutMe: z.string().max(MAX_ABOUT_ME_LENGTH),
    timezone: z.string().trim().min(1).max(64),
  })
  .partial();

export type UpdateProfileInput = z.infer<typeof updateProfileInput>;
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

export interface ApiError {
  error: string;
  code: string;
}

export interface ProfileDto {
  aboutMe: string;
  /** IANA zone (e.g. Europe/Belgrade); null until the web app has reported one. */
  timezone: string | null;
  focusLimit: number;
  neglectedDays: number;
  firstScanLookbackDays: number;
}
