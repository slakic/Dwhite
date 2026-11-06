import type { StickyDto } from "../../shared/api";
import type { ProposalDto, ProposalEdits } from "../../shared/proposals";
import { findFreeSlot, quadrantOf } from "../../shared/board";

export interface Ghost {
  id: string;
  x: number;
  y: number;
  summary: string;
  label: string;
}

/** What a proposal would do to the board, drawn faded on the canvas while it is hovered or selected. */
export interface BoardPreview {
  ghosts: Ghost[];
  /** Dashed arrows between node ids (sticky ids as strings, or ghost ids). */
  edges: Array<{ id: string; source: string; target: string }>;
  highlightIds: number[];
}

export const EMPTY_PREVIEW: BoardPreview = { ghosts: [], edges: [], highlightIds: [] };

const num = (v: unknown, fallback: number) => (typeof v === "number" ? v : fallback);

/**
 * Mirrors the server's placement rules (first free slot of the target quadrant), so the ghost
 * lands where the sticky will appear on accept. `edits` are the user's unsaved changes.
 */
export function previewFor(
  p: ProposalDto,
  stickies: StickyDto[],
  threshold: number,
  edits: ProposalEdits = {},
): BoardPreview {
  const payload = { ...p.payload, ...edits } as Record<string, unknown>;
  const byId = new Map(stickies.map((s) => [s.id, s]));
  const target = p.targetStickyId ? byId.get(p.targetStickyId) : undefined;
  const ghostId = `ghost-${p.id}`;

  switch (p.kind) {
    case "create": {
      const q = quadrantOf(num(payload.urgency, 3), num(payload.importance, 3), threshold);
      const slot = findFreeSlot(q, stickies);
      return {
        ghosts: [{ id: ghostId, ...slot, summary: String(payload.summary ?? ""), label: "New" }],
        edges: [],
        highlightIds: [],
      };
    }
    case "move": {
      if (!target) return EMPTY_PREVIEW;
      const from = quadrantOf(target.urgency, target.importance, threshold);
      const to = quadrantOf(num(payload.urgency, target.urgency), num(payload.importance, target.importance), threshold);
      if (from === to) return { ghosts: [], edges: [], highlightIds: [target.id] };
      const slot = findFreeSlot(to, stickies.filter((s) => s.id !== target.id));
      return {
        ghosts: [{ id: ghostId, ...slot, summary: target.summary, label: "Moves here" }],
        edges: [{ id: `edge-${p.id}`, source: String(target.id), target: ghostId }],
        highlightIds: [target.id],
      };
    }
    case "merge": {
      const absorbId = num(payload.mergeStickyId, 0);
      const ids = [target?.id, byId.get(absorbId)?.id].filter((v): v is number => v !== undefined);
      return {
        ghosts: [],
        edges: ids.length === 2 ? [{ id: `edge-${p.id}`, source: String(absorbId), target: String(target!.id) }] : [],
        highlightIds: ids,
      };
    }
    case "set_focus": {
      const ids = Array.isArray(payload.stickyIds) ? (payload.stickyIds as number[]) : [];
      return { ghosts: [], edges: [], highlightIds: ids.filter((id) => byId.has(id)) };
    }
    default:
      return target ? { ghosts: [], edges: [], highlightIds: [target.id] } : EMPTY_PREVIEW;
  }
}
