import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { keys, useRefreshAll } from "../queries";
import { SOURCE_LABELS, dateTimeLabel } from "../format";
import type { StickyDto } from "../../shared/api";
import type { BatchDto, ProposalDto, ProposalEdits } from "../../shared/proposals";
import { ProposalCard, needsReview } from "./ProposalCard";
import { EMPTY_PREVIEW, previewFor, type BoardPreview } from "./preview";

interface Props {
  stickies: StickyDto[];
  threshold: number;
  onPreview: (preview: BoardPreview) => void;
  onClose: () => void;
}

/** Proposal inbox beside the canvas. Hover or select a proposal to see it on the board. */
export function InboxPanel({ stickies, threshold, onPreview, onClose }: Props) {
  // Kept fresh by useLiveUpdates (refetched when the change version moves).
  const batches = useQuery({ queryKey: keys.proposals, queryFn: api.proposals });
  const refresh = useRefreshAll();
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [edits, setEdits] = useState<{ id: number; edits: ProposalEdits } | null>(null);
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const all = useMemo(() => batches.data?.flatMap((b) => b.proposals) ?? [], [batches.data]);
  // Preview priority: the proposal being edited, then the hovered one, then the selected one.
  // Ids of proposals that were just decided (and removed without a mouseleave) are ignored.
  const live = (id: number | null | undefined) => (id != null && all.some((p) => p.id === id) ? id : null);
  const focusId = live(edits?.id) ?? live(hoveredId) ?? live(selectedId);
  const focused = all.find((p) => p.id === focusId);

  useEffect(() => {
    onPreview(
      focused ? previewFor(focused, stickies, threshold, edits?.id === focused.id ? edits.edits : undefined) : EMPTY_PREVIEW,
    );
  }, [focused, stickies, threshold, edits, onPreview]);

  useEffect(() => () => onPreview(EMPTY_PREVIEW), [onPreview]);

  const run = async (ids: number[], action: (id: number) => Promise<{ ok: boolean; error?: string; notes?: string[] }>) => {
    setBusy((b) => new Set([...b, ...ids]));
    const failed: Record<number, string> = {};
    const notes: string[] = [];
    let ok = 0;
    for (const id of ids) {
      try {
        const r = await action(id);
        if (r.ok) ok++;
        else failed[id] = r.error ?? "Failed";
        notes.push(...(r.notes ?? []));
      } catch (e) {
        failed[id] = e instanceof Error ? e.message : String(e);
      }
    }
    setErrors((prev) => {
      const next = { ...prev };
      for (const id of ids) delete next[id];
      return { ...next, ...failed };
    });
    setBusy((b) => new Set([...b].filter((x) => !ids.includes(x))));
    if (ids.includes(selectedId ?? -1) && !failed[selectedId!]) setSelectedId(null);
    if (edits && ids.includes(edits.id) && !failed[edits.id]) setEdits(null);
    refresh();
    return { ok, failed: Object.keys(failed).length, notes };
  };

  const accept = (p: ProposalDto, e?: ProposalEdits, force?: boolean) =>
    run([p.id], (id) => api.acceptProposal(id, e, force)).then((r) => r.notes.length && setNotice(r.notes.join(" ")));
  const reject = (p: ProposalDto) => run([p.id], (id) => api.rejectProposal(id));

  const acceptAll = async (b: BatchDto) => {
    const ready = b.proposals.filter((p) => !needsReview(p)).map((p) => p.id);
    const skipped = b.proposals.length - ready.length;
    const r = await run(ready, (id) => api.acceptProposal(id));
    setNotice(
      `Accepted ${r.ok}${r.failed ? `, ${r.failed} failed` : ""}${skipped ? `, ${skipped} need${skipped === 1 ? "s" : ""} your review` : ""}.`,
    );
  };
  const rejectAll = async (b: BatchDto) => {
    if (!window.confirm(`Reject all ${b.proposals.length} proposals in this batch?`)) return;
    const r = await run(
      b.proposals.map((p) => p.id),
      (id) => api.rejectProposal(id),
    );
    setNotice(`Rejected ${r.ok}.`);
  };

  return (
    <aside aria-label="Inbox" className="w-[380px] max-w-full h-full shrink-0 bg-stone-50 border-r border-stone-300 flex flex-col">
      <div className="flex items-center justify-between px-4 h-11 border-b border-stone-200 bg-white shrink-0">
        <span className="font-medium">Inbox</span>
        <button type="button" aria-label="Close inbox" className="w-7 h-7 rounded hover:bg-stone-100" onClick={onClose}>
          ✕
        </button>
      </div>
      {notice && (
        <div role="status" aria-label="Inbox notice" className="mx-3 mt-3 flex items-start gap-2 rounded bg-sky-50 px-3 py-2 text-sm text-sky-900">
          <span className="flex-1">{notice}</span>
          <button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {batches.isError && <p className="text-sm text-red-700">{batches.error.message}</p>}
        {batches.data?.length === 0 && (
          <div className="text-sm text-stone-500 space-y-2 p-2">
            <p>No proposals waiting.</p>
            <p>
              Ask Claude, for example: <em>“Scan Slack for new tasks for Dwhite”</em> or <em>“Add this to Dwhite: …”</em>.
            </p>
          </div>
        )}
        {batches.data?.map((b) => (
          <section key={b.id} aria-label={`Batch ${b.id}`} className="space-y-2">
            <header className="space-y-1">
              <div className="flex items-baseline gap-2">
                <h3 className="text-sm font-semibold">{b.scopeNote || (b.origin === "button" ? "What's new" : "From Claude")}</h3>
                <span className="ml-auto shrink-0 text-xs text-stone-500">{dateTimeLabel(b.createdAt)}</span>
              </div>
              {b.sourcesScanned.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {b.sourcesScanned.map((s, i) => (
                    <span
                      key={i}
                      title={s.error ?? s.status}
                      className={`rounded px-1.5 py-0.5 text-xs ${
                        s.status === "ok" ? "bg-emerald-50 text-emerald-800" : s.status === "partial" ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800"
                      }`}
                    >
                      {SOURCE_LABELS[s.source] ?? s.source} {s.status === "ok" ? "✓" : s.status === "partial" ? "partial" : "failed"}
                    </span>
                  ))}
                </div>
              )}
              {b.proposals.length > 1 && (
                <div className="space-y-1">
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      className="whitespace-nowrap rounded bg-emerald-600 px-2 py-1 text-white hover:bg-emerald-700"
                      onClick={() => void acceptAll(b)}
                    >
                      Accept all
                    </button>
                    <button
                      type="button"
                      className="whitespace-nowrap rounded border border-red-300 bg-white px-2 py-1 text-red-700 hover:bg-red-50 hover:border-red-400"
                      onClick={() => void rejectAll(b)}
                    >
                      Reject all
                    </button>
                  </div>
                  {b.proposals.some(needsReview) && (
                    <p className="text-xs text-stone-500">Accept all skips questions, warnings and changed stickies.</p>
                  )}
                </div>
              )}
            </header>
            <ul className="space-y-2">
              {b.proposals.map((p) => (
                <ProposalCard
                  key={p.id}
                  proposal={p}
                  stickies={stickies}
                  threshold={threshold}
                  busy={busy.has(p.id)}
                  error={errors[p.id]}
                  selected={selectedId === p.id}
                  onSelect={() => setSelectedId((cur) => (cur === p.id ? null : p.id))}
                  onHover={(h) => setHoveredId(h ? p.id : null)}
                  onEditsChange={(e) => setEdits(e ? { id: p.id, edits: e } : null)}
                  onAccept={(e, force) => void accept(p, e, force)}
                  onReject={() => void reject(p)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
