import { expect, test, type APIRequestContext } from "@playwright/test";

interface Sticky {
  id: number;
  summary: string;
  urgency: number;
  importance: number;
  x: number;
  y: number;
  status: string;
}

async function getSticky(request: APIRequestContext, id: number): Promise<Sticky> {
  return ((await (await request.get(`/api/stickies/${id}`)).json()) as { sticky: Sticky }).sticky;
}

test("details, rescoring, done, archive search and reopen", async ({ page, request }) => {
  const created = (await (
    await request.post("/api/stickies", { data: { summary: "Pay the vendor", x: 300, y: 200 } })
  ).json()) as Sticky;

  await page.goto("/");
  const sticky = page.getByTestId("sticky").filter({ hasText: "Pay the vendor" });
  await sticky.click();
  const panel = page.getByRole("complementary", { name: "Sticky details" });
  await expect(panel).toBeVisible();

  // Details (Markdown), project, source link.
  await panel.getByText("Add details…").click();
  await panel.getByLabel("Details", { exact: true }).fill("Call **accounting** about invoice 4711");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel.locator(".markdown strong")).toHaveText("accounting");

  await panel.getByLabel("Project").fill("Atlas");
  await panel.getByLabel("Project").press("Enter");
  await expect(sticky.getByText("Atlas")).toBeVisible();

  await panel.getByLabel("Link URL").fill("https://acme.slack.com/archives/C1/p42");
  await panel.getByLabel("Link title").fill("Invoice thread");
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  await expect(panel.getByRole("link", { name: "Invoice thread" })).toBeVisible();

  // Lowering urgency moves it from Do to Schedule.
  await panel.getByRole("group", { name: "Urgency" }).getByRole("button", { name: "2" }).click();
  await expect.poll(async () => (await getSticky(request, created.id)).urgency).toBe(2);
  const scheduleBox = (await page.getByTestId("quadrant-schedule").boundingBox())!;
  await expect
    .poll(async () => {
      const b = (await sticky.boundingBox())!;
      return b.x >= scheduleBox.x && b.x + b.width <= scheduleBox.x + scheduleBox.width;
    })
    .toBe(true);
  await expect(panel.getByText("Moved Do → Schedule", { exact: false })).toBeVisible();
  const beforeDone = await getSticky(request, created.id);

  // Done needs a comment; cancelling leaves the sticky open.
  const dialog = page.getByRole("dialog", { name: "Mark done" });
  await panel.getByRole("button", { name: "Mark done" }).click();
  await expect(dialog.getByRole("button", { name: "Mark done" })).toBeDisabled();
  await dialog.getByLabel("Closing comment").fill("   ");
  await expect(dialog.getByRole("button", { name: "Mark done" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(sticky).toBeVisible();

  // Done: leaves the board, offers undo.
  await panel.getByRole("button", { name: "Mark done" }).click();
  await dialog.getByLabel("Closing comment").fill("Paid by bank transfer");
  await dialog.getByRole("button", { name: "Mark done" }).click();
  await expect(sticky).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("Done: Pay the vendor");

  // Archive search by a word from the details.
  await page.getByRole("button", { name: "Archive" }).click();
  await page.getByLabel("Search archive").fill("invoice");
  const item = page.getByTestId("archive-item").filter({ hasText: "Pay the vendor" });
  await expect(item).toBeVisible();
  await expect(item.locator("mark").first()).toHaveText(/invoice/i);
  await page.getByLabel("Search archive").fill("nonexistentword");
  await expect(item).toHaveCount(0);
  await page.getByLabel("Search archive").fill("accounting");
  await item.click();
  await expect(panel.getByRole("listitem").filter({ hasText: "Marked done" })).toContainText("Paid by bank transfer");

  // Reopen from the archive: back on the board at its last position.
  await panel.getByRole("button", { name: "Reopen" }).click();
  await expect.poll(async () => (await getSticky(request, created.id)).status).toBe("open");
  const reopened = await getSticky(request, created.id);
  expect({ x: reopened.x, y: reopened.y }).toEqual({ x: beforeDone.x, y: beforeDone.y });
  await page.getByRole("button", { name: "Board" }).click();
  await expect(sticky).toBeVisible();
});

test("mark done from the sticky and undo", async ({ page, request }) => {
  await request.post("/api/stickies", { data: { summary: "Undo me", x: 300, y: 800 } });
  await page.goto("/");
  const sticky = page.getByTestId("sticky").filter({ hasText: "Undo me" });
  await sticky.hover();
  await sticky.getByRole("button", { name: "Mark done" }).click();
  const comment = page.getByLabel("Closing comment");
  await expect(comment).toBeFocused();
  await comment.press("Escape");
  await expect(comment).toHaveCount(0);
  await expect(sticky).toBeVisible();

  await sticky.hover();
  await sticky.getByRole("button", { name: "Mark done" }).click();
  await comment.fill("Closed by mistake");
  await comment.press("Control+Enter");
  await expect(sticky).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(sticky).toBeVisible();
});
