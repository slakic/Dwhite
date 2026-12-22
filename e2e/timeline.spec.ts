import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("timeline: bars, reopened gap, filters and grouping", async ({ page, request }) => {
  const add = async (summary: string, x: number, project?: string) => {
    const s = (await (await request.post("/api/stickies", { data: { summary, x, y: 300 } })).json()) as { id: number };
    if (project) await request.patch(`/api/stickies/${s.id}`, { data: { project } });
    return s.id;
  };
  const done = await add("Timeline done", 20, "Alpha");
  const again = await add("Timeline reopened", 240, "Beta");
  await add("Timeline open", 460);
  await request.post(`/api/stickies/${done}/complete`, { data: { comment: "Finished" } });
  await request.post(`/api/stickies/${again}/complete`, { data: { comment: "Finished" } });
  await request.post(`/api/stickies/${again}/reopen`);

  await page.goto("/");
  await page.getByRole("button", { name: "Timeline" }).click();
  const row = (text: string) => page.getByTestId("timeline-row").filter({ hasText: text });

  await expect(row("Timeline open").getByTestId("timeline-label")).toHaveText("<1d open");
  await expect(row("Timeline done").getByTestId("timeline-label")).toHaveText("✓ <1d");
  await expect(row("Timeline reopened").getByTestId("timeline-bar")).toHaveCount(2);

  // Hiding archived stickies leaves only the open ones.
  await page.getByLabel("Show archived").uncheck();
  await expect(row("Timeline done")).toHaveCount(0);
  await expect(row("Timeline reopened")).toBeVisible();
  await expect(page.locator('[data-testid="timeline-row"]:not([data-status="open"])')).toHaveCount(0);
  await page.getByLabel("Show archived").check();
  await expect(row("Timeline done")).toBeVisible();

  // Quadrants by default, projects on request.
  await expect(page.getByRole("region", { name: "1 · Do" })).toBeVisible();
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await expect(page.getByRole("region", { name: "Alpha" }).getByTestId("timeline-row")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "No project" }).getByText("Timeline open")).toBeVisible();

  // The range buttons and the date stay in step.
  const since = page.getByLabel("Since");
  const before = await since.inputValue();
  await page.getByRole("button", { name: "90 days" }).click();
  await expect(since).not.toHaveValue(before);
  await since.fill(before);
  await expect(page.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "false");

  // A row opens the sticky; marking it done there updates its bar.
  await row("Timeline open").click();
  await page.getByRole("button", { name: "✓ Mark done" }).click();
  await page.getByLabel("Closing comment").fill("Finished");
  await page.getByRole("dialog").getByRole("button", { name: "Mark done" }).click();
  await expect(row("Timeline open")).toHaveAttribute("data-status", "done");
});

test("timeline: a merged sticky names the one it went into and opens read-only", async ({ page, request }) => {
  const add = async (summary: string, x: number) =>
    ((await (await request.post("/api/stickies", { data: { summary, x, y: 420 } })).json()) as { id: number }).id;
  const keep = await add("Merge target", 20);
  const dup = await add("Merge duplicate", 240);

  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: "node",
      args: ["dist/server/mcp/stdio.js"],
      env: { ...(process.env as Record<string, string>), DWHITE_DB: "data/e2e/dwhite.db" },
      stderr: "ignore",
    }),
  );
  await client.callTool({
    name: "submit_proposals",
    arguments: {
      batch: { sourcesScanned: [] },
      proposals: [{ kind: "merge", stickyId: keep, mergeStickyId: dup, rationale: "same task" }],
    },
  });
  await client.close();
  const batches = (await (await request.get("/api/proposals")).json()) as Array<{
    proposals: Array<{ id: number; kind: string; status: string }>;
  }>;
  const merge = batches.flatMap((b) => b.proposals).find((p) => p.kind === "merge" && p.status === "pending")!;
  expect((await request.post(`/api/proposals/${merge.id}/accept`, { data: {} })).ok()).toBe(true);

  await page.goto("/");
  await page.getByRole("button", { name: "Timeline" }).click();
  const row = page.getByTestId("timeline-row").filter({ hasText: "Merge duplicate" });
  await expect(row.getByTestId("timeline-label")).toHaveText(`→ #${keep} · <1d`);
  await row.click();
  const panel = page.getByRole("complementary", { name: "Sticky details" });
  await expect(panel.getByText(`Merged into #${keep}`)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Reopen" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(panel.getByLabel("Link URL")).toHaveCount(0);
});
