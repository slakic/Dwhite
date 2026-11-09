import { expect, test } from "@playwright/test";

test("no reload bar while the tab runs the version the server serves", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Today" })).toBeVisible();
  // Let a few change checks run.
  await page.waitForTimeout(4000);
  await expect(page.getByRole("alert", { name: "New version" })).toHaveCount(0);
});

test("a tab older than the server offers to reload", async ({ page }) => {
  // Pretend the server was rebuilt after this tab loaded.
  await page.route("**/api/changes", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, appVersion: "/assets/index-newer.js" } });
  });
  await page.goto("/");
  const bar = page.getByRole("alert", { name: "New version" });
  await expect(bar).toContainText("Dwhite was updated");

  await page.unroute("**/api/changes");
  await Promise.all([page.waitForEvent("load"), bar.getByRole("button", { name: "Reload" }).click()]);
  await page.waitForTimeout(4000);
  await expect(page.getByRole("alert", { name: "New version" })).toHaveCount(0);
});
