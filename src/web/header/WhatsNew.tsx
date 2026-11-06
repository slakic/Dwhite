import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { keys } from "../queries";
import { SCAN_TARGETS, type ScanTarget } from "../../shared/api";
import { SOURCE_LABELS } from "../format";

async function copyText(text: string, fallback: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API can be blocked (e.g. page not focused): fall back to selecting the text.
    if (!fallback) return false;
    fallback.select();
    return document.execCommand("copy");
  }
}

/**
 * "What's new": copies a ready-made scan request (with each source's last-scanned time) for
 * pasting into Claude Desktop. Proposals then arrive in the inbox.
 */
export function WhatsNew() {
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<ScanTarget[] | null>(null);
  const [project, setProject] = useState("");
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const textRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const profile = useQuery({ queryKey: keys.profile, queryFn: api.profile });
  const projects = useQuery({ queryKey: keys.projects, queryFn: api.projects, enabled: open });

  const chosen = sources ?? profile.data?.scanSources ?? ["slack"];
  const prompt = useQuery({
    queryKey: ["scan-prompt", chosen, project],
    queryFn: () => api.scanPrompt({ sources: chosen, project: project || undefined }),
    enabled: open && chosen.length > 0,
  });

  // Copy as soon as the popover opens with the default prompt.
  const autoCopied = useRef(false);
  useEffect(() => {
    if (open && prompt.data && !autoCopied.current) {
      autoCopied.current = true;
      void copyText(prompt.data.text, textRef.current).then((ok) => setStatus(ok ? "copied" : "failed"));
    }
  }, [open, prompt.data]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleSource = (s: ScanTarget) => {
    setStatus("idle");
    setSources(chosen.includes(s) ? chosen.filter((x) => x !== s) : SCAN_TARGETS.filter((x) => x === s || chosen.includes(x)));
  };

  return (
    <div className="relative" ref={popRef}>
      <button
        type="button"
        aria-expanded={open}
        className="rounded border border-sky-600 px-3 py-1 text-sm text-sky-700 hover:bg-sky-50"
        onClick={() => {
          autoCopied.current = false;
          setStatus("idle");
          setOpen((o) => !o);
        }}
      >
        What's new
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="What's new"
          className="absolute left-0 top-9 z-50 w-[460px] rounded-lg border border-stone-200 bg-white p-4 shadow-xl space-y-3"
        >
          <p className="text-sm text-stone-700">
            Paste this into <strong>Claude Desktop</strong>. Claude reads your tools, and its proposals appear in the Inbox for review.
          </p>
          <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            <legend className="sr-only">Sources to scan</legend>
            {SCAN_TARGETS.map((s) => (
              <label key={s} className="flex items-center gap-1">
                <input type="checkbox" checked={chosen.includes(s)} onChange={() => toggleSource(s)} />
                {SOURCE_LABELS[s]}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-stone-600">
            Project
            <select
              aria-label="Scan project"
              className="rounded border border-stone-300 px-2 py-1"
              value={project}
              onChange={(e) => {
                setStatus("idle");
                setProject(e.target.value);
              }}
            >
              <option value="">All</option>
              {projects.data?.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          {chosen.length === 0 ? (
            <p className="text-sm text-amber-800">Pick at least one source.</p>
          ) : (
            <textarea
              ref={textRef}
              aria-label="Scan request"
              readOnly
              className="w-full h-48 rounded border border-stone-300 bg-stone-50 px-2 py-1.5 font-mono text-xs"
              value={prompt.data?.text ?? "Loading…"}
            />
          )}
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!prompt.data || chosen.length === 0}
              className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-700 disabled:opacity-50"
              onClick={() =>
                prompt.data && void copyText(prompt.data.text, textRef.current).then((ok) => setStatus(ok ? "copied" : "failed"))
              }
            >
              Copy
            </button>
            <span role="status" className="text-sm">
              {status === "copied" && <span className="text-emerald-700">Copied. Paste it into Claude Desktop.</span>}
              {status === "failed" && <span className="text-red-700">Couldn't copy; select the text and copy it.</span>}
            </span>
          </div>
          <p className="text-xs text-stone-500">
            Also available in Claude Desktop's prompt menu as “Dwhite: what's new”. Change the default sources on the About me page.
          </p>
        </div>
      )}
    </div>
  );
}
