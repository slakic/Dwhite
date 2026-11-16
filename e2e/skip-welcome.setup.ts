import { expect, test as setup } from "@playwright/test";

setup("skip the welcome screen", async ({ request }) => {
  const res = await request.post("/api/setup", { data: { skip: true } });
  expect(res.ok()).toBe(true);
});
