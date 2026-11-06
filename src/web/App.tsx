import { useCallback, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ReactFlowProvider } from "@xyflow/react";
import { Board } from "./canvas/Board";
import { ArchiveView } from "./archive/ArchiveView";
import { AboutView, useReportTimeZone } from "./about/AboutView";
import { DetailPanel } from "./panels/DetailPanel";
import { api } from "./api";
import { keys, useRefreshAll } from "./queries";
import { DEFAULT_THRESHOLD } from "../shared/board";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

type View = "board" | "archive" | "about";

const VIEW_LABELS: Record<View, string> = { board: "Board", archive: "Archive", about: "About me" };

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
  const board = useQuery({ queryKey: keys.board, queryFn: api.board });
  const refresh = useRefreshAll();
  const threshold = board.data?.threshold ?? DEFAULT_THRESHOLD;
  useReportTimeZone();

  const onCompleted = useCallback((id: number, summary: string) => setUndo({ id, summary }), []);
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

  return (
    <div className="h-screen flex flex-col bg-stone-200 text-stone-900">
      <header className="flex items-center gap-4 px-4 h-11 bg-white border-b border-stone-300 shrink-0">
        <h1 className="font-semibold">Dwhite</h1>
        <nav className="flex gap-1" aria-label="Views">
          {(["board", "archive", "about"] as const).map((v) => (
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
        {view === "board" && (
          <span className="text-sm text-stone-500 hidden md:inline">
            Double-click a quadrant to add a sticky · click a sticky for details
          </span>
        )}
      </header>
      <div className="flex-1 min-h-0 flex">
        <main className="flex-1 min-w-0">
          {view === "board" && <Board selectedId={selectedId} onSelect={setSelectedId} onCompleted={onCompleted} />}
          {view === "archive" && <ArchiveView selectedId={selectedId} onSelect={setSelectedId} />}
          {view === "about" && <AboutView />}
        </main>
        {selectedId !== null && (
          <DetailPanel key={selectedId} id={selectedId} threshold={threshold} onClose={closePanel} onCompleted={onCompleted} />
        )}
      </div>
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
