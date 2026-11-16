import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, type ArchiveFilters } from "../api";
import { keys } from "../queries";
import { dateTimeLabel, snippetParts } from "../format";

/** Local calendar day (YYYY-MM-DD) → ISO instant at local midnight, optionally +1 day. */
function localDayToIso(day: string, addDays = 0): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d + addDays).toISOString();
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function ArchiveView({ selectedId, onSelect }: { selectedId: number | null; onSelect: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [project, setProject] = useState("");
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const debouncedQ = useDebounced(q, 200);

  const filters: ArchiveFilters = {
    q: debouncedQ.trim() || undefined,
    project: project || undefined,
    from: fromDay ? localDayToIso(fromDay) : undefined,
    to: toDay ? localDayToIso(toDay, 1) : undefined,
  };
  const results = useQuery({
    queryKey: [...keys.archive, filters],
    queryFn: () => api.archive(filters),
    placeholderData: keepPreviousData,
  });
  const projects = useQuery({ queryKey: keys.projects, queryFn: api.projects });

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-6">
        <h2 className="text-lg font-semibold mb-3">Archive</h2>
        <div className="flex flex-col gap-2 mb-4">
          <input
            type="search"
            aria-label="Search archive"
            placeholder="Search summary, details, project, links…"
            className="w-full rounded border border-stone-300 px-3 py-2 text-sm bg-white"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by project"
              className="rounded border border-stone-300 px-2 py-1.5 text-sm bg-white"
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">All projects</option>
              {projects.data?.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-sm text-stone-600">
              Done from
              <input type="date" aria-label="Done from" className="rounded border border-stone-300 px-2 py-1.5 bg-white" value={fromDay} onChange={(e) => setFromDay(e.target.value)} />
            </label>
            <label className="flex items-center gap-1 text-sm text-stone-600">
              to
              <input type="date" aria-label="Done to" className="rounded border border-stone-300 px-2 py-1.5 bg-white" value={toDay} onChange={(e) => setToDay(e.target.value)} />
            </label>
            {(project || fromDay || toDay) && (
              <button
                type="button"
                className="text-sm text-stone-600 underline"
                onClick={() => {
                  setProject("");
                  setFromDay("");
                  setToDay("");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        {results.isError && <p className="text-sm text-red-700">{results.error.message}</p>}
        {results.data && results.data.length === 0 && (
          <p className="text-sm text-stone-500">{filters.q || filters.project || filters.from || filters.to ? "Nothing matches." : "No done stickies yet."}</p>
        )}
        <ul className="space-y-2" aria-label="Archived stickies">
          {results.data?.map(({ sticky, snippet }) => (
            <li key={sticky.id}>
              <button
                type="button"
                data-testid="archive-item"
                className={`w-full text-left rounded border bg-white px-3 py-2 hover:border-stone-400 ${
                  sticky.id === selectedId ? "border-stone-700" : "border-stone-200"
                }`}
                onClick={() => onSelect(sticky.id)}
              >
                <div className="flex items-baseline gap-2">
                  <span className="font-medium text-sm">
                    <span className="mr-1 text-stone-500">#{sticky.id}</span>
                    {sticky.summary}
                  </span>
                  {sticky.project && <span className="rounded bg-stone-100 px-1.5 text-xs text-stone-600">{sticky.project}</span>}
                  <span className="ml-auto text-xs text-stone-500 shrink-0">
                    {sticky.completedAt && `Done ${dateTimeLabel(sticky.completedAt)}`}
                  </span>
                </div>
                {snippet && (
                  <p className="text-xs text-stone-600 mt-1">
                    {snippetParts(snippet).map((p, i) =>
                      p.hit ? (
                        <mark key={i} className="bg-yellow-200 rounded-sm">
                          {p.text}
                        </mark>
                      ) : (
                        <span key={i}>{p.text}</span>
                      ),
                    )}
                  </p>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
