import type { Queryable } from "../db/client.js";
import type { ScanTarget } from "../shared/api.js";
import { getProfile, getTimeZone } from "./profile.js";
import { getScanState } from "./proposals.js";

export const SOURCE_NAMES: Record<ScanTarget, string> = {
  slack: "Slack",
  tldv: "tl;dv",
  youtrack: "YouTrack",
  gmail: "Gmail",
  gcal: "Google Calendar",
};

/** What to look for in each tool. Kept short: Claude also has Dwhite's server instructions. */
const WHAT_TO_READ: Record<ScanTarget, string> = {
  slack:
    "messages that mention me, my DMs and group DMs, and threads I took part in. Search with a date filter, read the whole thread before deciding, and link the thread permalink (Dwhite matches replies to their thread).",
  tldv: "meetings I attended. Take action items assigned to me or that I agreed to; link the meeting and put the action item's wording in the source excerpt.",
  youtrack: "issues assigned to me or where I am mentioned, updated since then. Use the issue id (e.g. DEV-123) as the source externalId.",
  gmail:
    "threads where someone asks me for something or I promised something. Ignore newsletters, notifications and automated mail.",
  gcal: "my events from today through the next 5 working days, to judge how much time I have. Only propose a task when an event clearly needs preparation.",
};

function formatInZone(iso: string, timeZone: string): string {
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
  return `${local} ${timeZone} (${iso.slice(0, 19)}Z)`;
}

export interface ScanPromptOptions {
  sources?: ScanTarget[];
  project?: string;
  now?: Date;
}

/**
 * The text behind "What's new" and the MCP `scan` prompt: which sources to read, from when,
 * and the steps that keep scans duplicate-free and read-only.
 */
export function buildScanPrompt(db: Queryable, userId: number, opts: ScanPromptOptions = {}): string {
  const profile = getProfile(db, userId);
  const timeZone = getTimeZone(db, userId);
  const state = getScanState(db, userId);
  const now = opts.now ?? new Date();
  const sources = opts.sources?.length ? opts.sources : profile.scanSources;
  const lookbackStart = new Date(now.getTime() - profile.firstScanLookbackDays * 86_400_000).toISOString();

  const sourceLines = sources.map((s) => {
    const last = state[s]?.lastScannedTo;
    const since = last
      ? `since my last scan, ${formatInZone(last, timeZone)}`
      : `since ${formatInZone(lookbackStart, timeZone)} (first scan: last ${profile.firstScanLookbackDays} days)`;
    return `- ${SOURCE_NAMES[s]}, ${since}: ${WHAT_TO_READ[s]}`;
  });

  const scope = opts.project
    ? `\nOnly consider items related to the project "${opts.project}"; set project "${opts.project}" on new stickies.\n`
    : "";

  return `Check my tools for what's new and propose changes to my Dwhite board.

Read:
${sourceLines.join("\n")}
${scope}
Steps:
1. Call Dwhite get_context first (my About me, today's date, scoring rules, answered questions).
2. Collect candidates: requests to me, commitments I made, decisions that need my follow-up, deadlines that moved. Skip FYIs and things already resolved in the thread.
3. For each candidate, call find_by_source with its link, then search_stickies with its key words.
   - Already on the board and nothing new: skip it.
   - Already on the board with new information or a new link: propose an "update" (use appendDetails).
   - Done according to the source: propose "complete" with the evidence.
   - Two stickies are the same task: propose a "merge".
   - Unclear who owns it or what it refers to: propose a "question" instead of guessing.
   - Otherwise propose "create": summary under 80 characters starting with a verb, urgency and importance 1-5 from my About me and any deadline, a one-sentence rationale, and the source link.
4. Submit everything in ONE submit_proposals call. In sourcesScanned list every source above with the period you actually read (from/to), status "ok", "partial" or "failed" (with the error, e.g. connector not available), so failed sources are retried next time.
5. Reply with a short numbered list of the proposals. Apply only the ones I explicitly approve in this chat; I can also review them in Dwhite's inbox.

This is read-only for my tools: never send, post, react, edit, schedule or create anything in Slack or any other connector.`;
}

/** The MCP `add_info` prompt: turn pasted text into proposals. */
export function buildAddInfoPrompt(text: string): string {
  return `Add this to Dwhite and suggest where it belongs.

"""
${text}
"""

Call Dwhite get_context first. Check search_stickies (and find_by_source if there is a link) so you don't duplicate a sticky: propose an "update" if it adds to an existing one. Otherwise propose a "create" with a summary under 80 characters, urgency and importance 1-5 based on my About me, a one-sentence rationale and any deadline or project you can see. If it contains several tasks, propose each one. Ask a "question" proposal if something important is unclear. Submit in one submit_proposals call, show me a numbered list, and apply only what I approve.`;
}
