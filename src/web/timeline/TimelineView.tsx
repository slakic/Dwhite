import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { TimelineItemDto } from "../../shared/api";
import { QUADRANTS, quadrantInfo, quadrantOf, type Quadrant } from "../../shared/board";
import { api } from "../api";
import { dateTimeLabel } from "../format";
import { keys } from "../queries";
import { localMidnight, openDays, rangeStart, ticks } from "./scale";

const RANGES = [
  { id: "7", label: "7 days" },
  { id: "14", label: "14 days" },
  { id: "30", label: "30 days" },
  { id: "90", label: "90 days" },
  { id: "all", label: "All" },
] as const;
type Range = (typeof RANGES)[number]["id"];
type GroupBy = "quadrant" | "project";

const TINTS: Record<Quadrant, string> = {
  do: "bg-rose-50 border-rose-200",
  schedule: "bg-sky-50 border-sky-200",
  delegate: "bg-amber-50 border-amber-200",
  eliminate: "bg-stone-100 border-stone-200",
};

const BARS: Record<TimelineItemDto["status"], string> = {
  open: "bg-yellow-300 ring-1 ring-inset ring-yellow-600",
  done: "bg-stone-400",
  merged: "bg-white ring-[1.5px] ring-inset ring-stone-500",
};

/** The label column sits beside the bars, or above them on a narrow screen. */
const COLUMNS = "sm:grid sm:grid-cols-[230px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]";
/** Room right of today for the "12d open" labels. */
const PLOT = "relative mr-[92px]";

const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
const longDayLabel = (d: Date, now: Date) =>
  d.getFullYear() === now.getFullYear()
    ? dayLabel(d)
    : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "2-digit" });
const dayValue = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const createdAt = (s: TimelineItemDto) => s.openPeriods[0]!.from;
const closedAt = (s: TimelineItemDto) => s.openPeriods.at(-1)!.to;

/** Every date of a sticky in words: tooltip lines and the row's accessible name. */
function dateLines(s: TimelineItemDto): string[] {
  const lines = [`Created ${dateTimeLabel(createdAt(s))}`];
  s.openPeriods.forEach((p, i) => {
    if (i > 0) lines.push(`Reopened ${dateTimeLabel(p.from)}`);
    const merged = s.status === "merged" && i === s.openPeriods.length - 1;
    if (p.to) lines.push(`${merged ? `Merged into #${s.mergedIntoId}` : "Done"} ${dateTimeLabel(p.to)}`);
  });
  if (!closedAt(s)) lines.push("Still open");
  return lines;
}

interface Tip {
  item: TimelineItemDto;
  x: number;
  y: number;
}

/** Each sticky as a bar from when it was created to when it was done, to show progression. */
export function TimelineView({
  threshold,
  selectedId,
  onSelect,
}: {
  threshold: number;
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  const [range, setRange] = useState<Range>("30");
  /** A date picked by hand (YYYY-MM-DD); wins over the range buttons. */
  const [since, setSince] = useState("");
  const [showArchived, setShowArchived] = useState(true);
  const [groupBy, setGroupBy] = useState<GroupBy>("quadrant");
  const [tip, setTip] = useState<Tip | null>(null);

  const now = new Date();
  let start: Date | null = null;
  if (since) {
    const [y, m, d] = since.split("-").map(Number) as [number, number, number];
    start = new Date(y, m - 1, d);
  } else if (range !== "all") start = rangeStart(Number(range), now);

  const from = start?.toISOString();
  const timeline = useQuery({
    queryKey: [...keys.timeline, from ?? null],
    queryFn: () => api.timeline(from),
    placeholderData: keepPreviousData,
  });

  const plotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const items = timeline.data ?? [];
  // "All" starts on the day the oldest sticky was created (rows arrive oldest first).
  const axisStart = start ?? localMidnight(items[0] ? new Date(createdAt(items[0])) : now);
  const span = Math.max(1, now.getTime() - axisStart.getTime());
  const pct = (iso: string) => Math.min(100, Math.max(0, ((Date.parse(iso) - axisStart.getTime()) / span) * 100));
  const marks = ticks(axisStart, now, width).map((date) => ({ date, left: ((date.getTime() - axisStart.getTime()) / span) * 100 }));

  const shown = showArchived ? items : items.filter((s) => s.status === "open");
  const groups = useMemo(() => {
    if (groupBy === "quadrant") {
      return QUADRANTS.map((q) => ({
        key: q.id as string,
        title: `${q.number} · ${q.label}`,
        description: q.description,
        tint: TINTS[q.id],
        items: shown.filter((s) => quadrantOf(s.urgency, s.importance, threshold) === q.id),
      }));
    }
    const names = [...new Set(shown.map((s) => s.project))].sort((a, b) =>
      a === null ? 1 : b === null ? -1 : a.localeCompare(b),
    );
    return names.map((name) => ({
      key: `project:${name ?? ""}`,
      title: name ?? "No project",
      description: "",
      tint: "bg-stone-100 border-stone-200",
      items: shown.filter((s) => s.project === name),
    }));
  }, [groupBy, items, showArchived, threshold]);

  const count = (list: TimelineItemDto[], status: TimelineItemDto["status"]) => list.filter((s) => s.status === status).length;

  const showTip = (item: TimelineItemDto, x: number, y: number) => setTip({ item, x, y });

  return (
    <div className="h-full overflow-y-auto" onScroll={() => setTip(null)}>
      <div className="mx-auto max-w-[1400px] p-3 sm:p-6">
        <h2 className="mb-3 text-lg font-semibold">Timeline</h2>
        <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-2.5 text-sm">
          <Segments
            label="How far back"
            options={RANGES}
            value={since ? null : range}
            onChange={(v) => {
              setRange(v);
              setSince("");
            }}
          />
          <label className="flex items-center gap-1.5 text-stone-600">
            Since
            <input
              type="date"
              aria-label="Since"
              className="rounded border border-stone-300 bg-white px-2 py-1.5 text-stone-900"
              value={since || dayValue(axisStart)}
              max={dayValue(now)}
              onChange={(e) => {
                const v = e.target.value;
                // Ignore half-typed years and future dates; clearing goes back to the range.
                if (!v || (v >= "2000-01-01" && v <= dayValue(now))) setSince(v);
              }}
            />
          </label>
          <label className="flex items-center gap-1.5 text-stone-600">
            <input
              type="checkbox"
              className="h-4 w-4 accent-stone-800"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
          <div className="flex items-center gap-1.5 text-stone-600">
            Group by
            <Segments
              label="Group by"
              options={[
                { id: "quadrant", label: "Quadrant" },
                { id: "project", label: "Project" },
              ]}
              value={groupBy}
              onChange={setGroupBy}
            />
          </div>
        </div>

        <div className="mb-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-stone-600">
          <span role="status" aria-label="Timeline totals">
            {count(items, "open")} open · {count(items, "done")} archived · {count(items, "merged")} merged
            {!showArchived && " (archived and merged hidden)"}
          </span>
          <Key swatch={`h-3 ${BARS.open}`}>Open, still on the board</Key>
          {showArchived && <Key swatch={`h-3 ${BARS.done}`}>Done, in the archive</Key>}
          {showArchived && <Key swatch={`h-3 ${BARS.merged}`}>Merged into another sticky</Key>}
          <Key swatch="h-0.5 bg-stone-500">Closed, then reopened</Key>
        </div>

        {timeline.isError && <p className="mb-2 text-sm text-red-700">{timeline.error.message}</p>}

        <div className="rounded border border-stone-300 bg-white" onPointerLeave={() => setTip(null)}>
          <div className={`sticky top-0 z-10 h-8 rounded-t border-b border-stone-300 bg-white text-xs text-stone-500 ${COLUMNS}`}>
            <div className="hidden px-3 py-2 sm:block">Sticky</div>
            <div ref={plotRef} className={`${PLOT} h-full`} aria-hidden="true">
              {marks.map(({ date, left }) => (
                <span
                  key={date.getTime()}
                  data-testid="timeline-tick"
                  className="absolute inset-y-0 border-l border-stone-200 py-2 pl-1 whitespace-nowrap"
                  style={{ left: `${left}%` }}
                >
                  {((100 - left) / 100) * width > 48 && longDayLabel(date, now)}
                </span>
              ))}
              <span className="absolute inset-y-0 left-full -ml-px border-l-2 border-stone-600 py-2 pl-1.5 font-semibold text-stone-900">
                Today
              </span>
            </div>
          </div>

          {timeline.data && shown.length === 0 && (
            <p className="px-3 py-2 text-sm text-stone-500">
              {items.length ? "No open stickies in this range." : "No stickies in this range."}
            </p>
          )}
          {shown.length > 0 &&
            groups.map((g) => (
              <section key={g.key} aria-label={g.title}>
                <h3 className={`-mt-px flex items-baseline gap-2 border-y px-3 py-1.5 text-sm ${g.tint}`}>
                  <span className="truncate font-semibold">{g.title}</span>
                  <span className="hidden text-xs text-stone-600 lg:inline">{g.description}</span>
                  <span className="ml-auto shrink-0 text-xs font-normal text-stone-600">
                    {count(g.items, "open")} open
                    {showArchived && ` · ${count(g.items, "done")} archived`}
                    {count(g.items, "merged") > 0 && ` · ${count(g.items, "merged")} merged`}
                  </span>
                </h3>
                {g.items.length === 0 && <p className="px-3 py-1.5 text-[13px] text-stone-500">Nothing in this range.</p>}
                {g.items.map((s) => {
                  const quadrant = quadrantInfo(quadrantOf(s.urgency, s.importance, threshold));
                  return (
                    <button
                      key={s.id}
                      type="button"
                      data-testid="timeline-row"
                      data-status={s.status}
                      aria-label={`#${s.id} ${s.summary}. ${dateLines(s).join(". ")}.`}
                      className={`group block w-full text-left text-sm hover:bg-stone-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 sm:h-8 ${COLUMNS} ${
                        s.id === selectedId ? "bg-stone-50 shadow-[inset_3px_0_var(--color-stone-700)]" : ""
                      }`}
                      onClick={() => {
                        setTip(null);
                        onSelect(s.id);
                      }}
                      onPointerMove={(e) => showTip(s, e.clientX, e.clientY)}
                      onFocus={(e) => {
                        if (!e.currentTarget.matches(":focus-visible")) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        showTip(s, r.left + 24, r.bottom - 12);
                      }}
                      onBlur={() => setTip(null)}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 px-3 pt-1 whitespace-nowrap sm:border-r sm:border-stone-200 sm:pt-0">
                        <span className="shrink-0 text-stone-500">#{s.id}</span>
                        <span className={`truncate ${s.status === "open" ? "" : "text-stone-600"}`}>{s.summary}</span>
                        {(groupBy === "project" || s.project) && (
                          <span className="ml-auto hidden max-w-32 shrink-0 truncate rounded bg-stone-100 px-1.5 text-xs text-stone-600 xl:inline">
                            {groupBy === "project" ? `${quadrant.number} · ${quadrant.label}` : s.project}
                          </span>
                        )}
                      </span>
                      <span className={`${PLOT} block h-8 sm:h-auto`}>
                        {marks.map(({ date, left }) => (
                          <span key={date.getTime()} className="absolute inset-y-0 border-l border-stone-200" style={{ left: `${left}%` }} />
                        ))}
                        <span className="absolute inset-y-0 left-full -ml-px border-l-2 border-stone-600" />
                        <Bars item={s} axisStart={axisStart} now={now} width={width} pct={pct} />
                      </span>
                    </button>
                  );
                })}
              </section>
            ))}
        </div>
      </div>
      {tip && <Tooltip tip={tip} now={now} />}
    </div>
  );
}

function Bars({
  item: s,
  axisStart,
  now,
  width,
  pct,
}: {
  item: TimelineItemDto;
  axisStart: Date;
  now: Date;
  width: number;
  pct: (iso: string) => number;
}) {
  const nowIso = now.toISOString();
  const end = pct(closedAt(s) ?? nowIso);
  const visible = s.openPeriods.filter((p) => !p.to || Date.parse(p.to) >= axisStart.getTime());
  const lastStart = pct(s.openPeriods.at(-1)!.from);
  // Too close to today for the label to fit beside the bar: put it past the today line.
  const late = s.status !== "open" && ((100 - end) / 100) * width < (s.status === "merged" ? 88 : 56);
  const days = openDays(s.openPeriods, now);
  return (
    <>
      {s.openPeriods.slice(1).map((p, i) => {
        const left = pct(s.openPeriods[i]!.to!);
        const right = pct(p.from);
        return (
          right > left && (
            <span
              key={p.from}
              data-testid="timeline-gap"
              className="absolute top-[15px] h-0.5 bg-stone-500"
              style={{ left: `${left}%`, width: `${right - left}%` }}
            />
          )
        );
      })}
      {visible.map((p) => {
        const cut = Date.parse(p.from) < axisStart.getTime();
        const left = pct(p.from);
        const size = pct(p.to ?? nowIso) - left;
        const px = (size / 100) * width;
        return (
          <span
            key={p.from}
            data-testid="timeline-bar"
            className={`absolute top-[7px] h-[18px] pl-1.5 text-xs leading-[18px] whitespace-nowrap group-hover:brightness-95 ${BARS[s.status]} ${
              cut ? "" : "rounded-l"
            } ${p.to ? "rounded-r" : ""}`}
            style={{ left: `${left}%`, width: `max(6px, ${size}%)` }}
          >
            {/* Started before the visible range: say when. */}
            {cut && px > 20 && (px > 90 ? `← ${longDayLabel(new Date(createdAt(s)), now)}` : "←")}
          </span>
        );
      })}
      {s.status === "open" && (
        // No end date yet: the bar runs on past today.
        <span className="absolute top-[7px] left-full h-[18px] w-3.5 border-y border-dashed border-yellow-700" />
      )}
      <span
        data-testid="timeline-label"
        className={`absolute top-[7px] text-xs leading-[18px] whitespace-nowrap ${s.status === "open" ? "pl-5 text-stone-900" : "pl-1.5 text-stone-600"}`}
        style={{ left: late ? "calc(100% + 2px)" : `max(${end}%, calc(${lastStart}% + 6px))` }}
      >
        {s.status === "open" && `${days} open`}
        {s.status === "done" && (
          <>
            <span className="font-semibold text-emerald-700">✓</span> {days}
          </>
        )}
        {s.status === "merged" && `→ #${s.mergedIntoId} · ${days}`}
      </span>
    </>
  );
}

function Tooltip({ tip, now }: { tip: Tip; now: Date }) {
  const s = tip.item;
  const days = openDays(s.openPeriods, now);
  const right = tip.x > window.innerWidth - 300;
  const above = tip.y > window.innerHeight - 180;
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-20 max-w-72 rounded bg-stone-900 px-2.5 py-2 text-[13px] text-stone-300 shadow-lg"
      style={{
        ...(right ? { right: Math.max(8, window.innerWidth - tip.x + 14) } : { left: tip.x + 14 }),
        ...(above ? { bottom: window.innerHeight - tip.y + 10 } : { top: tip.y + 18 }),
      }}
    >
      <div className="font-semibold text-white">
        {days} open{s.status === "done" ? ", then done" : s.status === "merged" ? ", then merged" : " so far"}
      </div>
      <div>
        #{s.id} {s.summary}
      </div>
      {dateLines(s).map((line, i) => (
        <div key={i}>{line}</div>
      ))}
    </div>
  );
}

function Key({ swatch, children }: { swatch: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`w-6 rounded-[3px] ${swatch}`} />
      {children}
    </span>
  );
}

function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex divide-x divide-stone-200 overflow-hidden rounded border border-stone-300 bg-white text-stone-900">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          className={`px-2.5 py-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 sm:px-3 ${
            value === o.id ? "bg-stone-800 text-white" : "hover:bg-stone-100"
          }`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
