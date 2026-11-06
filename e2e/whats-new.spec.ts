import { expect, test } from "@playwright/test";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("What's new copies a scan request for Claude Desktop", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "What's new" }).click();
  const dialog = page.getByRole("dialog", { name: "What's new" });
  await expect(dialog.getByText("Copied. Paste it into Claude Desktop.")).toBeVisible();

  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Check my tools for what's new");
  expect(copied).toMatch(/- Slack, since/);
  expect(copied).not.toMatch(/- Gmail, since/);

  // Adding Gmail updates the request; Copy copies the new text.
  await dialog.getByLabel("Gmail").check();
  await expect(dialog.getByLabel("Scan request")).toHaveValue(/- Gmail, since/);
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/- Gmail, since/);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("default scan sources are saved on the About me page", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "About me" }).click();
  await page.getByLabel("Scan tl;dv").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  const profile = (await (await request.get("/api/profile")).json()) as { scanSources: string[] };
  expect(profile.scanSources).toEqual(["slack", "tldv"]);

  // Restore the default for other tests.
  await request.put("/api/profile", { data: { scanSources: ["slack"] } });
});
