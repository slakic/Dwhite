import { z } from "zod";
import { MAX_SUMMARY_LENGTH } from "./board.js";

export const summarySchema = z.string().trim().min(1, "Summary is required").max(MAX_SUMMARY_LENGTH);
const coordinate = z.number().finite();

export const createStickyInput = z.object({ summary: summarySchema, x: coordinate, y: coordinate });
export const moveStickyInput = z.object({ x: coordinate, y: coordinate });
export const updateStickyInput = z.object({ summary: summarySchema });

export type CreateStickyInput = z.infer<typeof createStickyInput>;
export type MoveStickyInput = z.infer<typeof moveStickyInput>;
export type UpdateStickyInput = z.infer<typeof updateStickyInput>;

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
  updatedAt: string;
}

export interface BoardDto {
  threshold: number;
  stickies: StickyDto[];
}

export interface ApiError {
  error: string;
  code: string;
}
