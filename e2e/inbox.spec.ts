import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/** Talks to the real MCP server over stdio against the e2e database, as Claude Desktop would. */
async function withMcp<T>(fn: (call: (name: string, args: Record<string, unknown>) => Promise<any>) => Promise<T>): Promise<T> {
  const transport = new StdioClientTransport({
    command: "node",
    args: ["dist/server/mcp/stdio.js"],
    env: { ...(process.env as Record<string, string>), DWHITE_DB: "data/e2e/dwhite.db" },
    stderr: "ignore",
  });
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(transport);
  try {
    return await fn(async (name, args) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
      if (r.isError) throw new Error(r.content[0]!.text);
      return JSON.parse(r.content[0]!.text);
    });
  } finally {
    await client.close();
  }
}

interface Sticky {
  id: number;
  summary: string;
  urgency: number;
  importance: number;
  details: string;
  x: number;
  y: number;
}

async function board(request: APIRequestContext): Promise<Sticky[]> {
  return ((await (await request.get("/api/board")).json()) as { stickies: Sticky[] }).stickies;
}

const card = (page: Page, text: string): Locator => page.getByTestId("proposal").filter({ hasText: text });

async function inside(page: Page, el: Locator, quadrant: string): Promise<boolean> {
  const b = (await el.boundingBox())!;
  const q = (await page.getByTestId(`quadrant-${quadrant}`).boundingBox())!;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  return cx > q.x && cx < q.x + q.width && cy > q.y && cy < q.y + q.height;
}

test("review proposals from Claude: preview, accept, edit, stale, answer", async ({ page, request }) => {
  const target = (await (await request.post("/api/stickies", { data: { summary: "Inbox target", x: 100, y: 100 } })).json()) as Sticky;

  await withMcp((call) =>
    call("submit_proposals", {
      batch: { scopeNote: "E2E scan", sourcesScanned: [{ source: "slack", status: "ok" }] },
      proposals: [
        {
          kind: "create",
          summary: "Inbox new task",
          urgency: 5,
          importance: 4,
          rationale: "Ana asked today",
          sources: [{ source: "slack", url: "https://acme.slack.com/archives/C0E2E/p1730812345000001", title: "E2E thread" }],
        },
        { kind: "move", stickyId: target.id, urgency: 2, importance: 4, rationale: "can wait" },
        { kind: "update", stickyId: target.id, appendDetails: "Extra context from Slack", rationale: "new info" },
        { kind: "question", question: "Which project is the E2E task for?" },
      ],
    }),
  );

  await page.goto("/");
  // Inbox opens by itself when proposals are waiting.
  const inbox = page.getByRole("complementary", { name: "Inbox" });
  await expect(inbox).toBeVisible();
  await expect(page.getByTestId("inbox-count")).toBeVisible();

  // Hover: ghost appears in Do, where the sticky will land.
  await card(page, "Inbox new task").hover();
  const ghost = page.getByTestId("ghost").filter({ hasText: "Inbox new task" });
  await expect(ghost).toBeVisible();
  expect(await inside(page, ghost, "do")).toBe(true);

  await card(page, "Inbox new task").getByRole("button", { name: "Accept" }).click();
  const created = page.getByTestId("sticky").filter({ hasText: "Inbox new task" });
  await expect(created).toBeVisible();
  await expect(card(page, "Inbox new task")).toHaveCount(0);

  // Edit before accepting: importance 2 → Delegate instead of Schedule. The preview follows the edit.
  const move = page.locator('[data-kind="move"]');
  await move.getByRole("button", { name: "Edit" }).click();
  await move.getByRole("group", { name: "Importance" }).getByRole("button", { name: "2" }).click();
  const moveGhost = page.getByTestId("ghost").filter({ hasText: "Inbox target" });
  await expect.poll(() => inside(page, moveGhost, "eliminate")).toBe(true);
  await move.getByRole("group", { name: "Urgency" }).getByRole("button", { name: "5" }).click();
  await expect.poll(() => inside(page, moveGhost, "delegate")).toBe(true);
  await move.getByRole("button", { name: "Save & accept" }).click();
  await expect.poll(async () => (await board(request)).find((s) => s.id === target.id)).toMatchObject({ urgency: 5, importance: 2 });

  // The update was proposed before the move changed the sticky: it is stale and needs "Accept anyway".
  const update = page.locator('[data-kind="update"]');
  await update.getByRole("button", { name: "Accept" }).click();
  await expect(update).toContainText("changed after this was proposed");
  await update.getByRole("button", { name: "Accept anyway" }).click();
  await expect(update).toHaveCount(0);
  await expect.poll(async () => (await board(request)).find((s) => s.id === target.id)?.details).toContain("Extra context from Slack");

  // Answer the question; Claude gets it with the next get_context.
  const question = card(page, "Which project is the E2E task for?");
  await question.getByLabel("Answer").fill("Atlas");
  await question.getByRole("button", { name: "Answer" }).click();
  await expect(question).toHaveCount(0);
  const answered = await withMcp((call) => call("get_context", {}));
  expect(answered.answeredQuestions).toEqual(
    expect.arrayContaining([expect.objectContaining({ question: "Which project is the E2E task for?", answer: "Atlas" })]),
  );
});

test("accepting a done proposal records an editable closing comment", async ({ page, request }) => {
  const target = (await (
    await request.post("/api/stickies", { data: { summary: "Close from the inbox", x: 300, y: 800 } })
  ).json()) as Sticky;
  await withMcp((call) =>
    call("submit_proposals", {
      batch: { scopeNote: "Done batch" },
      proposals: [{ kind: "complete", stickyId: target.id, rationale: "The issue was closed" }],
    }),
  );
  await page.goto("/");
  const done = card(page, "Close from the inbox");
  const comment = done.getByLabel("Closing comment");
  await expect(comment).toHaveValue("The issue was closed");
  await comment.fill("");
  await expect(done.getByRole("button", { name: "Accept" })).toBeDisabled();
  await comment.fill("Shipped on Friday");
  await done.getByRole("button", { name: "Accept" }).click();
  await expect(done).toHaveCount(0);
  const detail = (await (await request.get(`/api/stickies/${target.id}`)).json()) as { activity: Array<{ type: string; data: unknown }> };
  expect(detail.activity.find((a) => a.type === "completed")?.data).toEqual({ comment: "Shipped on Friday" });
});

test("accept all skips what needs review; reject all clears a batch", async ({ page, request }) => {
  const maybeDone = (await (
    await request.post("/api/stickies", { data: { summary: "Bulk maybe done", x: 600, y: 800 } })
  ).json()) as Sticky;
  await withMcp(async (call) => {
    await call("submit_proposals", {
      batch: { scopeNote: "Bulk accept batch" },
      proposals: [
        { kind: "create", summary: "Bulk one", urgency: 2, importance: 2, rationale: "r", sources: [] },
        { kind: "create", summary: "Bulk two", urgency: 2, importance: 5, rationale: "r", sources: [] },
        { kind: "question", question: "Bulk question?" },
        { kind: "complete", stickyId: maybeDone.id, rationale: "Looks closed" },
      ],
    });
    await call("submit_proposals", {
      batch: { scopeNote: "Bulk reject batch" },
      proposals: [
        { kind: "create", summary: "Reject me one", urgency: 2, importance: 2, rationale: "r", sources: [] },
        { kind: "create", summary: "Reject me two", urgency: 2, importance: 2, rationale: "r", sources: [] },
      ],
    });
  });

  await page.goto("/");
  const acceptBatch = page.getByRole("region", { name: /Batch/ }).filter({ hasText: "Bulk accept batch" });
  await acceptBatch.getByRole("button", { name: "Accept all" }).click();
  await expect(page.getByRole("status", { name: "Inbox notice" })).toHaveText(/Accepted 2, 2 need your review/);
  await expect(page.getByTestId("sticky").filter({ hasText: "Bulk one" })).toBeVisible();
  await expect(card(page, "Bulk question?")).toBeVisible();
  await expect(card(page, "Bulk maybe done")).toBeVisible();

  page.once("dialog", (d) => void d.accept());
  const rejectBatch = page.getByRole("region", { name: /Batch/ }).filter({ hasText: "Bulk reject batch" });
  await rejectBatch.getByRole("button", { name: "Reject all" }).click();
  await expect(card(page, "Reject me one")).toHaveCount(0);
  await expect(page.getByTestId("sticky").filter({ hasText: "Reject me" })).toHaveCount(0);
});
