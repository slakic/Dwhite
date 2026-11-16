import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { keys } from "../queries";
import { MAX_ABOUT_ME_LENGTH, MAX_FOCUS_LIMIT, MAX_NAME_LENGTH, SCAN_TARGETS, type ScanTarget } from "../../shared/api";
import { StartFresh } from "./StartFresh";
import { SOURCE_LABELS } from "../format";

export const ABOUT_ME_TEMPLATE = `## Role
What I do and what I'm accountable for.

## Current projects and goals
- Project — goal this quarter

## People whose requests matter most
- Name — why

## Working hours
e.g. Mon–Fri 9:00–17:00, deep work in the morning
`;

/** Browser's IANA time zone, e.g. Europe/Belgrade. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Reports the browser's time zone once if Dwhite doesn't know one yet (the server runs in UTC). */
export function useReportTimeZone() {
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: keys.profile, queryFn: api.profile });
  useEffect(() => {
    if (profile.data && profile.data.timezone === null) {
      void api.saveProfile({ timezone: browserTimeZone() }).then((p) => qc.setQueryData(keys.profile, p));
    }
  }, [profile.data, qc]);
}

/** Checkboxes for the default scan sources; at least one stays selected. */
export function ScanSourceChoices({ value, onChange }: { value: ScanTarget[]; onChange: (v: ScanTarget[]) => void }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {SCAN_TARGETS.map((s) => (
        <label key={s} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            aria-label={`Scan ${SOURCE_LABELS[s]}`}
            checked={value.includes(s)}
            disabled={value.length === 1 && value.includes(s)}
            onChange={() => onChange(value.includes(s) ? value.filter((x) => x !== s) : SCAN_TARGETS.filter((x) => x === s || value.includes(x)))}
          />
          {SOURCE_LABELS[s]}
        </label>
      ))}
    </div>
  );
}

export function AboutView() {
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: keys.profile, queryFn: api.profile });
  const [name, setName] = useState<string | null>(null);
  const [focusLimit, setFocusLimit] = useState<number | null>(null);
  const [aboutMe, setAboutMe] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [scanSources, setScanSources] = useState<ScanTarget[] | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const who = name ?? profile.data?.name ?? "";
  const focus = focusLimit ?? profile.data?.focusLimit ?? 5;
  const text = aboutMe ?? profile.data?.aboutMe ?? "";
  const tz = timezone ?? profile.data?.timezone ?? browserTimeZone();
  const sources = scanSources ?? profile.data?.scanSources ?? ["slack"];
  const dirty =
    profile.data !== undefined &&
    (who !== profile.data.name ||
      focus !== profile.data.focusLimit ||
      text !== profile.data.aboutMe ||
      tz !== (profile.data.timezone ?? browserTimeZone()) ||
      sources.join() !== profile.data.scanSources.join());

  const save = useMutation({
    mutationFn: () =>
      api.saveProfile({ name: who.trim() || "Me", focusLimit: focus, aboutMe: text, timezone: tz.trim(), scanSources: sources }),
    onSuccess: (p) => {
      qc.setQueryData(keys.profile, p);
      setName(null);
      setFocusLimit(null);
      setAboutMe(null);
      setTimezone(null);
      setScanSources(null);
      setSavedAt(new Date());
    },
  });

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold">About me</h2>
          <p className="text-sm text-stone-600 mt-1">
            Claude reads this before every scan and review to judge what is important to you. Keep it short and current:
            your role, projects and goals, the people whose requests matter, and when you work.
          </p>
        </div>

        {profile.isError && <p className="text-sm text-red-700">{profile.error.message}</p>}

        <label className="block">
          <span className="text-sm font-medium">Your name</span>
          <input
            aria-label="Your name"
            className="mt-1 block w-72 rounded border border-stone-300 bg-white px-2 py-1.5 text-sm"
            value={who}
            maxLength={MAX_NAME_LENGTH}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div>
          <textarea
            aria-label="About me"
            className="w-full h-96 rounded border border-stone-300 bg-white px-3 py-2 text-sm font-mono leading-relaxed"
            value={text}
            maxLength={MAX_ABOUT_ME_LENGTH}
            placeholder={ABOUT_ME_TEMPLATE}
            onChange={(e) => setAboutMe(e.target.value)}
          />
          <div className="flex items-center gap-3 mt-1 text-xs text-stone-500">
            <span>Markdown · {text.length.toLocaleString()} / {MAX_ABOUT_ME_LENGTH.toLocaleString()}</span>
            {!text && (
              <button type="button" className="underline" onClick={() => setAboutMe(ABOUT_ME_TEMPLATE)}>
                Start from a template
              </button>
            )}
          </div>
        </div>

        <label className="block">
          <span className="text-sm font-medium">Time zone</span>
          <span className="block text-xs text-stone-500 mb-1">Decides what "today" means for focus and day summaries.</span>
          <input
            aria-label="Time zone"
            className="w-72 rounded border border-stone-300 bg-white px-2 py-1.5 text-sm"
            value={tz}
            onChange={(e) => setTimezone(e.target.value)}
          />
          {tz !== browserTimeZone() && (
            <button type="button" className="ml-2 text-sm underline text-stone-600" onClick={() => setTimezone(browserTimeZone())}>
              Use {browserTimeZone()}
            </button>
          )}
        </label>

        <label className="block">
          <span className="text-sm font-medium">Focus stickies per day</span>
          <span className="block text-xs text-stone-500 mb-1">The most Claude proposes for a day's focus list.</span>
          <input
            aria-label="Focus stickies per day"
            type="number"
            min={1}
            max={MAX_FOCUS_LIMIT}
            className="w-24 rounded border border-stone-300 bg-white px-2 py-1.5 text-sm"
            value={focus}
            onChange={(e) => setFocusLimit(Math.min(MAX_FOCUS_LIMIT, Math.max(1, Number(e.target.value) || 1)))}
          />
        </label>

        <fieldset>
          <legend className="text-sm font-medium">Default scan sources</legend>
          <span className="block text-xs text-stone-500 mb-1">
            What “What's new” asks Claude to read. Each one needs its connector set up in Claude Desktop.
          </span>
          <ScanSourceChoices value={sources} onChange={setScanSources} />
        </fieldset>

        <div className="flex items-center gap-3">
          <button
            type="button"
            className="rounded bg-stone-800 text-white px-4 py-1.5 text-sm disabled:opacity-50"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </button>
          {save.isError && <span className="text-sm text-red-700">{save.error.message}</span>}
          {!dirty && savedAt && <span className="text-sm text-emerald-700">Saved</span>}
        </div>

        <StartFresh />
      </div>
    </div>
  );
}
