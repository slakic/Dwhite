import { expect, test } from "@playwright/test";

test.use({ timezoneId: "Europe/Belgrade" });

test("start fresh removes the data, then the welcome sets up the new owner", async ({ page, request }) => {
  await request.post("/api/stickies", { data: { summary: "Previous owner's task", x: 300, y: 300 } });
  await page.goto("/");
  await expect(page.getByTestId("sticky").filter({ hasText: "Previous owner's task" })).toBeVisible();

  await page.getByRole("button", { name: "About me" }).click();
  const fresh = page.getByRole("region", { name: "Start fresh" });
  await fresh.getByRole("button", { name: "Start fresh…" }).click();
  // Stickies are chosen by default and take the inbox with them; backups are kept.
  await expect(fresh.getByLabel("Inbox and scan history")).toBeChecked();
  await expect(fresh.getByLabel("Inbox and scan history")).toBeDisabled();
  await expect(fresh.getByLabel("Backups")).not.toBeChecked();

  const remove = fresh.getByRole("button", { name: "Remove selected data" });
  await expect(remove).toBeDisabled();
  await fresh.getByLabel("Confirmation").fill("START FRESH");
  await remove.click();

  // The profile was removed, so the welcome screen takes over.
  const welcome = page.getByRole("form", { name: "Welcome" });
  await expect(welcome).toBeVisible();
  await expect(welcome.getByLabel("Time zone")).toHaveValue("Europe/Belgrade");
  await welcome.getByLabel("Your name").fill("Ana");
  await welcome.getByRole("button", { name: "Start from a template" }).click();
  await welcome.getByLabel("Focus stickies per day").fill("3");
  await welcome.getByRole("button", { name: "Start using Dwhite" }).click();

  // An empty board for the new owner.
  await expect(page.getByTestId("quadrant-do")).toBeVisible();
  await expect(page.getByTestId("sticky")).toHaveCount(0);
  const profile = (await (await request.get("/api/profile")).json()) as Record<string, unknown>;
  expect(profile).toMatchObject({ setupComplete: true, name: "Ana", focusLimit: 3, timezone: "Europe/Belgrade" });
  expect(String(profile.aboutMe)).toContain("## Role");

  await page.getByRole("button", { name: "About me" }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Ana");
});
