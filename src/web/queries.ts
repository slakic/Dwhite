import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { api } from "./api";

export const keys = {
  board: ["board"] as const,
  detail: (id: number) => ["sticky", id] as const,
  archive: ["archive"] as const,
  timeline: ["timeline"] as const,
  projects: ["projects"] as const,
  profile: ["profile"] as const,
  proposals: ["proposals"] as const,
  changes: ["changes"] as const,
  today: ["today"] as const,
  reviews: ["reviews"] as const,
};

/** After any sticky change, refresh everything that might show it. */
export function useRefreshAll() {
  const qc = useQueryClient();
  return useCallback(
    (id?: number) => {
      void qc.invalidateQueries({ queryKey: keys.board });
      void qc.invalidateQueries({ queryKey: keys.archive });
      void qc.invalidateQueries({ queryKey: keys.timeline });
      void qc.invalidateQueries({ queryKey: keys.projects });
      void qc.invalidateQueries({ queryKey: keys.proposals });
      void qc.invalidateQueries({ queryKey: keys.today });
      if (id !== undefined) void qc.invalidateQueries({ queryKey: keys.detail(id) });
    },
    [qc],
  );
}

/** How often the app checks whether Claude (or another tab) changed something. */
export const LIVE_POLL_MS = 3_000;

/**
 * Claude changes the board from outside the app (through MCP), so poll a cheap change version
 * and refetch what the app shows only when it moves.
 */
export function useLiveUpdates(): { pending: number; loaded: boolean; appVersion: string | null } {
  const qc = useQueryClient();
  const changes = useQuery({
    queryKey: keys.changes,
    queryFn: api.changes,
    refetchInterval: LIVE_POLL_MS,
    refetchOnWindowFocus: true,
  });
  const lastVersion = useRef<string | null>(null);
  const version = changes.data?.version;

  useEffect(() => {
    if (!version) return;
    if (lastVersion.current !== null && lastVersion.current !== version) {
      for (const queryKey of [keys.board, keys.today, keys.archive, keys.timeline, keys.projects, keys.proposals, keys.reviews, keys.profile, ["sticky"]]) {
        void qc.invalidateQueries({ queryKey });
      }
    }
    lastVersion.current = version;
  }, [version, qc]);

  return {
    pending: changes.data?.pendingProposals ?? 0,
    loaded: changes.data !== undefined,
    appVersion: changes.data?.appVersion ?? null,
  };
}
