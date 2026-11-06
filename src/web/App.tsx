import { useEffect, useState } from "react";

type Health =
  | { status: "ok"; db: "ok"; installedAt: string | null; openStickies: number }
  | { status: "error"; error: string };

/** M1 placeholder: proves the web app, API and database are wired together. The canvas arrives in M2. */
export function App() {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch((err: unknown) => setHealth({ status: "error", error: String(err) }));
  }, []);

  return (
    <main className="min-h-screen bg-stone-100 text-stone-900 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-lg bg-yellow-100 shadow-md p-6 rotate-[-1deg]">
        <h1 className="text-2xl font-semibold">Dwhite</h1>
        <p className="text-sm text-stone-600 mt-1">Eisenhower board — canvas coming in M2.</p>
        <dl className="mt-4 text-sm grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-stone-500">Server</dt>
          <dd data-testid="health-status">{health ? health.status : "checking…"}</dd>
          {health?.status === "ok" && (
            <>
              <dt className="text-stone-500">Installed</dt>
              <dd>{health.installedAt}</dd>
              <dt className="text-stone-500">Open stickies</dt>
              <dd>{health.openStickies}</dd>
            </>
          )}
          {health?.status === "error" && (
            <>
              <dt className="text-stone-500">Error</dt>
              <dd className="text-red-700">{health.error}</dd>
            </>
          )}
        </dl>
      </div>
    </main>
  );
}
