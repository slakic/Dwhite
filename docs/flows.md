# Dwhite — User Flows

Companion to [spec.md](spec.md). "Claude" means Claude Desktop with Dwhite's MCP server and your connectors enabled.

---

## 1. Manual sticky creation

1. You double-click empty space in a quadrant (or press **+ Sticky**, which places it in "Do").
2. An inline editor opens on a new sticky at that spot. Scores default to the quadrant's representative values (high side = 4, low side = 2).
3. You type the summary and press Enter. Sticky is saved.
4. Optional: click it to open the detail panel and add deadline, project, source link, details.

Result: sticky on canvas; activity log entry `created (manual)`.

## 2. Scanning selected or all tools (prompt-initiated)

1. **Start:** either
   - type into Claude: "Scan Slack and tl;dv for new tasks", or
   - press **What's new** in Dwhite → the prompt (including last-scan times per source) is copied → paste into Claude.
2. Claude calls `get_context` → receives About me, today's date, scoring rules, per-source last-scan times, open sticky count.
3. Claude reads each requested source with its connector, starting from the last-scan time (first scan: last 7 days).
4. For each candidate item Claude:
   - calls `find_by_source` with the item's source IDs → learns if it's already linked to a sticky;
   - if not linked, calls `search_stickies` with key terms → checks for the same task under a different source;
   - decides: **new sticky**, **update existing**, **skip** (already captured, nothing new), or **question** (not enough context).
5. Claude calls `submit_proposals` once per scan with the whole batch and the sources/time window it actually covered.
6. Dwhite stores the batch, flags any proposal that cites an already-linked source, updates per-source last-scan times, and shows the inbox badge.
7. Claude replies in chat with a numbered list of proposals and the question: "Apply any of these here, or review in Dwhite?"

Scan only some sources: just name them in the prompt. Scope to a project: "…related to project Atlas" — Claude filters, and the batch is labeled with that scope.

## 3. Reviewing and applying proposals

**In Dwhite:**
1. Inbox panel lists pending proposals grouped by batch (newest first), each showing kind, summary, quadrant, rationale, source links, warnings.
2. Hovering or selecting a proposal shows its faded preview on the canvas (ghost sticky, or dashed arrow from current to proposed position).
3. Per proposal: **Accept** · **Edit** (opens the same form as the detail panel, prefilled) then accept · **Reject**.
   A `complete` proposal shows its closing comment, filled with Claude's evidence, to keep or rewrite; it can't be empty.
4. Per batch: **Accept all** (skips questions, `complete` proposals and ones with warnings) · **Reject all**.
5. Accepting applies the change in one transaction and logs `origin = proposal #id`.

**In Claude chat:**
1. You say "apply 1, 2 and 4, but put 2 under Schedule".
2. Claude calls `apply_proposals` with IDs and edits (Claude Desktop asks you to allow the tool call unless you've set it to always allow).
3. The remaining proposals stay pending in Dwhite's inbox.

Stale proposals: if the target sticky changed or was completed after a proposal was created, the proposal is marked **stale** and shows a diff; you can still accept or reject.

## 4. Reprioritizing manually

- **Drag** a sticky. Within a quadrant: position only. Across a boundary: scores adjust (spec §4.1) and the log records `rescored`.
- **Rescore** in the detail panel: the sticky jumps to the matching quadrant, placed near the nearest free spot.
- Your manual changes always win; a later AI proposal to move it back shows as a normal proposal you can reject.

## 5. Completing and finding archived tasks

1. Click the check on a sticky (or **Mark done** in its panel). Write the closing comment it asks for (required). The sticky leaves the board; the log records `completed` with the comment, shown in the sticky's history.
2. Open **Archive** → search box (full text) + filters (completed between, project).
3. Open an archived item to read it; **Reopen** puts it back on the canvas at its last position.
4. Open **Timeline** to see how long stickies took: one bar per sticky from created to done, with a gap where it was closed and reopened. Range, show archived, group by quadrant or project. It shows progression only, so deadlines are left out.

## 6. Morning priority review

1. Open Dwhite. The Today strip shows:
   - Today's focus (set by last evening's accepted plan), with done/not done state.
   - Deadlines today to +3 days.
   - Neglected: open stickies untouched for 14+ days.
   - Inbox: N pending proposals.
2. Focus stickies are highlighted on the canvas.
3. Optional AI pass in Claude: "Review my priorities for today" → Claude reads Dwhite (and optionally calendar) and proposes rescoring or focus changes as proposals.

## 7. End-of-day summary and tomorrow planning

1. In Claude: "Summarize my day and suggest tomorrow's top priorities" (also a saved prompt template in Dwhite).
2. Claude calls `get_activity` for today and `list_stickies` for open items; optionally scans tools for inferred activity.
3. Claude writes the summary in two labeled parts: **Recorded in Dwhite** and **Seen in your tools (inferred)**.
4. Claude calls `submit_proposals` with:
   - one `set_focus` proposal for tomorrow (≤5 stickies, considering calendar load if available),
   - optional `complete` suggestions for stickies whose work appears done elsewhere (never auto-applied),
   - optional rescoring proposals for approaching deadlines.
5. Claude calls `save_daily_review` with the summary text.
6. You accept the focus proposal (chat or Dwhite). Next morning's Today strip shows it.

## 8. Edge cases

### Duplicates
- **Same source scanned again:** `find_by_source` returns the linked sticky; Claude should skip or propose an update. If Claude still proposes a create, Dwhite flags it "source already linked to sticky #42" and **Accept all** skips it.
- **Same task from different tools** (Slack thread + tl;dv action item): Claude proposes an `update` adding the new source link to the existing sticky, or a `merge` if two stickies already exist. Merge keeps the target sticky, unions source links, appends details, and archives the other as merged (not counted as done).
- **Two pending proposals for the same source:** the newer one supersedes the older; the older is marked superseded.

### Missing context
- Claude submits a `question` proposal ("Is 'the migration' the Atlas DB migration or the CRM one?") instead of guessing. It appears in the inbox with a text answer field. Your answer is returned to Claude by `get_context` on the next run and the question is closed.
- A create proposal without a deadline or project is fine; those fields stay empty.

### Unavailable integrations
- Connector missing, disconnected or erroring: Claude reports it in chat and in the batch's `sources_scanned` record (status `failed` with the reason). Dwhite does **not** advance that source's last-scan time, so the next scan covers the gap.
- Dwhite's MCP server unreachable (container stopped): Claude Desktop shows the server as failed; nothing is lost; start the container and retry.

### Failed requests
- `submit_proposals` validates the whole batch; invalid items are rejected with a per-item error message so Claude can fix and resubmit, while valid items are stored.
- `apply_proposals` applies each proposal in its own transaction; partial success is reported per ID.
- A scan cut short (usage limit, chat ended) leaves no partial last-scan update unless `submit_proposals` was called.
