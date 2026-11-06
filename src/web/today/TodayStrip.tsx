import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { keys } from "../queries";
import { copyText } from "../clipboard";
import { deadlineLabel } from "../format";
import type { StickyDto } from "../../shared/api";

function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
}

const TONES = {
  overdue: "bg-red-100 text-red-800 border-red-200",
  soon: "bg-amber-100 text-amber-900 border-amber-200",
  later: "bg-stone-100 text-stone-700 border-stone-200",
};

function Chip({ s, onSelect, children, className }: { s: StickyDto; onSelect: (id: number) => void; children?: React.ReactNode; className: string }) {
  return (
    <button
      type="button"
      title={s.summary}
      className={`max-w-56 truncate rounded border px-2 py-0.5 text-xs ${className}`}
      onClick={() => onSelect(s.id)}
    >
      {children}
      {s.summary}
    </button>
  );
}

/**
 * Morning view above the canvas, computed without AI: today's focus, deadlines, neglected
 * stickies, and shortcuts that copy the morning and evening requests for Claude.
 */
export function TodayStrip({ onSelect }: { onSelect: (id: number) => void }) {
  const today = useQuery({ queryKey: keys.today, queryFn: api.today, refetchInterval: 60_000 });
  const [showNeglected, setShowNeglected] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const copyPrompt = async (label: string, load: () => Promise<{ text: string }>) => {
    const ok = await copyText((await load()).text);
    setCopied(ok ? `${label} copied. Paste it into Claude Desktop.` : "Couldn't copy to the clipboard.");
    setTimeout(() => setCopied(null), 4000);
  };

  if (!today.data) return null;
  const t = today.data;
  const done = t.focus.filter((s) => s.status === "done").length;

  return (
    <section aria-label="Today" className="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-stone-300 bg-white px-4 py-2 text-sm">
      <span className="font-semibold">Today · {dayLabel(t.date)}</span>

      <div className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Today's focus">
        <span className="text-stone-500">
          Focus {t.focus.length ? `${done}/${t.focus.length}` : ""}
        </span>
        {t.focus.length === 0 && <span className="text-xs text-stone-400">none set</span>}
        {t.focus.map((s) => (
          <Chip
            key={s.id}
            s={s}
            onSelect={onSelect}
            className={s.status === "done" ? "border-emerald-200 bg-emerald-50 text-emerald-800 line-through" : "border-rose-200 bg-rose-50 text-rose-900"}
          >
            {s.status === "done" ? "✓ " : "★ "}
          </Chip>
        ))}
      </div>

      {t.deadlines.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Due soon">
          <span className="text-stone-500">Due</span>
          {t.deadlines.slice(0, 5).map((s) => {
            const d = deadlineLabel(s.deadline!);
            return (
              <Chip key={s.id} s={s} onSelect={onSelect} className={TONES[d.tone]}>
                <strong className="font-medium">{d.text}</strong> ·{" "}
              </Chip>
            );
          })}
          {t.deadlines.length > 5 && <span className="text-xs text-stone-500">+{t.deadlines.length - 5}</span>}
        </div>
      )}

      {t.neglected.length > 0 && (
        <div className="relative">
          <button
            type="button"
            aria-expanded={showNeglected}
            className="rounded border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-100"
            onClick={() => setShowNeglected((v) => !v)}
          >
            {t.neglected.length} untouched for {t.neglectedDays}+ days
          </button>
          {showNeglected && (
            <ul aria-label="Neglected stickies" className="absolute left-0 top-7 z-40 w-72 rounded border border-stone-200 bg-white p-1 shadow-lg">
              {t.neglected.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="w-full truncate rounded px-2 py-1 text-left text-xs hover:bg-stone-100"
                    onClick={() => {
                      setShowNeglected(false);
                      onSelect(s.id);
                    }}
                  >
                    {s.summary}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="ml-auto flex items-center gap-2">
        {copied && (
          <span role="status" className="text-xs text-emerald-700">
            {copied}
          </span>
        )}
        <button
          type="button"
          className="rounded border border-stone-300 px-2 py-0.5 text-xs hover:bg-stone-100"
          onClick={() => void copyPrompt("Morning review", api.reviewTodayPrompt)}
        >
          Review today
        </button>
        <button
          type="button"
          className="rounded border border-stone-300 px-2 py-0.5 text-xs hover:bg-stone-100"
          onClick={() => void copyPrompt("End of day", api.endOfDayPrompt)}
        >
          End of day
        </button>
      </div>
    </section>
  );
}
