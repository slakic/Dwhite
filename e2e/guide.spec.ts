import { expect, test } from "@playwright/test";

test("the guide shows setup for both assistants with the chosen docker path", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Guide" }).click();

  await expect(page.getByRole("heading", { name: "User guide" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connect Claude Desktop" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connect ChatGPT desktop" })).toBeVisible();
  await expect(page.getByLabel("Claude Desktop entry", { exact: true })).toHaveValue(/dwhite\.role=mcp/);

  await page.getByLabel("Path to docker.exe").fill("D:\\Tools\\docker.exe");
  await expect(page.getByLabel("Claude Desktop entry", { exact: true })).toHaveValue(/"command": "D:\\\\Tools\\\\docker\.exe"/);
  await expect(page.getByLabel("ChatGPT config.toml", { exact: true })).toHaveValue(/command = 'D:\\Tools\\docker\.exe'/);
  await expect(page.getByLabel("ChatGPT command", { exact: true })).toHaveValue("D:\\Tools\\docker.exe");

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy ChatGPT config.toml" }).click();
  await expect(page.getByRole("button", { name: "Copy ChatGPT config.toml" })).toHaveText("Copied");
});
