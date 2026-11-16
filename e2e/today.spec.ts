import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

test("Today strip: deadlines, focus toggle, reviews and the end-of-day request", async ({ page, request }) => {
  const { date } = (await (await request.get("/api/today")).json()) as { date: string };
  const s = (await (await request.post("/api/stickies", { data: { summary: "Ship the hotfix", x: 400, y: 400 } })).json()) as { id: number };
  await request.patch(`/api/stickies/${s.id}`, { data: { deadline: addDays(date, 1) } });

  await page.goto("/");
  const strip = page.getByRole("region", { name: "Today" });
  await expect(strip.locator('[aria-label="Due soon"]').getByText("Ship the hotfix")).toBeVisible();

  // Put it in today's focus from the detail panel.
  await page.getByTestId("sticky").filter({ hasText: "Ship the hotfix" }).click();
  await page.getByRole("button", { name: "☆ Focus today" }).click();
  await expect(page.getByRole("button", { name: "★ In today's focus" })).toBeVisible();
  await expect(strip.locator('[aria-label="Today\'s focus"]').getByText("Ship the hotfix")).toBeVisible();
  await expect(page.getByTestId("sticky").filter({ hasText: "Ship the hotfix" }).getByTestId("focus-badge")).toBeVisible();

  // End of day request is copied for Claude.
  await strip.getByRole("button", { name: "End of day" }).click();
  await expect(strip.getByRole("status")).toContainText("End of day copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Recorded in Dwhite");

  // Claude saves the review over MCP; it shows on the Reviews page.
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
    name: "save_daily_review",
    arguments: { summaryMarkdown: "## Recorded in Dwhite\n- Put **Ship the hotfix** in focus" },
  });
  await client.close();

  await page.getByRole("button", { name: "Reviews" }).click();
  const review = page.getByRole("article", { name: `Review ${date}` });
  await expect(review.getByRole("heading", { name: "Recorded in Dwhite" })).toBeVisible();
  await expect(review.locator("strong")).toHaveText("Ship the hotfix");
});
