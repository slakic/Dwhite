import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactFlowProvider } from "@xyflow/react";
import { Board } from "./canvas/Board";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ReactFlowProvider>
        <div className="h-screen flex flex-col bg-stone-200 text-stone-900">
          <header className="flex items-center gap-4 px-4 h-11 bg-white border-b border-stone-300 shrink-0">
            <h1 className="font-semibold">Dwhite</h1>
            <span className="text-sm text-stone-500">Double-click a quadrant to add a sticky</span>
          </header>
          <main className="flex-1 min-h-0">
            <Board />
          </main>
        </div>
      </ReactFlowProvider>
    </QueryClientProvider>
  );
}
