import { useEffect, useRef, useState } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { MAX_DETAILS_LENGTH } from "../../shared/api";
import { MAX_SUMMARY_LENGTH, STICKY_HEIGHT, STICKY_WIDTH } from "../../shared/board";
import { deadlineLabel } from "../format";

export interface StickyData extends Record<string, unknown> {
  /** Sticky number, shown on the card (undefined for an unsaved draft). */
  stickyId?: number;
  summary: string;
  deadline?: string | null;
  project?: string | null;
  sourceCount?: number;
  /** Open in the detail panel. */
  active?: boolean;
  /** Affected by the proposal being previewed in the inbox. */
  highlight?: boolean;
  /** In today's focus. */
  focus?: boolean;
  /** True for a sticky being typed that is not saved yet. */
  draft?: boolean;
  onCommit: (summary: string) => void;
  onCancel: () => void;
  onComplete: () => void;
  onDelete: () => void;
}

export type StickyNodeType = Node<StickyData, "sticky">;

const hiddenHandle = { opacity: 0, pointerEvents: "none" as const };

const TONES = {
  overdue: "bg-red-600 text-white",
  soon: "bg-amber-500 text-white",
  later: "bg-yellow-300 text-stone-700",
};

export function StickyNode({ data }: NodeProps<StickyNodeType>) {
  const [editing, setEditing] = useState(Boolean(data.draft));
  const [text, setText] = useState(data.summary);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Enter/Escape and the blur that follows must only finish the edit once.
  const finishedRef = useRef(false);

  useEffect(() => {
    if (!editing) return;
    finishedRef.current = false;
    // React Flow keeps a new node hidden until it is measured, and focus() on a hidden
    // element is ignored, so retry for a few frames until the textarea actually has focus.
    let frame = 0;
    let tries = 0;
    const tryFocus = () => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      if (document.activeElement === el) el.select();
      else if (++tries < 30) frame = requestAnimationFrame(tryFocus);
    };
    frame = requestAnimationFrame(tryFocus);
    return () => cancelAnimationFrame(frame);
  }, [editing]);

  useEffect(() => {
    if (!editing) setText(data.summary);
  }, [data.summary, editing]);

  const finish = (save: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const value = text.trim();
    setEditing(false);
    if (save && value && value !== data.summary) data.onCommit(value);
    else if (!save || !value) data.onCancel();
  };

  const deadline = data.deadline ? deadlineLabel(data.deadline) : null;
  const hasBadges = Boolean(data.focus || deadline || data.project || data.sourceCount);

  return (
    <div
      data-testid="sticky"
      data-summary={data.summary}
      className={`group relative flex flex-col rounded-sm bg-yellow-200 shadow-md p-3 text-stone-900 ${
        data.highlight ? "ring-4 ring-sky-500" : data.active ? "ring-2 ring-stone-700" : ""
      }`}
      data-highlight={data.highlight ? "true" : undefined}
      style={{ width: STICKY_WIDTH, height: STICKY_HEIGHT }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditing(true);
      }}
    >
      <Handle type="source" position={Position.Right} isConnectable={false} style={hiddenHandle} />
      <Handle type="target" position={Position.Left} isConnectable={false} style={hiddenHandle} />
      {editing ? (
        <textarea
          ref={inputRef}
          aria-label="Sticky summary"
          className="nodrag nowheel w-full h-full resize-none bg-transparent outline-none text-[15px] leading-snug"
          // A new sticky takes any length: Board keeps the start as the summary and the whole text as details.
          maxLength={data.draft ? MAX_DETAILS_LENGTH : MAX_SUMMARY_LENGTH}
          title={data.draft ? `Text past ${MAX_SUMMARY_LENGTH} characters goes to the details` : undefined}
          placeholder="What needs doing?"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\n/g, " "))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true);
            } else if (e.key === "Escape") {
              finish(false);
            }
          }}
          onBlur={() => finish(true)}
        />
      ) : (
        <>
          <p className={`text-[15px] leading-snug break-words pr-10 ${hasBadges ? "line-clamp-3" : "line-clamp-4"}`}>
            {data.stickyId !== undefined && (
              <span data-testid="sticky-number" className="mr-1 font-semibold text-stone-500">
                #{data.stickyId}
              </span>
            )}
            {data.summary}
          </p>
          {hasBadges && (
            <div className="mt-auto flex items-center gap-1 text-xs leading-none min-w-0">
              {data.focus && (
                <span data-testid="focus-badge" className="shrink-0 rounded bg-rose-600 px-1.5 py-1 text-white" title="In today's focus">
                  ★ Focus
                </span>
              )}
              {deadline && (
                <span className={`shrink-0 rounded px-1.5 py-1 ${TONES[deadline.tone]}`} title={`Deadline ${data.deadline}`}>
                  {deadline.text}
                </span>
              )}
              {data.project && (
                <span className="truncate rounded bg-yellow-300 px-1.5 py-1 text-stone-700" title={`Project ${data.project}`}>
                  {data.project}
                </span>
              )}
              {Boolean(data.sourceCount) && (
                <span
                  className="ml-auto shrink-0 flex items-center gap-0.5 text-stone-600"
                  title={`${data.sourceCount} source link(s)`}
                  data-testid="source-count"
                >
                  <LinkIcon />
                  {data.sourceCount! > 1 ? data.sourceCount : ""}
                </span>
              )}
            </div>
          )}
          <div className="nodrag absolute top-1 right-1 flex opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              aria-label="Mark done"
              title="Mark done"
              className="w-6 h-6 rounded text-emerald-700 hover:bg-yellow-300"
              onClick={(e) => {
                e.stopPropagation();
                data.onComplete();
              }}
            >
              ✓
            </button>
            <button
              type="button"
              aria-label="Delete sticky"
              title="Delete"
              className="w-6 h-6 rounded text-stone-500 hover:bg-yellow-300 hover:text-stone-900"
              onClick={(e) => {
                e.stopPropagation();
                data.onDelete();
              }}
            >
              ×
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function LinkIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
      <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
    </svg>
  );
}
