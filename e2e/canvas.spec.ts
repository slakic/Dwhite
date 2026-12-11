import { expect, test, type APIRequestContext } from "@playwright/test";

interface Sticky {
  id: number;
  summary: string;
  urgency: number;
  importance: number;
}

async function findSticky(request: APIRequestContext, summary: string): Promise<Sticky | undefined> {
  const board = (await (await request.get("/api/board")).json()) as { stickies: Sticky[] };
  return board.stickies.find((s) => s.summary === summary);
}

function center(box: { x: number; y: number; width: number; height: number }) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("create a sticky, drag it to another quadrant, reload, delete", async ({ page, request }) => {
  const summary = "Smoke sticky";
  await page.goto("/");

  // Create in Do by double-clicking the quadrant.
  const doBox = (await page.getByTestId("quadrant-do").boundingBox())!;
  await page.mouse.dblclick(doBox.x + doBox.width * 0.4, doBox.y + doBox.height * 0.5);
  const input = page.getByLabel("Sticky summary");
  await expect(input).toBeFocused();
  await input.fill(summary);
  await input.press("Enter");

  const sticky = page.getByTestId("sticky").filter({ hasText: summary });
  await expect(sticky).toBeVisible();
  await expect.poll(() => findSticky(request, summary)).toMatchObject({ urgency: 4, importance: 4 });

  // Drag into Schedule: urgency drops below the threshold, importance stays.
  const scheduleBox = (await page.getByTestId("quadrant-schedule").boundingBox())!;
  const from = center((await sticky.boundingBox())!);
  const to = center(scheduleBox);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => findSticky(request, summary)).toMatchObject({ urgency: 3, importance: 4 });

  // Reload: still there, inside Schedule.
  await page.reload();
  await expect(sticky).toBeVisible();
  const after = (await sticky.boundingBox())!;
  const schedule = (await page.getByTestId("quadrant-schedule").boundingBox())!;
  expect(after.x).toBeGreaterThanOrEqual(schedule.x);
  expect(after.x + after.width).toBeLessThanOrEqual(schedule.x + schedule.width);
  expect(after.y).toBeGreaterThanOrEqual(schedule.y);
  expect(after.y + after.height).toBeLessThanOrEqual(schedule.y + schedule.height);

  // Delete with confirmation.
  page.once("dialog", (d) => void d.accept());
  await sticky.hover();
  await sticky.getByRole("button", { name: "Delete sticky" }).click();
  await expect(sticky).toHaveCount(0);
  await expect.poll(() => findSticky(request, summary)).toBeUndefined();
});

test("a sticky dropped outside the board snaps back", async ({ page, request }) => {
  const summary = "Stay inside";
  await page.goto("/");
  const doBox = (await page.getByTestId("quadrant-do").boundingBox())!;
  await page.mouse.dblclick(doBox.x + doBox.width * 0.5, doBox.y + doBox.height * 0.5);
  await page.getByLabel("Sticky summary").fill(summary);
  await page.getByLabel("Sticky summary").press("Enter");
  const sticky = page.getByTestId("sticky").filter({ hasText: summary });
  await expect(sticky).toBeVisible();
  await expect.poll(() => findSticky(request, summary)).toBeDefined();
  const before = (await sticky.boundingBox())!;

  const from = center(before);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(doBox.x - 40, doBox.y - 40, { steps: 12 });
  await page.mouse.up();

  // Dragging near the edge auto-pans the view, so compare positions relative to the quadrant.
  const offset = async () => {
    const s = (await sticky.boundingBox())!;
    const q = (await page.getByTestId("quadrant-do").boundingBox())!;
    return { dx: Math.round(s.x - q.x), dy: Math.round(s.y - q.y) };
  };
  await expect.poll(offset).toEqual({ dx: Math.round(before.x - doBox.x), dy: Math.round(before.y - doBox.y) });
  await expect.poll(() => findSticky(request, summary)).toMatchObject({ urgency: 4, importance: 4 });
});

test("each sticky shows its number on the card", async ({ page, request }) => {
  const s = (await (await request.post("/api/stickies", { data: { summary: "Numbered sticky", x: 600, y: 300 } })).json()) as { id: number };
  await page.goto("/");
  const sticky = page.getByTestId("sticky").filter({ hasText: "Numbered sticky" });
  await expect(sticky.getByTestId("sticky-number")).toHaveText(`#${s.id}`);
});

test("a long text typed into a new sticky is kept: the start becomes the summary, the whole text the details", async ({ page, request }) => {
  const text =
    "Schedule a meeting to refine all the changes and bugs that came from the CxMaestro changes with the whole CxO Core team";
  expect(text.length).toBeGreaterThan(80);
  await page.goto("/");
  const doBox = (await page.getByTestId("quadrant-do").boundingBox())!;
  await page.mouse.dblclick(doBox.x + doBox.width * 0.3, doBox.y + doBox.height * 0.3);
  const input = page.getByLabel("Sticky summary");
  await expect(input).toBeFocused();
  await input.pressSequentially(text);
  await expect(input).toHaveValue(text);
  await input.press("Enter");

  const summary = "Schedule a meeting to refine all the changes and bugs that came from the…";
  await expect(page.getByTestId("sticky").filter({ hasText: summary })).toBeVisible();
  const board = (await (await request.get("/api/board")).json()) as { stickies: { summary: string; details: string }[] };
  expect(board.stickies.find((s) => s.summary === summary)?.details).toBe(text);
});
