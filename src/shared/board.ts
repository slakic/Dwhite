/**
 * Eisenhower board rules shared by the server and the web app.
 *
 * Layout (canvas world units): urgent on the left, important on top.
 *   Do (0,0)          | Schedule (W,0)
 *   Delegate (0,H)    | Eliminate (W,H)
 * Sticky positions are their top-left corner; quadrant membership uses the sticky's center.
 */

export type Quadrant = "do" | "schedule" | "delegate" | "eliminate";

export const QUADRANT_WIDTH = 900;
export const QUADRANT_HEIGHT = 560;
export const STICKY_WIDTH = 200;
export const STICKY_HEIGHT = 110;
export const DEFAULT_THRESHOLD = 4;
export const MAX_SUMMARY_LENGTH = 80;

/**
 * Splits text typed into a new sticky that is longer than a summary may be: the summary
 * becomes its start, cut at a word and ended with "…", and the details keep the whole text.
 */
export function splitSummary(text: string, max = MAX_SUMMARY_LENGTH): { summary: string; details?: string } {
  const value = text.trim();
  if (value.length <= max) return { summary: value };
  let cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  if (space > max / 2) cut = cut.slice(0, space);
  return { summary: `${cut.trimEnd()}…`, details: value };
}

export interface QuadrantInfo {
  id: Quadrant;
  number: 1 | 2 | 3 | 4;
  label: string;
  description: string;
  urgent: boolean;
  important: boolean;
  x: number;
  y: number;
}

export const QUADRANTS: readonly QuadrantInfo[] = [
  { id: "do", number: 1, label: "Do", description: "Important and urgent", urgent: true, important: true, x: 0, y: 0 },
  { id: "schedule", number: 2, label: "Schedule", description: "Important, not urgent", urgent: false, important: true, x: QUADRANT_WIDTH, y: 0 },
  { id: "delegate", number: 3, label: "Delegate", description: "Urgent, not important", urgent: true, important: false, x: 0, y: QUADRANT_HEIGHT },
  { id: "eliminate", number: 4, label: "Eliminate / defer", description: "Not urgent, not important", urgent: false, important: false, x: QUADRANT_WIDTH, y: QUADRANT_HEIGHT },
];

export function quadrantInfo(id: Quadrant): QuadrantInfo {
  return QUADRANTS.find((q) => q.id === id)!;
}

export function isHigh(score: number, threshold = DEFAULT_THRESHOLD): boolean {
  return score >= threshold;
}

export function quadrantOf(urgency: number, importance: number, threshold = DEFAULT_THRESHOLD): Quadrant {
  const urgent = isHigh(urgency, threshold);
  const important = isHigh(importance, threshold);
  return QUADRANTS.find((q) => q.urgent === urgent && q.important === important)!.id;
}

/** Quadrant containing a world point, or null when the point is outside the board. */
export function quadrantAtPoint(x: number, y: number): Quadrant | null {
  if (x < 0 || y < 0 || x >= 2 * QUADRANT_WIDTH || y >= 2 * QUADRANT_HEIGHT) return null;
  const urgent = x < QUADRANT_WIDTH;
  const important = y < QUADRANT_HEIGHT;
  return QUADRANTS.find((q) => q.urgent === urgent && q.important === important)!.id;
}

/** Quadrant under a sticky's center, given its top-left position. */
export function quadrantAtSticky(x: number, y: number): Quadrant | null {
  return quadrantAtPoint(x + STICKY_WIDTH / 2, y + STICKY_HEIGHT / 2);
}

/** Gap kept between a sticky and its quadrant's edges after snapping. */
export const QUADRANT_PADDING = 12;

/**
 * Pulls a sticky's top-left position so the whole sticky sits inside the quadrant
 * (with padding). A sticky dropped across a boundary snaps into the quadrant under its center.
 */
export function clampIntoQuadrant(x: number, y: number, quadrant: Quadrant) {
  const q = quadrantInfo(quadrant);
  const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);
  return {
    x: clamp(x, q.x + QUADRANT_PADDING, q.x + QUADRANT_WIDTH - STICKY_WIDTH - QUADRANT_PADDING),
    y: clamp(y, q.y + QUADRANT_PADDING, q.y + QUADRANT_HEIGHT - STICKY_HEIGHT - QUADRANT_PADDING),
  };
}

/** Space left at the top of each quadrant for its label. */
export const QUADRANT_LABEL_HEIGHT = 60;
const SLOT_GAP = 16;

/**
 * First grid slot in the quadrant that doesn't overlap any of the given sticky positions.
 * Used when a sticky changes quadrant without being dragged (e.g. rescored in the panel).
 * Falls back to the top-left slot when the quadrant is full.
 */
export function findFreeSlot(quadrant: Quadrant, occupied: ReadonlyArray<{ x: number; y: number }>) {
  const q = quadrantInfo(quadrant);
  const overlaps = (x: number, y: number) =>
    occupied.some(
      (o) => Math.abs(o.x - x) < STICKY_WIDTH + SLOT_GAP / 2 && Math.abs(o.y - y) < STICKY_HEIGHT + SLOT_GAP / 2,
    );
  const startX = q.x + QUADRANT_PADDING;
  const startY = q.y + QUADRANT_LABEL_HEIGHT;
  for (let y = startY; y + STICKY_HEIGHT <= q.y + QUADRANT_HEIGHT - QUADRANT_PADDING; y += STICKY_HEIGHT + SLOT_GAP)
    for (let x = startX; x + STICKY_WIDTH <= q.x + QUADRANT_WIDTH - QUADRANT_PADDING; x += STICKY_WIDTH + SLOT_GAP)
      if (!overlaps(x, y)) return { x, y };
  return { x: startX, y: startY };
}

/** Scores a newly created sticky gets in a quadrant: 4 on the high side, 2 on the low side. */
export function defaultScoresFor(quadrant: Quadrant, threshold = DEFAULT_THRESHOLD) {
  const q = quadrantInfo(quadrant);
  const high = Math.min(5, threshold);
  const low = Math.max(1, Math.min(2, threshold - 1));
  return { urgency: q.urgent ? high : low, importance: q.important ? high : low };
}

/**
 * Minimal score change that puts a sticky into the target quadrant.
 * Only an axis whose side changes is touched: moving to the high side raises the score
 * to the threshold, moving to the low side lowers it to threshold - 1.
 */
export function rescoreForQuadrant(
  urgency: number,
  importance: number,
  target: Quadrant,
  threshold = DEFAULT_THRESHOLD,
) {
  const q = quadrantInfo(target);
  const adjust = (score: number, wantHigh: boolean) => {
    if (isHigh(score, threshold) === wantHigh) return score;
    return wantHigh ? Math.max(score, threshold) : Math.min(score, threshold - 1);
  };
  return { urgency: adjust(urgency, q.urgent), importance: adjust(importance, q.important) };
}
