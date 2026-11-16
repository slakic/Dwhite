import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("changes Claude makes over MCP appear without reloading the page", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Today" })).toBeVisible();

  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: "node",
      args: ["dist/server/mcp/stdio.js"],
      env: { ...(process.env as Record<string, string>), DWHITE_DB: "data/e2e/dwhite.db" },
      stderr: "ignore",
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(((await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0]!.text);

  // Claude proposes and the user approves in the chat: the sticky shows up on the open board.
  const sub = await call("submit_proposals", {
    batch: { scopeNote: "Live update check" },
    proposals: [{ kind: "create", summary: "Appears without reload", urgency: 5, importance: 5, rationale: "test", sources: [] }],
  });
  await call("apply_proposals", { items: [{ id: sub.results[0].id }] });
  await client.close();
  await expect(page.getByTestId("sticky").filter({ hasText: "Appears without reload" })).toBeVisible({ timeout: 8000 });

  // A change from another tab (REST) also shows up.
  await request.post("/api/stickies", { data: { summary: "From another tab", x: 300, y: 800 } });
  await expect(page.getByTestId("sticky").filter({ hasText: "From another tab" })).toBeVisible({ timeout: 8000 });
});
