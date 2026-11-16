import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { RESET_CONFIRMATION, type ResetPart, type ResetResultDto } from "../../shared/api";

const PARTS: Array<{ id: ResetPart; label: string; help: string }> = [
  { id: "stickies", label: "Stickies and archive", help: "Every open and done sticky, its links and its history. Numbering starts again at #1." },
  { id: "profile", label: "About me and profile", help: "Name, About me, time zone, scan sources and focus limit. The welcome screen comes back." },
  { id: "inbox", label: "Inbox and scan history", help: "All proposals and answers. The next scan looks back the default number of days." },
  { id: "reviews", label: "Daily reviews", help: "End-of-day summaries." },
  { id: "backups", label: "Backups", help: "The backup files inside Dwhite. Copies you saved with npm run backup are not touched." },
];

/** Removes chosen data, e.g. before handing this Dwhite to someone else. */
export function StartFresh() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<ResetPart[]>(["stickies", "profile", "inbox", "reviews"]);
  const [confirm, setConfirm] = useState("");
  const [result, setResult] = useState<ResetResultDto | null>(null);

  // Proposals point at stickies, so removing stickies removes the inbox too.
  const effective = chosen.includes("stickies") && !chosen.includes("inbox") ? [...chosen, "inbox" as const] : chosen;
  const toggle = (id: ResetPart) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const reset = useMutation({
    mutationFn: () => api.reset(effective, confirm),
    onSuccess: (r) => {
      setResult(r);
      setConfirm("");
      setOpen(false);
      void qc.invalidateQueries();
    },
  });

  return (
    <section aria-label="Start fresh" className="mt-10 rounded border border-rose-200 bg-white p-4">
      <h3 className="font-semibold">Start fresh</h3>
      <p className="mt-1 text-sm text-stone-600">
        Removes data from this Dwhite, for example before someone else starts using it. You choose what goes.
      </p>

      {result && (
        <p role="status" className="mt-2 text-sm text-emerald-800">
          Done. {result.backupFile ? `A copy of everything from before is in the backups folder (${result.backupFile}).` : ""}
          {result.backupsDeleted ? ` ${result.backupsDeleted} backup file(s) deleted.` : ""}
        </p>
      )}

      {!open ? (
        <button type="button" className="mt-3 rounded border border-rose-300 px-3 py-1.5 text-sm text-rose-800 hover:bg-rose-50" onClick={() => setOpen(true)}>
          Start fresh…
        </button>
      ) : (
        <div className="mt-3 space-y-3">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Remove</legend>
            {PARTS.map((p) => {
              const forced = p.id === "inbox" && chosen.includes("stickies");
              return (
                <label key={p.id} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={p.label}
                    checked={effective.includes(p.id)}
                    disabled={forced}
                    onChange={() => toggle(p.id)}
                  />
                  <span>
                    <span className="font-medium">{p.label}</span>
                    {forced && <span className="text-stone-500"> (removed with the stickies)</span>}
                    <span className="block text-xs text-stone-500">{p.help}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          <p className="text-sm text-stone-700">
            {effective.includes("backups")
              ? "Backups are included, so this cannot be undone."
              : "Dwhite saves a backup first, so you can restore it with npm run restore."}
          </p>

          <label className="block text-sm">
            Type <span className="font-mono font-semibold">{RESET_CONFIRMATION}</span> to confirm
            <input
              aria-label="Confirmation"
              className="mt-1 block w-60 rounded border border-stone-300 px-2 py-1.5 font-mono text-sm"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={effective.length === 0 || confirm !== RESET_CONFIRMATION || reset.isPending}
              className="rounded bg-rose-700 px-3 py-1.5 text-sm text-white disabled:opacity-50"
              onClick={() => reset.mutate()}
            >
              Remove selected data
            </button>
            <button type="button" className="text-sm text-stone-600 underline" onClick={() => setOpen(false)}>
              Cancel
            </button>
            {reset.isError && <span className="text-sm text-red-700">{reset.error.message}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
