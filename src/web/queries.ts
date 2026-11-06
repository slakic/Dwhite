import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

export const keys = {
  board: ["board"] as const,
  detail: (id: number) => ["sticky", id] as const,
  archive: ["archive"] as const,
  projects: ["projects"] as const,
  profile: ["profile"] as const,
};

/** After any sticky change, refresh everything that might show it. */
export function useRefreshAll() {
  const qc = useQueryClient();
  return useCallback(
    (id?: number) => {
      void qc.invalidateQueries({ queryKey: keys.board });
      void qc.invalidateQueries({ queryKey: keys.archive });
      void qc.invalidateQueries({ queryKey: keys.projects });
      if (id !== undefined) void qc.invalidateQueries({ queryKey: keys.detail(id) });
    },
    [qc],
  );
}
