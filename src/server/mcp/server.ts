import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Db } from "../../db/client.js";
import { DEFAULT_USER_ID } from "../../db/client.js";
import { getActivity } from "../../domain/activity.js";
import { DomainError } from "../../domain/errors.js";
import { getProfile, getTimeZone } from "../../domain/profile.js";
import { getStickyDetail, getThreshold, listStickies, searchStickies } from "../../domain/stickies.js";
import { addDays, localDate, localDayRange } from "../../domain/time.js";
import {
  acceptProposal,
  findBySource,
  getScanState,
  listProposals,
  pendingCount,
  rejectProposal,
  submitProposals,
  takeAnsweredQuestions,
} from "../../domain/proposals.js";
import { SCANNABLE_SOURCES, batchInput, proposalEdits, proposalInput } from "../../shared/proposals.js";
import { buildAddInfoPrompt, buildEndOfDayPrompt, buildReviewTodayPrompt, buildScanPrompt } from "../../domain/prompts.js";
import { getToday, saveDailyReview } from "../../domain/today.js";
import { MAX_REVIEW_LENGTH, scanPromptQuery } from "../../shared/api.js";
import type { StickyDto } from "../../shared/api.js";
import { QUADRANTS, quadrantOf, type Quadrant } from "../../shared/board.js";

export const SERVER_INSTRUCTIONS = `Dwhite is the user's personal Eisenhower task board ("stickies" in four quadrants: 1 Do, 2 Schedule, 3 Delegate, 4 Eliminate/defer).
- Call get_context first in every Dwhite workflow: it has the user's "About me" (role, projects, goals, who matters), today's date in their time zone, and the scoring rules.
- If get_context has a setupNote, this is a new Dwhite: help the user set it up before scanning, as the note says.
- Urgency and importance are each scored 1-5; a score at or above the threshold (usually 4) counts as high and decides the quadrant.
- Every change to the board is a proposal the user reviews. Never change stickies any other way.
- Before proposing a new sticky: call find_by_source with the item's permalinks, then search_stickies with its key words. If it is already on the board, propose an "update" (new information or source) or nothing; if two stickies are the same task, propose a "merge". Ask a "question" proposal instead of guessing when context is missing.
- Submit all proposals of one scan or request in ONE submit_proposals call, with sourcesScanned listing every source you read (status "failed" with the error if a connector failed; that keeps the gap for the next scan).
- Scans: start each source from lastScans[source].lastScannedTo in get_context (first scan: look back settings.firstScanLookbackDays days).
- After submitting, show the user a short numbered list. Call apply_proposals only for the ids the user explicitly approved in this conversation; otherwise they review them in Dwhite's inbox.
- Dwhite never writes to external tools. Never send messages, edit issues, change emails, create events or react in other connectors as part of a Dwhite workflow.`;

const QUADRANT_IDS = ["do", "schedule", "delegate", "eliminate"] as const;
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const MAX_ACTIVITY_DAYS = 31;

/** Compact sticky for listings; Claude asks get_sticky for the full record. */
function brief(s: StickyDto, threshold: number) {
  return {
    id: s.id,
    summary: s.summary,
    quadrant: quadrantOf(s.urgency, s.importance, threshold),
    urgency: s.urgency,
    importance: s.importance,
    project: s.project,
    deadline: s.deadline,
    focusDate: s.focusDate,
    status: s.status,
    completedAt: s.completedAt,
    sourceCount: s.sourceCount,
    detailsPreview: s.details.length > 200 ? `${s.details.slice(0, 200)}…` : s.details,
    createdAt: s.createdAt,
    lastTouchedAt: s.lastTouchedAt,
  };
}

function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 1) }] };
}

function failure(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Runs a tool body, turning domain errors into tool errors Claude can read and act on. */
function run(fn: () => unknown): CallToolResult {
  try {
    return json(fn());
  } catch (err) {
    if (err instanceof DomainError) return failure(err.message);
    throw err;
  }
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function createMcpServer(db: Db, userId = DEFAULT_USER_ID): McpServer {
  const server = new McpServer({ name: "dwhite", version: "0.1.0" }, { instructions: SERVER_INSTRUCTIONS });
  const today = () => localDate(new Date(), getTimeZone(db, userId));

  server.registerTool(
    "get_context",
    {
      title: "Get Dwhite context",
      description:
        "Call first. Returns the user's About me (role, projects, goals, important people), the current date and time zone, the urgency/importance scoring rules, board counts per quadrant and planning settings.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      run(() => {
        const profile = getProfile(db, userId);
        const timezone = getTimeZone(db, userId);
        const threshold = getThreshold(db, userId);
        const open = listStickies(db, userId, { status: "open", limit: 10_000 });
        const counts = Object.fromEntries(QUADRANT_IDS.map((q) => [q, 0])) as Record<Quadrant, number>;
        for (const s of open) counts[quadrantOf(s.urgency, s.importance, threshold)]++;
        const todayLocal = localDate(new Date(), timezone);
        return {
          now: new Date().toISOString(),
          today: todayLocal,
          timezone,
          timezoneNote: profile.timezone ? undefined : "The user hasn't opened Dwhite yet to report a time zone; dates are in UTC.",
          userName: profile.name,
          setupNote: profile.setupComplete
            ? undefined
            : "This is a new Dwhite instance: the user hasn't finished its welcome screen. Before scanning, offer to help write their About me (role, current projects and goals, people whose requests matter, working hours) by asking a few questions, then give them the text to paste into Dwhite's welcome screen or About me page. Dwhite can't save it for them through these tools.",
          aboutMe: profile.aboutMe || "(The user hasn't written an About me yet. Ask about their role and priorities if it matters.)",
          scoring: {
            scale: "Urgency and importance are each 1 (lowest) to 5 (highest).",
            threshold,
            rule: `A score >= ${threshold} is high. High urgency + high importance = Do; important only = Schedule; urgent only = Delegate; neither = Eliminate/defer.`,
            quadrants: QUADRANTS.map((q) => ({ id: q.id, number: q.number, label: q.label, meaning: q.description })),
          },
          board: {
            openTotal: open.length,
            openByQuadrant: counts,
            focusToday: open.filter((s) => s.focusDate === todayLocal).length,
          },
          settings: {
            focusLimit: profile.focusLimit,
            neglectedDays: profile.neglectedDays,
            firstScanLookbackDays: profile.firstScanLookbackDays,
          },
          lastScans: getScanState(db, userId),
          pendingProposals: pendingCount(db, userId),
          answeredQuestions: takeAnsweredQuestions(db, userId),
        };
      }),
  );

  server.registerTool(
    "list_stickies",
    {
      title: "List stickies",
      description:
        "Lists stickies, most important first. Defaults to open stickies. Filter by quadrant, project, today's focus, upcoming deadlines or neglect.",
      inputSchema: {
        status: z.enum(["open", "done"]).optional().describe("Default open."),
        quadrant: z.enum(QUADRANT_IDS).optional(),
        project: z.string().max(60).optional().describe("Exact project name."),
        focus: z.union([z.literal("today"), isoDay]).optional().describe('"today" or a YYYY-MM-DD date: stickies marked as focus for that day.'),
        deadlineWithinDays: z.number().int().min(0).max(365).optional().describe("Only stickies with a deadline within this many days (0 = today or overdue)."),
        untouchedDays: z.number().int().min(1).max(365).optional().describe("Only stickies not changed for at least this many days."),
        limit: z.number().int().min(1).max(200).optional().describe("Default 100."),
      },
      annotations: readOnly,
    },
    (args) =>
      run(() => {
        const threshold = getThreshold(db, userId);
        const day = today();
        const rows = listStickies(db, userId, {
          status: args.status,
          quadrant: args.quadrant,
          project: args.project,
          focusDate: args.focus === "today" ? day : args.focus,
          deadlineBefore: args.deadlineWithinDays !== undefined ? addDays(day, args.deadlineWithinDays) : undefined,
          untouchedSince:
            args.untouchedDays !== undefined ? new Date(Date.now() - args.untouchedDays * 86_400_000).toISOString() : undefined,
          limit: args.limit ?? 100,
        });
        return { count: rows.length, stickies: rows.map((s) => brief(s, threshold)) };
      }),
  );

  server.registerTool(
    "get_sticky",
    {
      title: "Get sticky",
      description: "Full record of one sticky: details, source links, AI rationale and recent history.",
      inputSchema: { id: z.number().int().positive() },
      annotations: readOnly,
    },
    ({ id }) =>
      run(() => {
        const d = getStickyDetail(db, userId, id);
        const threshold = getThreshold(db, userId);
        return {
          ...brief(d.sticky, threshold),
          detailsPreview: undefined,
          details: d.sticky.details,
          aiRationale: d.aiRationale,
          sources: d.sources,
          history: d.activity.slice(0, 20).map((a) => ({ type: a.type, at: a.at, origin: a.origin, data: a.data })),
        };
      }),
  );

  server.registerTool(
    "search_stickies",
    {
      title: "Search stickies",
      description:
        "Full-text search over summary, details, project and source link titles (word prefixes match). Use before suggesting a new sticky to avoid duplicates.",
      inputSchema: {
        query: z.string().min(1).max(200),
        status: z.enum(["open", "done", "all"]).optional().describe("Default all."),
        limit: z.number().int().min(1).max(50).optional().describe("Default 10."),
      },
      annotations: readOnly,
    },
    ({ query, status, limit }) =>
      run(() => {
        const threshold = getThreshold(db, userId);
        const hits = searchStickies(db, userId, query, status ?? "all", limit ?? 10);
        return {
          count: hits.length,
          results: hits.map((h) => ({ ...brief(h.sticky, threshold), match: h.snippet?.replace(/\[\[|\]\]/g, "") ?? null })),
        };
      }),
  );

  server.registerTool(
    "get_activity",
    {
      title: "Get activity",
      description:
        "What was recorded in Dwhite on the given local day(s), grouped by sticky: created, edited, rescored/moved, completed (with the closing comment), reopened, deleted, links added. Use for day summaries; this is the reliable record (activity in other tools is not included).",
      inputSchema: {
        from: isoDay.optional().describe("First local day, default today."),
        to: isoDay.optional().describe("Last local day (inclusive), default same as from."),
      },
      annotations: readOnly,
    },
    ({ from, to }) => {
      const timezone = getTimeZone(db, userId);
      const first = from ?? localDate(new Date(), timezone);
      const last = to ?? first;
      if (last < first) return failure("`to` must not be before `from`.");
      if (addDays(first, MAX_ACTIVITY_DAYS - 1) < last) return failure(`At most ${MAX_ACTIVITY_DAYS} days per request.`);
      return run(() => {
        const range = localDayRange(first, last, timezone);
        const stickies = getActivity(db, userId, range.start, range.end);
        return { from: first, to: last, timezone, stickyCount: stickies.length, stickies };
      });
    },
  );

  const sourceLookup = z.object({
    source: z.enum(SCANNABLE_SOURCES),
    url: z.string().optional(),
    externalId: z.string().optional(),
    title: z.string().optional().describe("For tl;dv action items: the item text."),
    excerpt: z.string().optional(),
  });

  server.registerTool(
    "find_by_source",
    {
      title: "Find stickies by source",
      description:
        "Checks whether messages/threads/issues/meetings are already on the board or in a pending proposal. Slack replies map to their thread. Call before proposing new stickies.",
      inputSchema: { sources: z.array(sourceLookup).min(1).max(50) },
      annotations: readOnly,
    },
    ({ sources }) => run(() => findBySource(db, userId, sources.map((s) => ({ ...s, title: s.title ?? "" })))),
  );

  server.registerTool(
    "submit_proposals",
    {
      title: "Submit proposals",
      description: `Proposes changes to the board for the user to review. Nothing changes until accepted.
Kinds: create (new sticky with urgency/importance 1-5, rationale and sources), update (new info via appendDetails, or new sources, deadline, project), move (rescore), merge (fold a duplicate into a sticky), complete (evidence the work is done; closing always records a comment: the user's own words in comment, else the rationale), set_focus (the day's top stickies, max focusLimit), question (when context is missing).
Each proposal is validated on its own; failures are reported per index. Older pending proposals citing the same source are superseded.`,
      inputSchema: {
        batch: batchInput,
        proposals: z.array(proposalInput).min(1).max(50),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ batch, proposals }) => run(() => submitProposals(db, userId, batch, proposals)),
  );

  server.registerTool(
    "list_proposals",
    {
      title: "List proposals",
      description: "Proposals awaiting review (pending or stale), grouped by batch. Use status to see decided ones.",
      inputSchema: {
        status: z.enum(["open", "accepted", "rejected", "all"]).optional().describe("open = pending + stale (default)."),
        batchId: z.number().int().positive().optional(),
      },
      annotations: readOnly,
    },
    ({ status, batchId }) =>
      run(() => {
        const byStatus = {
          open: ["pending", "stale"],
          accepted: ["accepted"],
          rejected: ["rejected", "superseded"],
          all: ["pending", "stale", "accepted", "rejected", "superseded"],
        } as const;
        return listProposals(db, userId, { statuses: [...byStatus[status ?? "open"]], batchId });
      }),
  );

  server.registerTool(
    "apply_proposals",
    {
      title: "Apply proposals",
      description:
        "Accepts proposals the user EXPLICITLY approved in this conversation, optionally with their edits (e.g. a different quadrant via urgency/importance). Questions are accepted by giving edits.answer. A stale proposal (its sticky changed since) needs force: true after the user confirms.",
      inputSchema: {
        items: z
          .array(
            z.object({
              id: z.number().int().positive(),
              edits: proposalEdits.optional(),
              force: z.boolean().optional(),
            }),
          )
          .min(1)
          .max(50),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ items }) =>
      run(() => ({
        results: items.map((i) => acceptProposal(db, userId, i.id, { edits: i.edits, force: i.force, via: "chat" })),
      })),
  );

  server.registerTool(
    "reject_proposals",
    {
      title: "Reject proposals",
      description: "Rejects proposals the user declined, with an optional reason.",
      inputSchema: {
        ids: z.array(z.number().int().positive()).min(1).max(50),
        reason: z.string().max(500).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ ids, reason }) => run(() => ({ results: ids.map((id) => rejectProposal(db, userId, id, { reason, via: "chat" })) })),
  );

  server.registerTool(
    "get_today",
    {
      title: "Get today",
      description:
        "The user's day at a glance: today's focus stickies (done or not), deadlines within 3 days or overdue, neglected stickies, pending proposals and the latest previous daily review.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      run(() => {
        const t = getToday(db, userId);
        const threshold = getThreshold(db, userId);
        return {
          ...t,
          focus: t.focus.map((s) => brief(s, threshold)),
          deadlines: t.deadlines.map((s) => brief(s, threshold)),
          neglected: t.neglected.map((s) => brief(s, threshold)),
        };
      }),
  );

  server.registerTool(
    "save_daily_review",
    {
      title: "Save daily review",
      description:
        "Saves the end-of-day summary (Markdown) for a local day, replacing an earlier one for the same day. It does not change the board; tomorrow's focus is a set_focus proposal.",
      inputSchema: {
        date: isoDay.optional().describe("Local day, default today."),
        summaryMarkdown: z.string().min(1).max(MAX_REVIEW_LENGTH),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ date, summaryMarkdown }) => run(() => saveDailyReview(db, userId, date ?? today(), summaryMarkdown)),
  );

  server.registerPrompt(
    "review_today",
    { title: "Dwhite: review today", description: "Morning check of today's priorities and focus." },
    () => ({ messages: [{ role: "user", content: { type: "text", text: buildReviewTodayPrompt() } }] }),
  );

  server.registerPrompt(
    "end_of_day",
    {
      title: "Dwhite: end of day",
      description: "Summarize the day and propose tomorrow's focus.",
      argsSchema: {
        sources: z.string().optional().describe("Tools to check for activity outside Dwhite, e.g. slack,youtrack. Default: none."),
      },
    },
    (args) => {
      const parsed = scanPromptQuery.safeParse({ sources: args.sources });
      return {
        messages: [
          { role: "user", content: { type: "text", text: buildEndOfDayPrompt({ sources: parsed.success ? parsed.data.sources : undefined }) } },
        ],
      };
    },
  );

  server.registerPrompt(
    "scan",
    {
      title: "Dwhite: what's new",
      description: "Scan connected tools for new tasks since the last scan and propose them to Dwhite.",
      argsSchema: {
        sources: z
          .string()
          .optional()
          .describe("Comma-separated: slack, tldv, youtrack, gmail, gcal. Default: your Dwhite scan sources."),
        project: z.string().optional().describe("Only items for this project."),
      },
    },
    (args) => {
      const parsed = scanPromptQuery.safeParse(args);
      const opts = parsed.success ? parsed.data : {};
      return {
        messages: [{ role: "user", content: { type: "text", text: buildScanPrompt(db, userId, opts) } }],
      };
    },
  );

  server.registerPrompt(
    "add_info",
    {
      title: "Dwhite: add this",
      description: "Turn pasted text (a message, notes, an email) into Dwhite proposals.",
      argsSchema: { text: z.string().describe("The information to add.") },
    },
    ({ text }) => ({
      messages: [{ role: "user", content: { type: "text", text: buildAddInfoPrompt(text) } }],
    }),
  );

  return server;
}
