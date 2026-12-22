import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { and, eq } from "drizzle-orm";
import { openDb, DEFAULT_USER_ID as U, type Db } from "../src/db/client.js";
import { activity, proposals, sourceRefs } from "../src/db/schema.js";
import {
  acceptProposal,
  findBySource,
  getScanState,
  listProposals,
  rejectProposal,
  submitProposals,
} from "../src/domain/proposals.js";
import { slackKeyFromUrl, sourceKeyFor, textFingerprint } from "../src/domain/sources.js";
import {
  createSticky,
  getBoard,
  getStickyDetail,
  peekSticky,
  searchStickies,
  updateSticky,
} from "../src/domain/stickies.js";
import { createMcpServer } from "../src/server/mcp/server.js";
import { createApp } from "../src/server/app.js";
import { QUADRANT_WIDTH, quadrantAtSticky } from "../src/shared/board.js";
import type { ProposalInput, SourceRefInput } from "../src/shared/proposals.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.$client.close());

const slack = (p: string, title = "Thread"): SourceRefInput => ({
  source: "slack",
  url: `https://acme.slack.com/archives/C0RELEASE/${p}`,
  title,
});
const THREAD = "p1730812345123456";

function submit(...items: ProposalInput[]) {
  return submitProposals(db, U, { origin: "chat" }, items);
}
function submitOne(item: ProposalInput): number {
  const r = submit(item).results[0]!;
  if (!r.id) throw new Error(r.error);
  return r.id;
}
const accept = (id: number, extra: { edits?: Record<string, unknown>; force?: boolean } = {}) =>
  acceptProposal(db, U, id, { ...extra, via: "app" });
const manual = (summary: string, x = 100, y = 100) => createSticky(db, U, { summary, x, y });
const createP = (summary: string, extra: Partial<Extract<ProposalInput, { kind: "create" }>> = {}): ProposalInput => ({
  kind: "create",
  summary,
  urgency: 4,
  importance: 4,
  rationale: "Ana asked for it by Friday",
  sources: [slack(THREAD)],
  ...extra,
});

describe("source keys", () => {
  it("maps Slack permalinks, replies and app links to the thread root", () => {
    expect(slackKeyFromUrl(`https://acme.slack.com/archives/C0RELEASE/${THREAD}`)).toBe("slack:C0RELEASE:1730812345.123456");
    expect(
      slackKeyFromUrl("https://acme.slack.com/archives/C0RELEASE/p1730812999000100?thread_ts=1730812345.123456&cid=C0RELEASE"),
    ).toBe("slack:C0RELEASE:1730812345.123456");
    expect(slackKeyFromUrl("https://app.slack.com/client/T01/C0RELEASE/thread/C0RELEASE-1730812345.123456")).toBe(
      "slack:C0RELEASE:1730812345.123456",
    );
    expect(sourceKeyFor({ source: "slack", externalId: "C0RELEASE:1730812345.123456" })).toBe("slack:C0RELEASE:1730812345.123456");
  });

  it("normalizes YouTrack, Gmail and tl;dv sources", () => {
    expect(sourceKeyFor({ source: "youtrack", url: "https://acme.youtrack.cloud/issue/dev-42/Some-title" })).toBe("youtrack:DEV-42");
    expect(sourceKeyFor({ source: "youtrack", externalId: "DEV-42" })).toBe("youtrack:DEV-42");
    expect(sourceKeyFor({ source: "gmail", url: "https://mail.google.com/mail/u/0/#inbox/FMfcgzABC" })).toBe("gmail:FMfcgzABC");
    const a = sourceKeyFor({ source: "tldv", url: "https://tldv.io/app/meetings/m1", excerpt: "Send the deck to Ana!" });
    const b = sourceKeyFor({ source: "tldv", url: "https://tldv.io/app/meetings/m1", excerpt: "send the deck to ana" });
    expect(a).toBe(b);
    expect(a).toBe(`tldv:m1:${textFingerprint("send the deck to ana")}`);
  });
});

describe("submitting", () => {
  it("stores a batch, validates each proposal on its own and advances scan state for ok sources", () => {
    const doneId = manual("Open sticky").id;
    const res = submitProposals(
      db,
      U,
      {
        scopeNote: "Slack since Tuesday",
        sourcesScanned: [
          { source: "slack", to: "2026-11-06T10:00:00.000Z", status: "ok" },
          { source: "gmail", status: "failed", error: "connector disconnected" },
        ],
      },
      [createP("Reply to Ana"), { kind: "move", stickyId: 999, urgency: 1, importance: 1, rationale: "x" }, { kind: "move", stickyId: doneId, urgency: 5, importance: 5, rationale: "urgent now" }],
    );
    expect(res.results[0]!.id).toBeTypeOf("number");
    expect(res.results[1]!.error).toMatch(/999 not found/);
    expect(res.results[2]!.id).toBeTypeOf("number");
    expect(getScanState(db, U)).toEqual({ slack: { lastScannedTo: "2026-11-06T10:00:00.000Z", lastBatchId: res.batchId } });

    // Scan state only moves forward.
    submitProposals(db, U, { sourcesScanned: [{ source: "slack", to: "2026-11-01T00:00:00.000Z", status: "ok" }] }, [createP("Other", { sources: [] })]);
    expect(getScanState(db, U).slack!.lastScannedTo).toBe("2026-11-06T10:00:00.000Z");
  });

  it("rejects proposals targeting stickies that are not open", () => {
    const s = manual("Will be done");
    acceptProposal(db, U, submitOne({ kind: "complete", stickyId: s.id, rationale: "done" }), { via: "app" });
    const r = submit({ kind: "update", stickyId: s.id, appendDetails: "more", rationale: "x" }).results[0]!;
    expect(r.error).toMatch(/is done, not open/);
  });

  it("warns when a source is already on a sticky and supersedes older proposals for the same source", () => {
    const first = submitOne(createP("Reply to Ana"));
    const second = submit(createP("Reply to Ana about the release"));
    expect(second.results[0]!.superseded).toEqual([first]);
    expect(listProposals(db, U)[0]!.proposals.map((p) => p.id)).toEqual([second.results[0]!.id]);

    accept(second.results[0]!.id!);
    const third = submit(createP("Reply to Ana again", { sources: [slack("p1730812999000100?thread_ts=1730812345.123456")] }));
    expect(third.results[0]!.warnings?.[0]).toMatchObject({ code: "source_already_linked" });
  });
});

describe("accepting each kind", () => {
  it("create: places the sticky in its quadrant, keeps the rationale and links, logs the proposal", () => {
    const id = submitOne(createP("Plan Q1 hiring", { urgency: 2, importance: 5, project: "Atlas", deadline: "2026-12-01" }));
    const r = accept(id);
    expect(r).toMatchObject({ ok: true, status: "accepted" });
    const d = getStickyDetail(db, U, r.stickyId!);
    expect(d.sticky).toMatchObject({ summary: "Plan Q1 hiring", urgency: 2, importance: 5, project: "Atlas", deadline: "2026-12-01" });
    expect(quadrantAtSticky(d.sticky.x, d.sticky.y)).toBe("schedule");
    expect(d.aiRationale).toBe("Ana asked for it by Friday");
    expect(d.sources.map((s) => s.source)).toEqual(["slack"]);
    const log = db.select().from(activity).where(eq(activity.stickyId, r.stickyId!)).all();
    expect(log.every((a) => a.origin === "proposal" && a.proposalId === id)).toBe(true);

    // Idempotent.
    expect(accept(id)).toEqual({ id, ok: true, status: "accepted", stickyId: r.stickyId });
    expect(getBoard(db, U).stickies).toHaveLength(1);
  });

  it("create with edits uses the user's values", () => {
    const r = accept(submitOne(createP("Edit me")), { edits: { summary: "Edited", urgency: 1, importance: 1, stickyIds: [1] } });
    expect(getStickyDetail(db, U, r.stickyId!).sticky).toMatchObject({ summary: "Edited", urgency: 1, importance: 1 });
  });

  it("create is blocked when its source was linked meanwhile, unless forced", () => {
    const id = submitOne(createP("Duplicate"));
    const other = manual("Manual one");
    db.insert(sourceRefs)
      .values({ userId: U, stickyId: other.id, source: "slack", sourceKey: "slack:C0RELEASE:1730812345.123456", url: null, title: "x" })
      .run();
    const blocked = accept(id);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/already on sticky #/);
    expect(getBoard(db, U).stickies).toHaveLength(1);

    const forced = accept(id, { force: true });
    expect(forced.ok).toBe(true);
    expect(forced.notes?.[0]).toMatch(/Skipped/);
    expect(getStickyDetail(db, U, forced.stickyId!).sources).toEqual([]);
  });

  it("update: appends details and links; becomes stale if the sticky changed, force applies", () => {
    const s = manual("Release checklist");
    const id = submitOne({ kind: "update", stickyId: s.id, appendDetails: "Ana: freeze moved to Thursday", rationale: "new info", sources: [slack(THREAD)] });
    updateSticky(db, U, s.id, { details: "My own notes" });

    const stale = accept(id);
    expect(stale).toMatchObject({ ok: false, status: "stale" });
    expect(listProposals(db, U)[0]!.proposals[0]!.status).toBe("stale");

    expect(accept(id, { force: true }).ok).toBe(true);
    const d = getStickyDetail(db, U, s.id);
    expect(d.sticky.details).toBe("My own notes\n\nAna: freeze moved to Thursday");
    expect(d.sources).toHaveLength(1);
  });

  it("move: rescores into another quadrant at a free slot and records the rationale", () => {
    const s = manual("Low priority now");
    const r = accept(submitOne({ kind: "move", stickyId: s.id, urgency: 2, importance: 2, rationale: "Ana said it can wait" }));
    const d = getStickyDetail(db, U, r.stickyId!);
    expect(quadrantAtSticky(d.sticky.x, d.sticky.y)).toBe("eliminate");
    expect(d.aiRationale).toBe("Ana said it can wait");
    expect(d.activity[0]).toMatchObject({ type: "rescored", origin: "proposal" });
  });

  it("merge: links move to the kept sticky, the duplicate disappears from board and search", () => {
    const keep = manual("Prepare release notes");
    const dup = manual("Write release notes", QUADRANT_WIDTH + 50, 100);
    updateSticky(db, U, dup.id, { details: "Include API changes", deadline: "2026-11-10", urgency: 2, importance: 5 });
    db.insert(sourceRefs).values({ userId: U, stickyId: dup.id, source: "slack", sourceKey: "slack:C1:1.1", url: null, title: "t" }).run();

    const r = accept(submitOne({ kind: "merge", stickyId: keep.id, mergeStickyId: dup.id, rationale: "same task" }));
    expect(r.ok).toBe(true);
    const d = getStickyDetail(db, U, keep.id);
    expect(d.sticky.details).toContain('Merged from #' + dup.id);
    expect(d.sticky.details).toContain("Include API changes");
    expect(d.sticky).toMatchObject({ deadline: "2026-11-10", urgency: 4, importance: 5 });
    expect(d.sources).toHaveLength(1);
    expect(peekSticky(db, U, dup.id)).toMatchObject({ status: "merged", mergedIntoId: keep.id });
    expect(getBoard(db, U).stickies.map((s) => s.id)).toEqual([keep.id]);
    expect(searchStickies(db, U, "write").map((h) => h.sticky.id)).not.toContain(dup.id);
  });

  it("complete: marks done with the evidence attached", () => {
    const s = manual("Close DEV-42");
    accept(
      submitOne({
        kind: "complete",
        stickyId: s.id,
        rationale: "DEV-42 was resolved",
        sources: [{ source: "youtrack", url: "https://acme.youtrack.cloud/issue/DEV-42", title: "DEV-42" }],
      }),
    );
    const d = getStickyDetail(db, U, s.id);
    expect(d.sticky.status).toBe("done");
    expect(d.sources[0]!.title).toBe("DEV-42");
    // Without a comment of the user's own, the evidence is the closing comment.
    expect(d.activity.find((a) => a.type === "completed")!.data).toEqual({ comment: "DEV-42 was resolved" });
  });

  it("complete: the user's own comment replaces the evidence, and one of them is required", () => {
    const s = manual("Close DEV-43");
    const own = submitOne({ kind: "complete", stickyId: s.id, rationale: "DEV-43 was resolved" });
    accept(own, { edits: { comment: "Released in 2.1" } });
    expect(getStickyDetail(db, U, s.id).activity.find((a) => a.type === "completed")!.data).toEqual({ comment: "Released in 2.1" });

    const t = manual("No evidence", 400);
    const bare = submitOne({ kind: "complete", stickyId: t.id, rationale: "" });
    expect(accept(bare)).toMatchObject({ ok: false, status: "pending", error: expect.stringContaining("comment") });
    expect(peekSticky(db, U, t.id)!.status).toBe("open");
    expect(accept(bare, { edits: { comment: "Dropped" } }).ok).toBe(true);
  });

  it("set_focus: sets exactly these stickies for the day, warns over the limit, supersedes earlier plans", () => {
    const [a, b, c] = [manual("A"), manual("B", 400), manual("C", 100, 300)];
    const extra = [manual("D", 600), manual("E", 400, 300), manual("F", 600, 300)].map((s) => s.id);
    const first = submitOne({ kind: "set_focus", date: "2026-11-07", stickyIds: [a.id], rationale: "x" });
    const many = submit({ kind: "set_focus", date: "2026-11-07", stickyIds: [a.id, b.id, c.id, ...extra], rationale: "y" });
    expect(many.results[0]).toMatchObject({ superseded: [first] });
    expect(many.results[0]!.warnings?.[0]?.code).toBe("focus_over_limit");

    const plan = submitOne({ kind: "set_focus", date: "2026-11-07", stickyIds: [b.id, c.id], rationale: "z" });
    db.update(proposals).set({ status: "pending" }).where(eq(proposals.id, first)).run(); // simulate an old plan
    accept(first);
    accept(plan);
    const focus = getBoard(db, U).stickies.filter((s) => s.focusDate === "2026-11-07").map((s) => s.id);
    expect(focus.sort()).toEqual([b.id, c.id].sort());
    // Focus is not an edit: it doesn't make other proposals stale.
    const move = submitOne({ kind: "move", stickyId: b.id, urgency: 5, importance: 5, rationale: "x" });
    accept(submitOne({ kind: "set_focus", date: "2026-11-08", stickyIds: [b.id], rationale: "x" }));
    expect(accept(move).ok).toBe(true);
  });

  it("question: needs an answer, which Claude receives once via get_context", async () => {
    const id = submitOne({ kind: "question", question: "Is 'the migration' Atlas or CRM?", rationale: "two projects match" });
    expect(accept(id).ok).toBe(false);
    expect(accept(id, { edits: { answer: "Atlas" } })).toMatchObject({ ok: true });

    const [c, s] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db).connect(s);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(c);
    const ctx = async () =>
      JSON.parse(((await client.callTool({ name: "get_context", arguments: {} })) as { content: Array<{ text: string }> }).content[0]!.text);
    expect((await ctx()).answeredQuestions).toEqual([
      { proposalId: id, question: "Is 'the migration' Atlas or CRM?", answer: "Atlas", stickyId: null },
    ]);
    expect((await ctx()).answeredQuestions).toEqual([]);
    await client.close();
  });

  it("reject: cannot be accepted afterwards", () => {
    const id = submitOne(createP("Nope"));
    expect(rejectProposal(db, U, id, { reason: "not mine", via: "app" })).toMatchObject({ ok: true, status: "rejected" });
    expect(accept(id)).toMatchObject({ ok: false, status: "rejected" });
    expect(db.select().from(proposals).where(and(eq(proposals.id, id))).get()!.decisionNote).toBe("not mine");
  });
});

describe("find_by_source", () => {
  it("reports linked stickies and pending proposals", () => {
    const pendingId = submitOne(createP("Pending one"));
    const s = manual("Linked");
    db.insert(sourceRefs).values({ userId: U, stickyId: s.id, source: "slack", sourceKey: "slack:C2:2.2", url: null, title: "t" }).run();
    const [a, b, c] = findBySource(db, U, [
      { ...slack("p1730812999000100?thread_ts=1730812345.123456"), title: "" },
      { source: "slack", externalId: "C2:2.2", title: "" },
      { source: "youtrack", externalId: "DEV-1", title: "" },
    ]);
    expect(a).toMatchObject({ linkedSticky: null, pendingProposalIds: [pendingId] });
    expect(b!.linkedSticky).toMatchObject({ id: s.id, summary: "Linked", status: "open" });
    expect(c).toMatchObject({ key: "youtrack:DEV-1", linkedSticky: null, pendingProposalIds: [] });
  });
});

describe("through MCP and REST", () => {
  it("submits and applies via MCP (decided in chat), accepts via REST (decided in app)", async () => {
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db).connect(s);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(c);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
      return { isError: r.isError, body: r.isError ? r.content[0]!.text : JSON.parse(r.content[0]!.text) };
    };

    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(["submit_proposals", "apply_proposals", "reject_proposals", "list_proposals", "find_by_source"]));

    const sub = await call("submit_proposals", {
      batch: { scopeNote: "test", sourcesScanned: [{ source: "slack", status: "ok" }] },
      proposals: [createP("From chat"), createP("From app", { sources: [] })],
    });
    const [p1, p2] = sub.body.results.map((r: { id: number }) => r.id);

    const bad = await call("submit_proposals", { batch: {}, proposals: [{ kind: "create", summary: "", urgency: 9 }] });
    expect(bad.isError).toBe(true);

    const applied = await call("apply_proposals", { items: [{ id: p1 }] });
    expect(applied.body.results[0]).toMatchObject({ ok: true, status: "accepted" });

    const app = createApp(db);
    const res = await app.request(`/api/proposals/${p2}/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ edits: { importance: 1 } }),
    });
    expect(await res.json()).toMatchObject({ ok: true });

    const decided = (await call("list_proposals", { status: "accepted" })).body[0].proposals;
    expect(decided.map((p: { id: number; decidedVia: string }) => [p.id, p.decidedVia])).toEqual([
      [p1, "chat"],
      [p2, "app"],
    ]);
    expect(await (await app.request("/api/proposals/count")).json()).toEqual({ pending: 0 });
    await client.close();
  });
});
