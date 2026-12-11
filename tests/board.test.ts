import { describe, expect, it } from "vitest";
import {
  QUADRANT_PADDING,
  clampIntoQuadrant,
  QUADRANT_HEIGHT,
  QUADRANT_WIDTH,
  STICKY_HEIGHT,
  STICKY_WIDTH,
  defaultScoresFor,
  quadrantAtPoint,
  quadrantAtSticky,
  quadrantOf,
  rescoreForQuadrant,
  splitSummary,
} from "../src/shared/board.js";

describe("quadrantOf (threshold 4)", () => {
  it.each([
    [5, 5, "do"],
    [4, 4, "do"],
    [3, 5, "schedule"],
    [5, 3, "delegate"],
    [3, 3, "eliminate"],
    [1, 1, "eliminate"],
  ] as const)("urgency %i, importance %i → %s", (u, i, q) => {
    expect(quadrantOf(u, i)).toBe(q);
  });

  it("respects a custom threshold", () => {
    expect(quadrantOf(3, 3, 3)).toBe("do");
  });
});

describe("quadrantAtPoint / quadrantAtSticky", () => {
  it("maps the four regions, urgent left and important top", () => {
    expect(quadrantAtPoint(10, 10)).toBe("do");
    expect(quadrantAtPoint(QUADRANT_WIDTH + 10, 10)).toBe("schedule");
    expect(quadrantAtPoint(10, QUADRANT_HEIGHT + 10)).toBe("delegate");
    expect(quadrantAtPoint(QUADRANT_WIDTH + 10, QUADRANT_HEIGHT + 10)).toBe("eliminate");
  });

  it("returns null outside the board", () => {
    expect(quadrantAtPoint(-1, 10)).toBeNull();
    expect(quadrantAtPoint(10, 2 * QUADRANT_HEIGHT)).toBeNull();
  });

  it("uses the sticky center, not its corner", () => {
    // Top-left corner is in Do, but the center has crossed into Schedule.
    const x = QUADRANT_WIDTH - STICKY_WIDTH / 2 + 1;
    expect(quadrantAtPoint(x, 10)).toBe("do");
    expect(quadrantAtSticky(x, 10)).toBe("schedule");
    expect(quadrantAtSticky(10, QUADRANT_HEIGHT - STICKY_HEIGHT / 2 + 1)).toBe("delegate");
  });
});

describe("clampIntoQuadrant", () => {
  it("leaves a sticky that is fully inside untouched", () => {
    expect(clampIntoQuadrant(300, 200, "do")).toEqual({ x: 300, y: 200 });
  });

  it("pulls a sticky straddling a boundary fully into the target quadrant", () => {
    const p = clampIntoQuadrant(QUADRANT_WIDTH - 50, 200, "schedule");
    expect(p.x).toBe(QUADRANT_WIDTH + QUADRANT_PADDING);
    const back = clampIntoQuadrant(QUADRANT_WIDTH - 50, 200, "do");
    expect(back.x + STICKY_WIDTH).toBe(QUADRANT_WIDTH - QUADRANT_PADDING);
  });
});

describe("defaultScoresFor", () => {
  it("gives 4 on the high side and 2 on the low side", () => {
    expect(defaultScoresFor("do")).toEqual({ urgency: 4, importance: 4 });
    expect(defaultScoresFor("schedule")).toEqual({ urgency: 2, importance: 4 });
    expect(defaultScoresFor("delegate")).toEqual({ urgency: 4, importance: 2 });
    expect(defaultScoresFor("eliminate")).toEqual({ urgency: 2, importance: 2 });
  });

  it("lands in the quadrant it was created for", () => {
    for (const q of ["do", "schedule", "delegate", "eliminate"] as const) {
      const s = defaultScoresFor(q);
      expect(quadrantOf(s.urgency, s.importance)).toBe(q);
    }
  });
});

describe("rescoreForQuadrant (boundary crossing)", () => {
  it("raises the crossing axis to the threshold when moving to the high side", () => {
    expect(rescoreForQuadrant(2, 5, "do")).toEqual({ urgency: 4, importance: 5 });
  });

  it("lowers the crossing axis to threshold - 1 when moving to the low side", () => {
    expect(rescoreForQuadrant(5, 5, "schedule")).toEqual({ urgency: 3, importance: 5 });
  });

  it("keeps scores already on the right side, including a diagonal move", () => {
    expect(rescoreForQuadrant(5, 1, "do")).toEqual({ urgency: 5, importance: 4 });
    expect(rescoreForQuadrant(5, 5, "eliminate")).toEqual({ urgency: 3, importance: 3 });
    expect(rescoreForQuadrant(1, 2, "eliminate")).toEqual({ urgency: 1, importance: 2 });
  });

  it("always yields scores in the target quadrant", () => {
    for (const q of ["do", "schedule", "delegate", "eliminate"] as const)
      for (let u = 1; u <= 5; u++)
        for (let i = 1; i <= 5; i++) {
          const s = rescoreForQuadrant(u, i, q);
          expect(quadrantOf(s.urgency, s.importance)).toBe(q);
        }
  });
});

describe("splitSummary", () => {
  it("keeps short text as the summary only", () => {
    expect(splitSummary("  Call Ralf  ")).toEqual({ summary: "Call Ralf" });
    expect(splitSummary("x".repeat(80))).toEqual({ summary: "x".repeat(80) });
  });

  it("cuts long text at a word and keeps the whole text as details", () => {
    const text = "Schedule a meeting to refine all the changes and bugs that came from the CxMaestro changes";
    const { summary, details } = splitSummary(text);
    expect(summary).toBe("Schedule a meeting to refine all the changes and bugs that came from the…");
    expect(summary.length).toBeLessThanOrEqual(80);
    expect(details).toBe(text);
  });

  it("cuts mid-word when there is no space near the limit", () => {
    const { summary } = splitSummary("a".repeat(120));
    expect(summary).toBe(`${"a".repeat(79)}…`);
  });
});
