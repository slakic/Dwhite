import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb, DEFAULT_USER_ID as U, type Db } from "../src/db/client.js";
import { getChangeVersion } from "../src/domain/changes.js";
import { acceptProposal, rejectProposal, submitProposals } from "../src/domain/proposals.js";
import { createSticky, moveSticky } from "../src/domain/stickies.js";
import { saveDailyReview, setFocus } from "../src/domain/today.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.$client.close());

it("moves on every change the app shows, and only then", () => {
  const seen = new Set<string>();
  const step = (label: string, fn: () => void) => {
    fn();
    const v = getChangeVersion(db, U).version;
    expect(seen.has(v), `${label} should change the version`).toBe(false);
    seen.add(v);
  };

  seen.add(getChangeVersion(db, U).version);
  expect(getChangeVersion(db, U).version).toBe([...seen][0]); // stable without changes

  let id = 0;
  step("create", () => (id = createSticky(db, U, { summary: "A", x: 100, y: 100 }).id));
  step("move across quadrants", () => moveSticky(db, U, id, { x: 1000, y: 100 }));
  step("focus", () => setFocus(db, U, id, "2026-11-06"));
  let p = 0;
  step("submit", () => (p = submitProposals(db, U, {}, [{ kind: "complete", stickyId: id, rationale: "done" }]).results[0]!.id!));
  step("accept", () => acceptProposal(db, U, p, { via: "chat" }));
  let q = 0;
  step("submit question", () => (q = submitProposals(db, U, {}, [{ kind: "question", question: "?" }]).results[0]!.id!));
  step("reject", () => rejectProposal(db, U, q, { via: "chat" }));
  step("review", () => saveDailyReview(db, U, "2026-11-06", "summary"));
  expect(getChangeVersion(db, U).pendingProposals).toBe(0);
});
