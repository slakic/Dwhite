import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { keys } from "../queries";
import { ABOUT_ME_TEMPLATE, browserTimeZone, ScanSourceChoices } from "../about/AboutView";
import { MAX_ABOUT_ME_LENGTH, MAX_FOCUS_LIMIT, MAX_NAME_LENGTH, type ProfileDto, type ScanTarget, type SetupInput } from "../../shared/api";

/** First-run screen of a new Dwhite: who you are, so Claude can judge what matters to you. */
export function WelcomeView({ profile }: { profile: ProfileDto }) {
  const qc = useQueryClient();
  const [name, setName] = useState(profile.name === "Me" ? "" : profile.name);
  const [timezone, setTimezone] = useState(profile.timezone ?? browserTimeZone());
  const [aboutMe, setAboutMe] = useState(profile.aboutMe);
  const [scanSources, setScanSources] = useState<ScanTarget[]>(profile.scanSources);
  const [focusLimit, setFocusLimit] = useState(profile.focusLimit);

  const finish = useMutation({
    mutationFn: (input: SetupInput) => api.completeSetup(input),
    onSuccess: (p) => {
      qc.setQueryData(keys.profile, p);
      void qc.invalidateQueries();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    finish.mutate({ name: name.trim(), timezone: timezone.trim(), aboutMe, scanSources, focusLimit });
  };

  return (
    <div className="h-screen overflow-y-auto bg-stone-200 text-stone-900">
      <form onSubmit={submit} aria-label="Welcome" className="max-w-2xl mx-auto my-8 rounded-lg bg-white p-8 shadow-sm space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Welcome to Dwhite</h1>
          <p className="mt-2 text-sm text-stone-600">
            A board for your tasks, sorted by urgency (left) and importance (top). Claude reads your work tools when you ask,
            suggests stickies, and you accept or reject each suggestion in the Inbox. Nothing changes without you.
          </p>
          <p className="mt-2 text-sm text-stone-600">Tell Dwhite a little about yourself first. You can change all of this later in About me.</p>
        </div>

        <label className="block">
          <span className="text-sm font-medium">Your name</span>
          <input
            aria-label="Your name"
            className="mt-1 block w-72 rounded border border-stone-300 px-2 py-1.5 text-sm"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            required
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div>
          <span className="text-sm font-medium">About me</span>
          <span className="block text-xs text-stone-500 mb-1">
            Claude reads this before every scan to judge what is important to you: your role, projects and goals, whose requests
            matter, when you work. A few lines are enough.
          </span>
          <textarea
            aria-label="About me"
            className="w-full h-56 rounded border border-stone-300 px-3 py-2 text-sm font-mono leading-relaxed"
            value={aboutMe}
            maxLength={MAX_ABOUT_ME_LENGTH}
            placeholder={ABOUT_ME_TEMPLATE}
            onChange={(e) => setAboutMe(e.target.value)}
          />
          {!aboutMe && (
            <button type="button" className="text-xs text-stone-500 underline" onClick={() => setAboutMe(ABOUT_ME_TEMPLATE)}>
              Start from a template
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-6">
          <label className="block">
            <span className="text-sm font-medium">Time zone</span>
            <input
              aria-label="Time zone"
              className="mt-1 block w-60 rounded border border-stone-300 px-2 py-1.5 text-sm"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">Focus stickies per day</span>
            <input
              aria-label="Focus stickies per day"
              type="number"
              min={1}
              max={MAX_FOCUS_LIMIT}
              className="mt-1 block w-24 rounded border border-stone-300 px-2 py-1.5 text-sm"
              value={focusLimit}
              onChange={(e) => setFocusLimit(Math.min(MAX_FOCUS_LIMIT, Math.max(1, Number(e.target.value) || 1)))}
            />
          </label>
        </div>

        <fieldset>
          <legend className="text-sm font-medium">What should “What's new” scan?</legend>
          <span className="block text-xs text-stone-500 mb-1">Each tool needs its connector set up in Claude Desktop.</span>
          <ScanSourceChoices value={scanSources} onChange={setScanSources} />
        </fieldset>

        <div className="flex items-center gap-4 border-t border-stone-200 pt-5">
          <button type="submit" disabled={!name.trim() || finish.isPending} className="rounded bg-stone-800 px-4 py-2 text-sm text-white disabled:opacity-50">
            Start using Dwhite
          </button>
          <button type="button" disabled={finish.isPending} className="text-sm text-stone-600 underline" onClick={() => finish.mutate({ skip: true })}>
            Skip for now
          </button>
          {finish.isError && <span className="text-sm text-red-700">{finish.error.message}</span>}
        </div>
        <p className="text-xs text-stone-500">
          To let Claude read your tools and suggest stickies, add Dwhite to Claude Desktop: see “Run your own Dwhite” in the README.
        </p>
      </form>
    </div>
  );
}
