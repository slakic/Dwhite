import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { api } from "../api";
import { keys, useRefreshAll } from "../queries";
import { SOURCE_LABELS, dateTimeLabel, deadlineLabel, describeActivity } from "../format";
import type { StickyDetailDto, UpdateStickyInput } from "../../shared/api";
import { MAX_SUMMARY_LENGTH, quadrantInfo, quadrantOf } from "../../shared/board";
import { ScoreRow } from "../components/ScoreRow";

interface Props {
  id: number;
  threshold: number;
  onClose: () => void;
  /** Asks for the closing comment, then marks the sticky done. */
  onRequestDone: (id: number, summary: string) => void;
}

export function DetailPanel({ id, threshold, onClose, onRequestDone }: Props) {
  const detail = useQuery({ queryKey: keys.detail(id), queryFn: () => api.detail(id) });
  const refresh = useRefreshAll();
  const [error, setError] = useState<string | null>(null);

  const onSuccess = () => {
    setError(null);
    refresh(id);
  };
  const onError = (e: Error) => setError(e.message);

  const update = useMutation({ mutationFn: (p: UpdateStickyInput) => api.update(id, p), onSuccess, onError });
  const reopen = useMutation({ mutationFn: () => api.reopen(id), onSuccess, onError });
  const today = useQuery({ queryKey: keys.today, queryFn: api.today });
  const focus = useMutation({ mutationFn: (date: string | null) => api.setFocus(id, date), onSuccess, onError });
  const remove = useMutation({
    mutationFn: () => api.remove(id),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      aria-label="Sticky details"
      className="w-[420px] max-w-full h-full shrink-0 bg-white border-l border-stone-300 flex flex-col"
    >
      <div className="flex items-center justify-between px-4 h-11 border-b border-stone-200 shrink-0">
        <span className="text-sm text-stone-500">Sticky #{id}</span>
        <button type="button" aria-label="Close details" className="w-7 h-7 rounded hover:bg-stone-100" onClick={onClose}>
          ✕
        </button>
      </div>
      {error && (
        <div role="alert" className="mx-4 mt-3 rounded bg-red-50 text-red-800 px-3 py-2 text-sm">
          {error}
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {detail.isPending && <p className="text-sm text-stone-500">Loading…</p>}
        {detail.isError && <p className="text-sm text-red-700">{detail.error.message}</p>}
        {detail.data && (
          <PanelBody
            key={detail.data.sticky.updatedAt}
            detail={detail.data}
            threshold={threshold}
            onPatch={(p) => update.mutate(p)}
            onSourcesChanged={onSuccess}
            onError={onError}
          />
        )}
      </div>
      {/* A merged sticky lives on in another one: there is nothing to do with it here. */}
      {detail.data && detail.data.sticky.status !== "merged" && (
        <div className="flex items-center gap-2 px-4 py-3 border-t border-stone-200 shrink-0">
          {detail.data.sticky.status === "open" ? (
            <>
              <button
                type="button"
                className="rounded bg-emerald-600 text-white px-3 py-1.5 text-sm hover:bg-emerald-700"
                onClick={() => onRequestDone(id, detail.data.sticky.summary)}
              >
                ✓ Mark done
              </button>
              {today.data &&
                (detail.data.sticky.focusDate === today.data.date ? (
                  <button
                    type="button"
                    aria-pressed="true"
                    className="rounded border border-rose-300 bg-rose-50 px-3 py-1.5 text-sm text-rose-800 hover:bg-rose-100"
                    onClick={() => focus.mutate(null)}
                  >
                    ★ In today's focus
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-pressed="false"
                    className="rounded border border-stone-300 px-3 py-1.5 text-sm hover:bg-stone-100"
                    title={
                      today.data.focus.filter((s) => s.status === "open").length >= today.data.focusLimit
                        ? `You already have ${today.data.focusLimit} focus stickies today`
                        : undefined
                    }
                    onClick={() => focus.mutate(today.data!.date)}
                  >
                    ☆ Focus today
                  </button>
                ))}
            </>
          ) : (
            <button
              type="button"
              className="rounded bg-stone-800 text-white px-3 py-1.5 text-sm hover:bg-stone-900"
              onClick={() => reopen.mutate()}
            >
              Reopen
            </button>
          )}
          <button
            type="button"
            className="ml-auto rounded px-3 py-1.5 text-sm text-red-700 hover:bg-red-50"
            onClick={() => {
              if (window.confirm(`Delete "${detail.data.sticky.summary}"? This cannot be undone.`)) remove.mutate();
            }}
          >
            Delete
          </button>
        </div>
      )}
    </aside>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-stone-500 mb-1">{label}</div>
      {children}
    </div>
  );
}

function PanelBody({
  detail,
  threshold,
  onPatch,
  onSourcesChanged,
  onError,
}: {
  detail: StickyDetailDto;
  threshold: number;
  onPatch: (p: UpdateStickyInput) => void;
  onSourcesChanged: () => void;
  onError: (e: Error) => void;
}) {
  const s = detail.sticky;
  const readOnly = s.status !== "open";
  const [summary, setSummary] = useState(s.summary);
  const [project, setProject] = useState(s.project ?? "");
  const [editingDetails, setEditingDetails] = useState(false);
  const [details, setDetails] = useState(s.details);
  const projects = useQuery({ queryKey: keys.projects, queryFn: api.projects });
  const quadrant = quadrantInfo(quadrantOf(s.urgency, s.importance, threshold));

  const saveSummary = () => {
    const v = summary.trim();
    if (!v) setSummary(s.summary);
    else if (v !== s.summary) onPatch({ summary: v });
  };

  return (
    <>
      <Field label="Summary">
        <input
          aria-label="Summary"
          className="w-full rounded border border-stone-300 px-2 py-1.5 text-base font-medium disabled:bg-stone-50"
          value={summary}
          maxLength={MAX_SUMMARY_LENGTH}
          disabled={readOnly}
          onChange={(e) => setSummary(e.target.value)}
          onBlur={saveSummary}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        {readOnly && s.completedAt && (
          <p className="text-xs text-emerald-700 mt-1">Done {dateTimeLabel(s.completedAt)}</p>
        )}
      </Field>

      <Field label={`Priority · ${quadrant.number} ${quadrant.label}`}>
        <ScoreRow label="Urgency" value={s.urgency} threshold={threshold} disabled={readOnly} onChange={(v) => onPatch({ urgency: v })} />
        <ScoreRow label="Importance" value={s.importance} threshold={threshold} disabled={readOnly} onChange={(v) => onPatch({ importance: v })} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Deadline">
          <div className="flex items-center gap-1">
            <input
              type="date"
              aria-label="Deadline"
              className="w-full rounded border border-stone-300 px-2 py-1 text-sm disabled:bg-stone-50"
              value={s.deadline ?? ""}
              disabled={readOnly}
              onChange={(e) => onPatch({ deadline: e.target.value || null })}
            />
          </div>
          {s.deadline && (
            <p className={`text-xs mt-1 ${deadlineLabel(s.deadline).tone === "overdue" ? "text-red-700" : "text-stone-500"}`}>
              {deadlineLabel(s.deadline).text}
            </p>
          )}
        </Field>
        <Field label="Project">
          <input
            aria-label="Project"
            list="dwhite-projects"
            className="w-full rounded border border-stone-300 px-2 py-1 text-sm disabled:bg-stone-50"
            value={project}
            disabled={readOnly}
            placeholder="None"
            onChange={(e) => setProject(e.target.value)}
            onBlur={() => project.trim() !== (s.project ?? "") && onPatch({ project: project.trim() })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <datalist id="dwhite-projects">
            {projects.data?.map((p) => <option key={p} value={p} />)}
          </datalist>
        </Field>
      </div>

      <Field label="Details">
        {editingDetails ? (
          <div>
            <textarea
              aria-label="Details"
              autoFocus
              className="w-full h-48 rounded border border-stone-300 px-2 py-1.5 text-sm font-mono"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Markdown supported"
            />
            <div className="flex gap-2 mt-1">
              <button
                type="button"
                className="rounded bg-stone-800 text-white px-3 py-1 text-sm"
                onClick={() => {
                  setEditingDetails(false);
                  if (details !== s.details) onPatch({ details });
                }}
              >
                Save
              </button>
              <button
                type="button"
                className="rounded px-3 py-1 text-sm hover:bg-stone-100"
                onClick={() => {
                  setDetails(s.details);
                  setEditingDetails(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`markdown text-sm rounded min-h-10 px-2 py-1.5 ${readOnly ? "" : "cursor-text hover:bg-stone-50"}`}
            onClick={(e) => {
              if (readOnly || (e.target as Element).closest("a")) return;
              setEditingDetails(true);
            }}
          >
            {s.details ? (
              <Markdown components={{ a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>
                {s.details}
              </Markdown>
            ) : (
              <span className="text-stone-400">{readOnly ? "No details" : "Add details…"}</span>
            )}
          </div>
        )}
      </Field>

      <Sources detail={detail} readOnly={readOnly} onChanged={onSourcesChanged} onError={onError} />

      {detail.aiRationale && (
        <Field label="Why the AI placed it here">
          <p className="text-sm text-stone-700 whitespace-pre-wrap">{detail.aiRationale}</p>
        </Field>
      )}

      <Field label="History">
        <ol className="text-sm space-y-1">
          {detail.activity.map((a) => (
            <li key={a.id} className="flex gap-2">
              <span className="text-stone-400 shrink-0 tabular-nums">{dateTimeLabel(a.at)}</span>
              <div className="min-w-0 text-stone-700">
                {describeActivity(a)}
                {a.type === "completed" && typeof a.data?.comment === "string" && (
                  <p className="mt-0.5 whitespace-pre-wrap break-words rounded bg-emerald-50 px-2 py-1 text-emerald-900">{a.data.comment}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Field>
    </>
  );
}

function Sources({
  detail,
  readOnly,
  onChanged,
  onError,
}: {
  detail: StickyDetailDto;
  readOnly: boolean;
  onChanged: () => void;
  onError: (e: Error) => void;
}) {
  const id = detail.sticky.id;
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const add = useMutation({
    mutationFn: () => api.addSource(id, url.trim(), title.trim()),
    onSuccess: () => {
      setUrl("");
      setTitle("");
      onChanged();
    },
    onError,
  });
  const remove = useMutation({ mutationFn: (sourceId: number) => api.removeSource(id, sourceId), onSuccess: onChanged, onError });

  return (
    <Field label="Sources">
      {detail.sources.length === 0 && <p className="text-sm text-stone-400 mb-2">No links yet</p>}
      <ul className="space-y-1 mb-2">
        {detail.sources.map((src) => (
          <li key={src.id} className="group flex items-center gap-2 text-sm">
            <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-xs text-stone-600">
              {SOURCE_LABELS[src.source] ?? "Link"}
            </span>
            {src.url ? (
              <a href={src.url} target="_blank" rel="noopener noreferrer" className="truncate text-sky-700 hover:underline">
                {src.title || src.url}
              </a>
            ) : (
              <span className="truncate">{src.title}</span>
            )}
            <button
              type="button"
              aria-label={`Remove link ${src.title}`}
              className="ml-auto opacity-0 group-hover:opacity-100 text-stone-400 hover:text-red-700"
              onClick={() => remove.mutate(src.id)}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      {detail.sticky.status !== "merged" && (
        <>
          <form
            className="flex flex-col gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim()) add.mutate();
            }}
          >
            <div className="flex gap-1">
              <input
                aria-label="Link URL"
                type="url"
                required
                placeholder="https://…"
                className="flex-1 min-w-0 rounded border border-stone-300 px-2 py-1 text-sm"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <button type="submit" className="rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-100" disabled={add.isPending}>
                Add
              </button>
            </div>
            {url && (
              <input
                aria-label="Link title"
                placeholder="Title (optional)"
                className="rounded border border-stone-300 px-2 py-1 text-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </form>
          {readOnly && <p className="text-xs text-stone-400 mt-1">Links can still be added to done stickies.</p>}
        </>
      )}
    </Field>
  );
}
