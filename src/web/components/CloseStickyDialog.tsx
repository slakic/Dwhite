import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MAX_COMMENT_LENGTH, type StickyDto } from "../../shared/api";
import { api } from "../api";

interface Props {
  id: number;
  summary: string;
  onClosed: (s: StickyDto) => void;
  onCancel: () => void;
}

/** Asks for the comment a sticky needs before it can be marked done. */
export function CloseStickyDialog({ id, summary, onClosed, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [comment, setComment] = useState("");
  const close = useMutation({ mutationFn: () => api.complete(id, comment.trim()), onSuccess: onClosed });
  const ready = comment.trim() !== "" && !close.isPending;

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label="Mark done"
      className="m-auto w-[420px] max-w-[calc(100vw-2rem)] rounded-lg bg-white p-4 text-stone-900 shadow-xl backdrop:bg-black/30"
      onClose={onCancel}
      // Escape closes this dialog only, not the details panel behind it.
      onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) close.mutate();
        }}
      >
        <p className="font-medium break-words">
          Mark #{id} {summary} done
        </p>
        <label className="mt-3 block text-sm text-stone-600">
          Closing comment
          <textarea
            autoFocus
            required
            className="mt-1 h-24 w-full rounded border border-stone-300 px-2 py-1.5 text-sm text-stone-900"
            maxLength={MAX_COMMENT_LENGTH}
            placeholder="What was the outcome?"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (ready) close.mutate();
              }
            }}
          />
        </label>
        <p className="mt-1 text-xs text-stone-500">Required. It is kept in the sticky's history. Ctrl+Enter saves.</p>
        {close.isError && (
          <p role="alert" className="mt-2 rounded bg-red-50 px-2 py-1 text-sm text-red-800">
            {close.error.message}
          </p>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" className="rounded px-3 py-1.5 text-sm hover:bg-stone-100" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={!ready}
            className="rounded bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Mark done
          </button>
        </div>
      </form>
    </dialog>
  );
}
