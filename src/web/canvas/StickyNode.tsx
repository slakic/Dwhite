import { useEffect, useRef, useState } from "react";
import type { Node, NodeProps } from "@xyflow/react";
import { MAX_SUMMARY_LENGTH, STICKY_HEIGHT, STICKY_WIDTH } from "../../shared/board";

export interface StickyData extends Record<string, unknown> {
  summary: string;
  /** True for a sticky being typed that is not saved yet. */
  draft?: boolean;
  onCommit: (summary: string) => void;
  onCancel: () => void;
  onDelete: () => void;
}

export type StickyNodeType = Node<StickyData, "sticky">;

export function StickyNode({ data, selected }: NodeProps<StickyNodeType>) {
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

  return (
    <div
      data-testid="sticky"
      data-summary={data.summary}
      className={`group relative rounded-sm bg-yellow-200 shadow-md p-3 text-stone-900 ${
        selected ? "ring-2 ring-stone-500" : ""
      }`}
      style={{ width: STICKY_WIDTH, height: STICKY_HEIGHT }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditing(true);
      }}
    >
      {editing ? (
        <textarea
          ref={inputRef}
          aria-label="Sticky summary"
          className="nodrag nowheel w-full h-full resize-none bg-transparent outline-none text-sm leading-snug"
          maxLength={MAX_SUMMARY_LENGTH}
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
          <p className="text-sm leading-snug line-clamp-4 break-words pr-4">{data.summary}</p>
          <button
            type="button"
            aria-label="Delete sticky"
            title="Delete"
            className="nodrag absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded text-stone-500 hover:bg-yellow-300 hover:text-stone-900"
            onClick={(e) => {
              e.stopPropagation();
              data.onDelete();
            }}
          >
            ×
          </button>
        </>
      )}
    </div>
  );
}
