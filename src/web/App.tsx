import { useCallback, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ReactFlowProvider } from "@xyflow/react";
import { Board } from "./canvas/Board";
import { ArchiveView } from "./archive/ArchiveView";
import { TimelineView } from "./timeline/TimelineView";
import { AboutView, useReportTimeZone } from "./about/AboutView";
import { DetailPanel } from "./panels/DetailPanel";
import { CloseStickyDialog } from "./components/CloseStickyDialog";
import { InboxPanel } from "./inbox/InboxPanel";
import { WhatsNew } from "./header/WhatsNew";
import { TodayStrip } from "./today/TodayStrip";
import { ReviewsView } from "./reviews/ReviewsView";
import { WelcomeView } from "./setup/WelcomeView";
import { GuideView } from "./guide/GuideView";
import { entryScriptFromHtml } from "../shared/version";

/** The entry script this tab loaded; null under the Vite dev server (no hashed bundle). */
const LOADED_VERSION = entryScriptFromHtml(document.documentElement.outerHTML);
import { EMPTY_PREVIEW, type BoardPreview } from "./inbox/preview";
import { api } from "./api";
import { keys, useLiveUpdates, useRefreshAll } from "./queries";
import { DEFAULT_THRESHOLD } from "../shared/board";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

type View = "board" | "timeline" | "archive" | "reviews" | "about" | "guide";

const VIEW_LABELS: Record<View, string> = { board: "Board", timeline: "Timeline", archive: "Archive", reviews: "Reviews", about: "About me", guide: "Guide" };

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ReactFlowProvider>
        <Shell />
      </ReactFlowProvider>
    </QueryClientProvider>
  );
}

function Shell() {
  const [view, setView] = useState<View>("board");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [undo, setUndo] = useState<{ id: number; summary: string } | null>(null);
  /** The sticky waiting for its closing comment. */
  const [closing, setClosing] = useState<{ id: number; summary: string } | null>(null);
  const board = useQuery({ queryKey: keys.board, queryFn: api.board });
  const profile = useQuery({ queryKey: keys.profile, queryFn: api.profile });
  const refresh = useRefreshAll();
  const threshold = board.data?.threshold ?? DEFAULT_THRESHOLD;
  useReportTimeZone();
  const [inboxOpen, setInboxOpen] = useState(false);
  const [preview, setPreview] = useState<BoardPreview>(EMPTY_PREVIEW);
  // Claude changes things from outside the app: pick those changes up without a reload.
  const { pending, loaded: pendingLoaded, appVersion } = useLiveUpdates();
  // The server was updated while this tab stayed open: its code is out of date.
  const outdated = Boolean(appVersion && LOADED_VERSION && appVersion !== LOADED_VERSION);

  // Open the inbox on first load when something is waiting.
  const [autoOpened, setAutoOpened] = useState(false);
  useEffect(() => {
    if (!autoOpened && pendingLoaded) {
      setAutoOpened(true);
      if (pending > 0) setInboxOpen(true);
    }
  }, [autoOpened, pendingLoaded, pending]);

  useEffect(() => {
    document.title = pending > 0 ? `(${pending}) Dwhite` : "Dwhite";
  }, [pending]);

  const closeInbox = useCallback(() => {
    setInboxOpen(false);
    setPreview(EMPTY_PREVIEW);
  }, []);

  const requestDone = useCallback((id: number, summary: string) => setClosing({ id, summary }), []);
  const cancelDone = useCallback(() => setClosing(null), []);
  const closePanel = useCallback(() => setSelectedId(null), []);

  const switchView = (v: View) => {
    setView(v);
    setSelectedId(null);
  };

  const undoComplete = async () => {
    if (!undo) return;
    const { id } = undo;
    setUndo(null);
    await api.reopen(id).catch(() => undefined);
    refresh(id);
  };

  // A new instance (or one just started fresh) asks who you are first, then opens on the board.
  const needsSetup = profile.data?.setupComplete === false;
  useEffect(() => {
    if (needsSetup) {
      setView("board");
      setSelectedId(null);
      setInboxOpen(false);
    }
  }, [needsSetup]);
  if (needsSetup) return <WelcomeView profile={profile.data!} />;

  return (
    <div className="h-screen flex flex-col bg-stone-200 text-stone-900">
      <header className="flex items-center gap-4 px-4 h-11 bg-white border-b border-stone-300 shrink-0">
        <h1 className="font-semibold">Dwhite</h1>
        <nav className="flex gap-1" aria-label="Views">
          {(["board", "timeline", "archive", "reviews", "about", "guide"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-current={view === v ? "page" : undefined}
              className={`rounded px-3 py-1 text-sm ${view === v ? "bg-stone-800 text-white" : "hover:bg-stone-100"}`}
              onClick={() => switchView(v)}
            >
              {VIEW_LABELS[v]}
            </button>
          ))}
        </nav>
        <button
          type="button"
          aria-pressed={inboxOpen && view === "board"}
          aria-label={`Inbox, ${pending} pending`}
          className={`ml-2 flex items-center gap-1.5 rounded px-3 py-1 text-sm ${
            inboxOpen && view === "board" ? "bg-sky-600 text-white" : "hover:bg-stone-100"
          }`}
          onClick={() => {
            if (view !== "board") {
              switchView("board");
              setInboxOpen(true);
            } else if (inboxOpen) closeInbox();
            else setInboxOpen(true);
          }}
        >
          Inbox
          {pending > 0 && (
            <span data-testid="inbox-count" className="min-w-5 rounded-full bg-rose-600 px-1.5 text-center text-xs font-semibold leading-5 text-white">
              {pending}
            </span>
          )}
        </button>
        <WhatsNew />
        {view === "board" && (
          <span className="text-sm text-stone-500 hidden xl:inline">
            Double-click a quadrant to add a sticky · click a sticky for details
          </span>
        )}
      </header>
      {outdated && (
        <div role="alert" aria-label="New version" className="flex items-center gap-3 bg-sky-700 px-4 py-1.5 text-sm text-white">
          <span>Dwhite was updated. Reload to use the new version.</span>
          <button type="button" className="rounded bg-white px-2.5 py-0.5 text-sky-800 hover:bg-sky-50" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      )}
      <div className="flex-1 min-h-0 flex">
        {view === "board" && inboxOpen && board.data && (
          <InboxPanel stickies={board.data.stickies} threshold={threshold} onPreview={setPreview} onClose={closeInbox} />
        )}
        <main className="flex-1 min-w-0">
          {view === "board" && (
            <div className="flex h-full flex-col">
              <TodayStrip onSelect={setSelectedId} />
              <div className="min-h-0 flex-1">
                <Board selectedId={selectedId} onSelect={setSelectedId} onRequestDone={requestDone} preview={inboxOpen ? preview : EMPTY_PREVIEW} />
              </div>
            </div>
          )}
          {view === "reviews" && <ReviewsView />}
          {view === "timeline" && <TimelineView threshold={threshold} selectedId={selectedId} onSelect={setSelectedId} />}
          {view === "archive" && <ArchiveView selectedId={selectedId} onSelect={setSelectedId} />}
          {view === "about" && <AboutView />}
          {view === "guide" && <GuideView />}
        </main>
        {selectedId !== null && (
          <DetailPanel key={selectedId} id={selectedId} threshold={threshold} onClose={closePanel} onRequestDone={requestDone} />
        )}
      </div>
      {closing && (
        <CloseStickyDialog
          {...closing}
          onCancel={cancelDone}
          onClosed={(s) => {
            setClosing(null);
            setSelectedId((cur) => (cur === s.id ? null : cur));
            setUndo({ id: s.id, summary: s.summary });
            refresh(s.id);
          }}
        />
      )}
      {undo && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-3 rounded bg-stone-900 text-white px-4 py-2 text-sm shadow-lg"
        >
          <span className="max-w-80 truncate">Done: {undo.summary}</span>
          <button type="button" className="underline" onClick={() => void undoComplete()}>
            Undo
          </button>
          <button type="button" aria-label="Dismiss" className="text-stone-400 hover:text-white" onClick={() => setUndo(null)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
