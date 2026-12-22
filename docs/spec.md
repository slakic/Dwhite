# Dwhite — Product Specification

Status: draft for review · Date: 2026-11-06 · Owner: Slobodan Lakić

Legend used throughout these docs:
- **[Confirmed]** — decided by you during discovery.
- **[Proposed]** — my recommended default; change it if it feels wrong.
- **[Later]** — future possibility, explicitly out of the first version.

---

## 1. Problem

Work commitments are scattered across Slack threads, meetings (tl;dv), YouTrack, email and calendar. Some are never written down, so they get forgotten. Even the ones that are tracked compete with each other, and there is no single place to decide *what to do next* or to close the day deliberately.

## 2. Target user

- **[Confirmed]** One user (you), a knowledge worker using work accounts in Slack, Gmail, Google Calendar, YouTrack and tl;dv.
- **[Confirmed]** Your employer has no restriction on sending this content to Claude.
- **[Later]** Other users. The design keeps a `user_id` on all data and a clean auth boundary, but no team features.

## 3. Core idea

Dwhite is a **visual Eisenhower board plus a proposal inbox**. It does not hold credentials for your work tools and does not run its own AI.

- **Claude Desktop is the brain.** It already has connectors to your tools. You prompt it ("scan Slack for new tasks", "plan tomorrow"); it reads your tools, reasons, and talks to Dwhite through Dwhite's MCP server.
- **Dwhite is the memory and the decision surface.** It stores stickies, their sources, your "About me" context, and every proposal Claude makes. You review proposals in Dwhite or approve them in the chat.
- **Nothing is written back to external tools.** Dwhite's actions concern Dwhite stickies only.

Why this shape: it avoids building five OAuth integrations (Gmail alone requires Google's restricted-scope security review for a non-testing app), keeps AI usage inside your Claude subscription instead of a separate API bill, and keeps Dwhite small enough for a hobby project.

## 4. Core experience

### 4.1 Canvas
- **[Confirmed]** One canvas, built with React Flow, divided into four labeled areas:

  |                | Urgent | Not urgent |
  |---|---|---|
  | **Important**     | 1 · Do | 2 · Schedule |
  | **Not important** | 3 · Delegate | 4 · Eliminate / defer |

- **[Confirmed]** Free positioning of stickies inside a quadrant; position has no meaning beyond your arrangement.
- **[Confirmed]** Urgency and importance are each a **1–5 score**.
- **[Proposed]** Quadrant mapping: a score of **4–5 is "high"**, **1–3 is "low"**. AI scores tend to cluster around 3; treating 3 as low keeps "Do" from bloating. The threshold is one constant in code.
- **[Proposed]** Dragging a sticky across a quadrant boundary changes the scores: crossing into "urgent" sets urgency to 4 (if it was ≤3); crossing out sets it to 3 (if it was ≥4). Same for importance. Changing a score in the detail panel moves the sticky into the matching quadrant.
- **[Confirmed]** Designed for ~50 open stickies. **[Proposed]** A project filter that dims non-matching stickies.

### 4.2 Sticky
Visible on the canvas (kept minimal):
- One-line summary (≤ 80 characters).
- Small badges only when relevant: deadline (e.g. "Fri"), project tag, "Today's focus" marker, source icon(s).

Detail panel (opens on click), all fields optional except summary:
- Summary and longer details (Markdown).
- Urgency 1–5, importance 1–5.
- Deadline, project.
- Source links (one or many), each with source type and title.
- AI rationale for the suggested scores (read-only text, kept from the accepted proposal).
- History (created, moved, rescored, completed).
- Actions: mark done, set/unset today's focus, delete.

### 4.3 Completion and archive
- **[Confirmed]** The only outcome is **Done**. Done stickies leave the canvas and go to the archive.
- **[Confirmed]** Closing a sticky requires a comment, kept in its history. For an accepted `complete` proposal it is the user's comment, or Claude's evidence if they leave it as is. Merging and deleting need no comment.
- **[Proposed]** "Eliminate" is handled by marking a task done (with the closing comment "eliminated") or by deleting it. Delete is permanent and asks for confirmation; it exists for mistakes and noise.
- Archive is a searchable list (full-text over summary, details, project, source titles), filterable by completion date and project. Archived stickies can be reopened.

### 4.4 Proposal inbox and review
- **[Confirmed]** Every AI change is a **proposal** until you accept it.
- **[Confirmed]** Review happens in two places:
  1. **Dwhite inbox panel** beside the canvas, with a **faded preview** on the canvas (ghost sticky at the proposed spot; dashed arrow for proposed moves).
  2. **In the Claude chat**: Claude lists proposals, you say "apply 1, 3, 4", Claude calls `apply_proposals`. Same records, same history.
- Proposal kinds: create sticky, update sticky (fields, new source link), move/rescore, merge two stickies (the absorbed sticky is hidden as "merged", not counted as done), suggest completion (when work appears finished elsewhere — never auto-applied), mark focus for a day, clarifying question.
- Each proposal shows: what changes, why (rationale), source links, and duplicate warnings.
- Actions per proposal: **Accept**, **Edit then accept**, **Reject**. Bulk accept/reject for a batch.

### 4.5 "About me" context
- **[Confirmed]** One editable free-text page: role, responsibilities, current projects and goals, people whose requests carry weight, working hours. Claude reads it on every scan and review to judge importance.

### 4.6 Daily rhythm
- **Morning (in Dwhite, no AI needed):** a "Today" strip shows today's focus stickies (up to **5**, **[Confirmed]** 3–5), deadlines within 3 days, stickies untouched for 14+ days, and the inbox count.
- **During the day:** prompt Claude to bring things in; review proposals; drag, rescore, complete manually.
- **End of day (in Claude):** "summarize my day and plan tomorrow". Claude reads Dwhite's activity log (plus optionally your tools), writes the summary, and proposes tomorrow's focus set. Accepting it sets the focus shown next morning.

**[Proposed] answer to your open assumption** ("reviews available both in Dwhite and in Claude"): *deterministic* reviews (today's focus, deadlines, neglected items, archive) live in Dwhite and need no AI. *AI* reviews (prioritization advice, day summary, tomorrow's plan) happen in Claude on request, and their output lands in Dwhite as proposals and a saved daily review. Dwhite does not have its own chat.

### 4.7 What a day summary can honestly report
The summary is split into two labeled parts:
1. **Recorded in Dwhite** (reliable): stickies completed, created, rescored, moved, focus items done/not done. Comes from Dwhite's activity log.
2. **Seen in your tools** (inferred, only if you ask Claude to look): e.g. "you replied in the #release thread", "YouTrack DEV-123 moved to Done". Claude marks these as inferred and may suggest completing matching stickies as proposals. It never assumes a task is done because something happened elsewhere.

## 5. Functional requirements (first version = Phases 1–4 of the roadmap)

| ID | Requirement |
|---|---|
| F1 | Create a sticky manually by double-clicking a quadrant or via a "+ Sticky" button; summary is the only required field. |
| F2 | Drag stickies freely; position persists across reloads. Crossing a quadrant boundary updates scores per §4.1. |
| F3 | Edit all sticky fields in a detail panel; changing scores moves the sticky to the matching quadrant. |
| F4 | Mark done (a closing comment is required and kept in the history), reopen, delete (with confirmation). |
| F5 | Archive list with full-text search and date/project filters. |
| F6 | Today strip: focus items, deadlines ≤3 days, neglected ≥14 days, inbox count. |
| F7 | "About me" page, editable in Dwhite, readable by Claude via MCP. |
| F8 | MCP server exposing read tools (context, stickies, search, activity) and proposal tools (submit, apply, reject). No tool modifies stickies without a proposal. |
| F9 | Proposal inbox with faded canvas preview; accept, edit-and-accept, reject; bulk actions per batch. |
| F10 | Source references stored per sticky; a source already linked to a sticky is flagged on any new proposal that cites it. |
| F11 | Scan bookkeeping: Dwhite records the last scan time per source and offers it to Claude as a starting point. |
| F12 | "What's new" button that copies a ready-made scan prompt (with the per-source last-scan times) to the clipboard for pasting into Claude Desktop. |
| F13 | Daily review: activity log for a date range; saving a day summary; focus proposals for tomorrow. |
| F14 | Every change (manual or via proposal) is written to an activity log with timestamp and origin (manual / proposal). |
| F15 | Timeline: each sticky as a bar from created to done or merged (open ones run to today), for a chosen range, with or without archived ones, grouped by quadrant or project. |

## 6. Boundaries (what Dwhite will not do)

- Will not send messages, edit issues, change emails, create events or otherwise write to external tools. **[Confirmed]**
- Will not scan in the background or on a schedule. Scans happen only when you prompt (or, later, press the button). **[Confirmed]**
- Will not hold credentials for Slack, Gmail, Calendar, YouTrack or tl;dv in the first version. Claude's connectors do the reading.
- Will not run its own AI or call the Anthropic API in the first version.
- Will not store full copies of messages or transcripts — only summaries, short excerpts the AI chose as evidence, and permalinks.
- Has no in-app chat.

Note on the write-back boundary: Dwhite can guarantee *it* never writes to your tools. It cannot technically stop Claude Desktop from using a connector's write tools (the Slack connector includes `send_message`). Mitigations: the MCP server's instructions and prompt templates forbid it, and you set those connector write tools to "needs approval" or off in Claude Desktop (see implementation plan, external setup).

## 7. Acceptance criteria (first version)

1. Creating a sticky takes ≤ 2 interactions plus typing the summary.
2. With 50 open stickies, dragging stays smooth (no visible lag) and the full board loads in under 1 second locally.
3. Reloading the page or restarting the container loses nothing (positions, scores, proposals, archive).
4. Archive search returns a done sticky by any word in its summary, details, project or source title.
5. From Claude Desktop, the prompt "scan Slack for new tasks since my last scan" produces a batch of proposals visible in Dwhite's inbox, each with at least one source link and a rationale.
6. Running the same scan twice in a row creates no new sticky for a thread that is already linked; the second run either proposes nothing for it or proposes an *update* to the existing sticky.
7. No sticky is created or changed by Claude unless a proposal was accepted (in Dwhite or by explicit approval in chat). Verified by the activity log: every AI-originated change references a proposal ID.
8. "Summarize my day" returns a summary whose "Recorded in Dwhite" part matches the activity log exactly, and whose inferred part is labeled as inferred.
9. Accepting tomorrow's focus proposal shows those stickies (max 5) in the Today strip the next morning.
10. Dwhite makes no network calls to Slack, Google, YouTrack or tl;dv (verifiable: no credentials for them exist in config).

## 8. Later capabilities [Later]

- One-click "What's new" that runs the scan headlessly via Claude Code with your subscription (roadmap Phase 7).
- tl;dv, YouTrack, Gmail, Google Calendar scanning (via Claude's connectors; each mainly needs prompt templates and source-ID rules, not new integration code).
- Deployment outside your machine, real authentication, remote MCP connector.
- Multiple users.
- A direct Slack API integration, only if the connector proves too limited.
