import { useState, type ReactNode } from "react";
import { MAX_COMMENT_LENGTH, type StickyDto } from "../../shared/api";
import type { ProposalDto, ProposalEdits } from "../../shared/proposals";
import { MAX_SUMMARY_LENGTH, quadrantInfo, quadrantOf } from "../../shared/board";
import { ScoreRow } from "../components/ScoreRow";
import { SOURCE_LABELS, deadlineLabel } from "../format";

const KIND_LABELS: Record<ProposalDto["kind"], { text: string; tone: string }> = {
  create: { text: "New", tone: "bg-emerald-100 text-emerald-800" },
  update: { text: "Update", tone: "bg-sky-100 text-sky-800" },
  move: { text: "Reprioritize", tone: "bg-violet-100 text-violet-800" },
  merge: { text: "Merge", tone: "bg-amber-100 text-amber-800" },
  complete: { text: "Done?", tone: "bg-emerald-100 text-emerald-800" },
  set_focus: { text: "Focus", tone: "bg-rose-100 text-rose-800" },
  question: { text: "Question", tone: "bg-stone-200 text-stone-800" },
};

/** Proposals that bulk "Accept all" skips because they need a closer look. */
export function needsReview(p: ProposalDto): boolean {
  return p.status === "stale" || p.kind === "question" || p.kind === "complete" || p.warnings.length > 0;
}

interface Props {
  proposal: ProposalDto;
  stickies: StickyDto[];
  threshold: number;
  busy: boolean;
  error?: string;
  selected: boolean;
  onSelect: () => void;
  onHover: (hovering: boolean) => void;
  onEditsChange: (edits: ProposalEdits | null) => void;
  onAccept: (edits?: ProposalEdits, force?: boolean) => void;
  onReject: () => void;
}

export function ProposalCard(props: Props) {
  const { proposal: p, stickies, threshold } = props;
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<ProposalEdits>({});
  const [answer, setAnswer] = useState("");
  // Closing needs a comment: start from Claude's evidence, for the user to keep or rewrite.
  const [comment, setComment] = useState(String(p.payload.comment ?? p.rationale));
  const kind = KIND_LABELS[p.kind];
  const stale = p.status === "stale";

  const changeEdits = (next: ProposalEdits) => {
    setEdits(next);
    props.onEditsChange(next);
  };
  const stopEditing = () => {
    setEditing(false);
    setEdits({});
    props.onEditsChange(null);
  };

  return (
    <li
      data-testid="proposal"
      data-kind={p.kind}
      aria-label={`${kind.text}: ${titleOf(p, stickies)}`}
      className={`rounded border bg-white p-3 text-sm ${props.selected ? "border-sky-500 ring-1 ring-sky-500" : "border-stone-200"}`}
      onMouseEnter={() => props.onHover(true)}
      onMouseLeave={() => props.onHover(false)}
      onClick={(e) => {
        if (!(e.target as Element).closest("button, input, textarea, a, label")) props.onSelect();
      }}
    >
      <div className="flex items-start gap-2">
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${kind.tone}`}>{kind.text}</span>
        <span className="font-medium leading-snug">{titleOf(p, stickies)}</span>
      </div>

      <div className="mt-1.5 space-y-1 text-stone-700">
        <Summary p={p} stickies={stickies} threshold={threshold} />
      </div>

      {p.rationale && <p className="mt-1.5 text-xs text-stone-500 line-clamp-3" title={p.rationale}>Why: {p.rationale}</p>}

      {p.sources.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {p.sources.map((s, i) => (
            <li key={i} className="flex items-center gap-1.5 text-xs">
              <span className="rounded bg-stone-100 px-1 text-stone-600">{SOURCE_LABELS[s.source] ?? "Link"}</span>
              {s.url ? (
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="truncate text-sky-700 hover:underline">
                  {s.title}
                </a>
              ) : (
                <span className="truncate">{s.title}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {(p.warnings.length > 0 || stale || props.error) && (
        <ul className="mt-2 space-y-1">
          {stale && (
            <li className="rounded bg-red-50 px-2 py-1 text-xs text-red-800">The sticky changed after this was proposed. Check it before accepting.</li>
          )}
          {p.warnings.map((w, i) => (
            <li key={i} className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
              {w.message}
            </li>
          ))}
          {props.error && !stale && <li className="rounded bg-red-50 px-2 py-1 text-xs text-red-800">{props.error}</li>}
        </ul>
      )}

      {editing && (
        <EditForm p={p} stickies={stickies} threshold={threshold} edits={edits} onChange={changeEdits} />
      )}

      {p.kind === "complete" && (
        <label className="mt-2 block text-xs text-stone-600">
          Closing comment
          <textarea
            className="mt-0.5 h-16 w-full rounded border border-stone-300 px-2 py-1 text-sm text-stone-900"
            maxLength={MAX_COMMENT_LENGTH}
            placeholder="What was the outcome?"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </label>
      )}

      {p.kind === "question" ? (
        <form
          className="mt-2 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (answer.trim()) props.onAccept({ answer: answer.trim() });
          }}
        >
          <input
            aria-label="Answer"
            className="flex-1 min-w-0 rounded border border-stone-300 px-2 py-1 text-sm"
            placeholder="Your answer"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
          />
          <button type="submit" disabled={props.busy || !answer.trim()} className="rounded bg-stone-800 px-2.5 py-1 text-white disabled:opacity-50">
            Answer
          </button>
          <button
            type="button"
            disabled={props.busy}
            className="rounded border border-red-300 bg-white px-2 py-1 text-red-700 hover:bg-red-50 hover:border-red-400 disabled:opacity-50"
            onClick={props.onReject}
          >
            Dismiss
          </button>
        </form>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {editing ? (
            <>
              <button
                type="button"
                disabled={props.busy}
                className="rounded bg-emerald-600 px-2.5 py-1 text-white hover:bg-emerald-700 disabled:opacity-50"
                onClick={() => props.onAccept(edits, stale)}
              >
                Save &amp; accept
              </button>
              <button type="button" className="rounded px-2.5 py-1 text-stone-600 hover:bg-stone-100" onClick={stopEditing}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={props.busy || (p.kind === "complete" && !comment.trim())}
                className="rounded bg-emerald-600 px-2.5 py-1 text-white hover:bg-emerald-700 disabled:opacity-50"
                onClick={() => props.onAccept(p.kind === "complete" ? { comment: comment.trim() } : undefined, stale)}
              >
                {stale ? "Accept anyway" : "Accept"}
              </button>
              {hasEditableFields(p) && (
                <button
                  type="button"
                  disabled={props.busy}
                  className="rounded border border-stone-300 px-2.5 py-1 text-stone-700 hover:bg-stone-100"
                  onClick={() => {
                    setEditing(true);
                    props.onSelect();
                  }}
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                disabled={props.busy}
                className="rounded border border-red-300 bg-white px-2.5 py-1 text-red-700 hover:bg-red-50 hover:border-red-400 disabled:opacity-50"
                onClick={props.onReject}
              >
                Reject
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function hasEditableFields(p: ProposalDto): boolean {
  return p.kind !== "complete" && p.kind !== "question";
}

function stickySummary(stickies: StickyDto[], id: unknown): string {
  const s = stickies.find((x) => x.id === id);
  return s ? `#${s.id} ${s.summary}` : `#${String(id)}`;
}

function titleOf(p: ProposalDto, stickies: StickyDto[]): string {
  if (p.kind === "create") return String(p.payload.summary ?? "");
  if (p.kind === "question") return String(p.payload.question ?? "");
  if (p.kind === "set_focus") return `Focus for ${String(p.payload.date ?? "")}`;
  return p.targetSummary ? `#${p.targetStickyId} ${p.targetSummary}` : `Sticky #${p.targetStickyId}`;
}

function Line({ children }: { children: ReactNode }) {
  return <div className="text-xs">{children}</div>;
}

function scoresLine(u: number, i: number, threshold: number) {
  const q = quadrantInfo(quadrantOf(u, i, threshold));
  return `${q.number} · ${q.label} (urgency ${u}, importance ${i})`;
}

function Summary({ p, stickies, threshold }: { p: ProposalDto; stickies: StickyDto[]; threshold: number }) {
  const d = p.payload;
  switch (p.kind) {
    case "create":
      return (
        <>
          <Line>{scoresLine(Number(d.urgency), Number(d.importance), threshold)}</Line>
          {(d.deadline || d.project) && (
            <Line>
              {d.deadline ? `Due ${deadlineLabel(String(d.deadline)).text}` : ""}
              {d.deadline && d.project ? " · " : ""}
              {d.project ? `Project ${String(d.project)}` : ""}
            </Line>
          )}
          {typeof d.details === "string" && d.details && <Line><span className="line-clamp-2 text-stone-500">{d.details}</span></Line>}
        </>
      );
    case "update": {
      const parts: string[] = [];
      if (d.summary) parts.push(`summary → "${String(d.summary)}"`);
      if (d.deadline !== undefined) parts.push(d.deadline ? `deadline → ${String(d.deadline)}` : "clear deadline");
      if (d.project !== undefined) parts.push(d.project ? `project → ${String(d.project)}` : "clear project");
      if (d.details) parts.push("replace details");
      if (p.sources.length) parts.push(`add ${p.sources.length} link${p.sources.length > 1 ? "s" : ""}`);
      return (
        <>
          {parts.length > 0 && <Line>{parts.join(" · ")}</Line>}
          {typeof d.appendDetails === "string" && (
            <Line>
              <span className="block whitespace-pre-wrap rounded bg-stone-50 px-2 py-1 text-stone-600 line-clamp-4">+ {d.appendDetails}</span>
            </Line>
          )}
        </>
      );
    }
    case "move": {
      const s = stickies.find((x) => x.id === p.targetStickyId);
      return (
        <Line>
          {s ? `${scoresLine(s.urgency, s.importance, threshold)} → ` : "→ "}
          {scoresLine(Number(d.urgency), Number(d.importance), threshold)}
        </Line>
      );
    }
    case "merge":
      return <Line>Fold in “{stickySummary(stickies, d.mergeStickyId)}”{d.summary ? `, rename to “${String(d.summary)}”` : ""}</Line>;
    case "complete":
      return <Line>Mark as done</Line>;
    case "set_focus":
      return (
        <ol className="list-decimal pl-5 text-xs">
          {(Array.isArray(d.stickyIds) ? (d.stickyIds as number[]) : []).map((id) => (
            <li key={id}>{stickySummary(stickies, id)}</li>
          ))}
        </ol>
      );
    case "question":
      return p.targetSummary ? <Line>About “{p.targetSummary}”</Line> : null;
  }
}

function EditForm({
  p,
  stickies,
  threshold,
  edits,
  onChange,
}: {
  p: ProposalDto;
  stickies: StickyDto[];
  threshold: number;
  edits: ProposalEdits;
  onChange: (e: ProposalEdits) => void;
}) {
  const d = p.payload;
  const value = <K extends keyof ProposalEdits>(k: K, fallback: unknown) => (edits[k] !== undefined ? edits[k] : fallback) as ProposalEdits[K];
  const set = (patch: ProposalEdits) => onChange({ ...edits, ...patch });
  const input = "w-full rounded border border-stone-300 px-2 py-1 text-sm";

  return (
    <div className="mt-2 space-y-2 rounded bg-stone-50 p-2" aria-label="Edit proposal">
      {(p.kind === "create" || p.kind === "update" || p.kind === "merge") && (
        <label className="block text-xs text-stone-600">
          Summary
          <input
            aria-label="Proposal summary"
            className={input}
            maxLength={MAX_SUMMARY_LENGTH}
            value={String(value("summary", d.summary ?? (p.kind === "create" ? "" : p.targetSummary ?? "")))}
            onChange={(e) => set({ summary: e.target.value })}
          />
        </label>
      )}
      {(p.kind === "create" || p.kind === "move") && (
        <>
          <ScoreRow compact label="Urgency" threshold={threshold} value={Number(value("urgency", d.urgency))} onChange={(v) => set({ urgency: v })} />
          <ScoreRow compact label="Importance" threshold={threshold} value={Number(value("importance", d.importance))} onChange={(v) => set({ importance: v })} />
        </>
      )}
      {(p.kind === "create" || p.kind === "update") && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-stone-600">
            Deadline
            <input
              type="date"
              aria-label="Proposal deadline"
              className={input}
              value={String(value("deadline", d.deadline ?? "") ?? "")}
              onChange={(e) => set({ deadline: e.target.value || null })}
            />
          </label>
          <label className="block text-xs text-stone-600">
            Project
            <input
              aria-label="Proposal project"
              className={input}
              value={String(value("project", d.project ?? "") ?? "")}
              onChange={(e) => set({ project: e.target.value })}
            />
          </label>
        </div>
      )}
      {p.kind === "create" && (
        <label className="block text-xs text-stone-600">
          Details
          <textarea
            aria-label="Proposal details"
            className={`${input} h-20`}
            value={String(value("details", d.details ?? ""))}
            onChange={(e) => set({ details: e.target.value })}
          />
        </label>
      )}
      {p.kind === "update" && typeof d.appendDetails === "string" && (
        <label className="block text-xs text-stone-600">
          Text to add
          <textarea
            aria-label="Proposal added details"
            className={`${input} h-20`}
            value={String(value("appendDetails", d.appendDetails))}
            onChange={(e) => set({ appendDetails: e.target.value })}
          />
        </label>
      )}
      {p.kind === "set_focus" && (
        <fieldset className="space-y-1">
          <legend className="text-xs text-stone-600">Keep in focus</legend>
          {(d.stickyIds as number[]).map((id) => {
            const chosen = (value("stickyIds", d.stickyIds) as number[]) ?? [];
            return (
              <label key={id} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  onChange={(e) =>
                    set({ stickyIds: e.target.checked ? [...chosen, id] : chosen.filter((x) => x !== id) })
                  }
                />
                {stickySummary(stickies, id)}
              </label>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}
