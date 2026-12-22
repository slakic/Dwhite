import { z } from "zod";
import { MAX_SUMMARY_LENGTH } from "./board.js";
import { closingComment, MAX_DETAILS_LENGTH, MAX_PROJECT_LENGTH, MAX_SOURCE_TITLE_LENGTH } from "./api.js";

export const SCANNABLE_SOURCES = ["slack", "tldv", "youtrack", "gmail", "gcal", "other"] as const;
export const MAX_FOCUS_STICKIES = 10;

const summary = z.string().trim().min(1).max(MAX_SUMMARY_LENGTH);
const details = z.string().max(MAX_DETAILS_LENGTH);
const score = z.number().int().min(1).max(5);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const project = z.string().trim().max(MAX_PROJECT_LENGTH);
const stickyId = z.number().int().positive();
const rationale = z.string().trim().max(2000);

/** Where a proposed task came from. Needs a permalink (url) or a stable externalId. */
export const sourceRefInput = z
  .object({
    source: z.enum(SCANNABLE_SOURCES),
    url: z.url({ protocol: /^https?$/ }).optional().describe("Permalink to the message, thread, issue, meeting or email."),
    externalId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("Stable id when there is no permalink, e.g. YouTrack issue id or Gmail thread id."),
    title: z.string().trim().min(1).max(MAX_SOURCE_TITLE_LENGTH).describe('Short label, e.g. "#release thread with Ana".'),
    excerpt: z.string().trim().max(300).optional().describe("The few words that show the commitment."),
  })
  .refine((r) => r.url || r.externalId, "Give a url or an externalId");

export type SourceRefInput = z.infer<typeof sourceRefInput>;

const sources = z.array(sourceRefInput).max(10);

export const createProposal = z.object({
  kind: z.literal("create"),
  summary,
  details: details.optional(),
  urgency: score,
  importance: score,
  deadline: isoDay.optional(),
  project: project.optional(),
  rationale: rationale.describe("Why this is a task and why these scores."),
  sources,
});

export const updateProposal = z
  .object({
    kind: z.literal("update"),
    stickyId,
    summary: summary.optional(),
    details: details.optional().describe("Replaces the details. Prefer appendDetails for new information."),
    appendDetails: details.optional().describe("Added to the end of the existing details."),
    deadline: isoDay.nullable().optional(),
    project: project.nullable().optional(),
    rationale,
    sources: sources.optional().describe("New source links to attach."),
  })
  .refine(
    (p) =>
      [p.summary, p.details, p.appendDetails, p.deadline, p.project].some((v) => v !== undefined) ||
      (p.sources?.length ?? 0) > 0,
    "An update must change something or add a source",
  );

export const moveProposal = z.object({
  kind: z.literal("move"),
  stickyId,
  urgency: score,
  importance: score,
  rationale,
});

export const mergeProposal = z
  .object({
    kind: z.literal("merge"),
    stickyId: stickyId.describe("The sticky to keep."),
    mergeStickyId: stickyId.describe("The duplicate to fold into it."),
    summary: summary.optional().describe("Optional new summary for the kept sticky."),
    rationale,
  })
  .refine((p) => p.stickyId !== p.mergeStickyId, "Cannot merge a sticky into itself");

export const completeProposal = z.object({
  kind: z.literal("complete"),
  stickyId,
  rationale: rationale.describe("Evidence that the work is done, e.g. the issue was closed."),
  comment: closingComment
    .optional()
    .describe("The user's own closing comment, if they gave one. Otherwise the rationale is kept as the closing comment."),
  sources: sources.optional(),
});

export const setFocusProposal = z.object({
  kind: z.literal("set_focus"),
  date: isoDay.describe("The day these stickies are the focus for (usually tomorrow)."),
  stickyIds: z.array(stickyId).min(1).max(MAX_FOCUS_STICKIES),
  rationale,
});

export const questionProposal = z.object({
  kind: z.literal("question"),
  question: z.string().trim().min(1).max(1000),
  stickyId: stickyId.optional().describe("The sticky the question is about, if any."),
  rationale: rationale.optional(),
  sources: sources.optional(),
});

export const proposalInput = z.union([
  createProposal,
  updateProposal,
  moveProposal,
  mergeProposal,
  completeProposal,
  setFocusProposal,
  questionProposal,
]);
export type ProposalInput = z.infer<typeof proposalInput>;

/** Per-kind schemas, for validating a proposal after edits are applied. */
export const PROPOSAL_SCHEMAS = {
  create: createProposal,
  update: updateProposal,
  move: moveProposal,
  merge: mergeProposal,
  complete: completeProposal,
  set_focus: setFocusProposal,
  question: questionProposal,
} as const;

export const scannedSource = z.object({
  source: z.enum(SCANNABLE_SOURCES),
  from: z.iso.datetime().optional().describe("Start of the period actually read."),
  to: z.iso.datetime().optional().describe("End of the period actually read; default now."),
  status: z.enum(["ok", "partial", "failed"]),
  error: z.string().max(500).optional(),
});
export type ScannedSource = z.infer<typeof scannedSource>;

export const batchInput = z.object({
  origin: z.enum(["chat", "button"]).optional().describe("Default chat."),
  scopeNote: z.string().trim().max(300).optional().describe('What was asked, e.g. "Slack, project Atlas, since Tuesday".'),
  sourcesScanned: z.array(scannedSource).max(10).optional(),
});
export type BatchInput = z.infer<typeof batchInput>;

/** Changes the user makes while accepting. Only fields that exist on the proposal's kind are used. */
export const proposalEdits = z
  .object({
    summary,
    details,
    appendDetails: details,
    urgency: score,
    importance: score,
    deadline: isoDay.nullable(),
    project: project.nullable(),
    stickyIds: z.array(stickyId).min(1).max(MAX_FOCUS_STICKIES),
    answer: z.string().trim().min(1).max(2000),
    comment: closingComment.describe("Closing comment for a complete proposal; replaces its rationale in the history."),
  })
  .partial();
export type ProposalEdits = z.infer<typeof proposalEdits>;

export const acceptInput = z.object({
  edits: proposalEdits.optional(),
  force: z.boolean().optional(),
});

export const rejectInput = z.object({ reason: z.string().trim().max(500).optional() });

export interface ProposalWarning {
  code: "source_already_linked" | "target_changed" | "target_not_open" | "focus_over_limit";
  message: string;
  stickyId?: number;
}

export interface ProposalDto {
  id: number;
  batchId: number;
  kind: ProposalInput["kind"];
  status: "pending" | "accepted" | "rejected" | "superseded" | "stale";
  targetStickyId: number | null;
  targetSummary: string | null;
  /** The proposal as submitted (without kind/stickyId/rationale/sources). */
  payload: Record<string, unknown>;
  rationale: string;
  sources: SourceRefInput[];
  warnings: ProposalWarning[];
  answer: string | null;
  resultStickyId: number | null;
  createdAt: string;
  decidedAt: string | null;
  decidedVia: "app" | "chat" | null;
}

export interface BatchDto {
  id: number;
  origin: "chat" | "button" | "app";
  scopeNote: string | null;
  sourcesScanned: ScannedSource[];
  createdAt: string;
  proposals: ProposalDto[];
}

export interface ApplyResult {
  id: number;
  ok: boolean;
  status: ProposalDto["status"];
  stickyId?: number;
  error?: string;
  /** Extra information, e.g. sources skipped because they belong to another sticky. */
  notes?: string[];
}
