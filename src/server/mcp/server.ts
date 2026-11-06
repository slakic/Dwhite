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
import type { StickyDto } from "../../shared/api.js";
import { QUADRANTS, quadrantOf, type Quadrant } from "../../shared/board.js";

export const SERVER_INSTRUCTIONS = `Dwhite is the user's personal Eisenhower task board ("stickies" in four quadrants: 1 Do, 2 Schedule, 3 Delegate, 4 Eliminate/defer).
- Call get_context first in every Dwhite workflow: it has the user's "About me" (role, projects, goals, who matters), today's date in their time zone, and the scoring rules.
- Urgency and importance are each scored 1-5; a score at or above the threshold (usually 4) counts as high and decides the quadrant.
- Before suggesting a new task, check it isn't already on the board with search_stickies.
- Dwhite never writes to external tools. Never send messages, edit issues, change emails or create events in other connectors as part of a Dwhite workflow.
- This version is read-only: tools that propose changes arrive in a later version. Describe suggested changes to the user in chat instead.`;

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
        "What was recorded in Dwhite on the given local day(s), grouped by sticky: created, edited, rescored/moved, completed, reopened, deleted, links added. Use for day summaries; this is the reliable record (activity in other tools is not included).",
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

  return server;
}
