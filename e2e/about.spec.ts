import { expect, test } from "@playwright/test";

test.use({ timezoneId: "Europe/Belgrade" });

test("about me is saved and the browser time zone is reported", async ({ page, request }) => {
  await page.goto("/");
  // Opening the app reports the browser zone when none is stored.
  await expect
    .poll(async () => ((await (await request.get("/api/profile")).json()) as { timezone: string | null }).timezone)
    .toBe("Europe/Belgrade");

  await page.getByRole("button", { name: "About me" }).click();
  const text = page.getByLabel("About me");
  await text.fill("## Role\nTech lead on Atlas.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "About me" }).click();
  await expect(page.getByLabel("About me")).toHaveValue("## Role\nTech lead on Atlas.");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Belgrade");
});
