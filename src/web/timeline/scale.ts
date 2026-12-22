import type { OpenPeriod } from "../../shared/api";

export const DAY = 86_400_000;

export function localMidnight(d: Date, addDays = 0): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays);
}

/** Local midnight `days` days before `now`. */
export function rangeStart(days: number, now: Date): Date {
  return localMidnight(now, -days);
}

/** Time spent open, without the gaps: "12d", or "<1d". */
export function openDays(periods: readonly OpenPeriod[], now: Date): string {
  const ms = periods.reduce((sum, p) => sum + ((p.to ? Date.parse(p.to) : now.getTime()) - Date.parse(p.from)), 0);
  const days = Math.round(ms / DAY);
  return days < 1 ? "<1d" : `${days}d`;
}

const MIN_TICK_PX = 54;

/** Dates to mark on an axis `width` px wide: every 1 or 2 days, every 1 or 2 Mondays, or whole months. */
export function ticks(from: Date, now: Date, width: number): Date[] {
  const pxPerDay = width / Math.max(1, (now.getTime() - from.getTime()) / DAY);
  const out: Date[] = [];
  const step = [1, 2, 7, 14].find((n) => n * pxPerDay >= MIN_TICK_PX);
  if (step) {
    let d = localMidnight(from);
    if (step >= 7) while (d.getDay() !== 1) d = localMidnight(d, 1);
    for (; d < now; d = localMidnight(d, step)) out.push(d);
  } else {
    const months = [1, 3, 6, 12].find((n) => n * 30 * pxPerDay >= MIN_TICK_PX) ?? 12 * Math.ceil(MIN_TICK_PX / (365 * pxPerDay));
    for (let i = 1; ; i += months) {
      const d = new Date(from.getFullYear(), from.getMonth() + i, 1);
      if (d >= now) break;
      out.push(d);
    }
  }
  return out;
}
