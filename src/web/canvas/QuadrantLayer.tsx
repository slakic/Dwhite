import { ViewportPortal } from "@xyflow/react";
import { QUADRANTS, QUADRANT_HEIGHT, QUADRANT_WIDTH, type Quadrant } from "../../shared/board";

const TINTS: Record<Quadrant, string> = {
  do: "bg-rose-50 border-rose-200",
  schedule: "bg-sky-50 border-sky-200",
  delegate: "bg-amber-50 border-amber-200",
  eliminate: "bg-stone-100 border-stone-200",
};

/**
 * The four labeled areas, drawn in canvas coordinates beneath the stickies.
 * pointer-events are off so panning and double-click reach the React Flow pane.
 */
export function QuadrantLayer() {
  return (
    <ViewportPortal>
      <div className="absolute left-0 top-0 pointer-events-none select-none" style={{ zIndex: -1 }}>
        {QUADRANTS.map((q) => (
          <div
            key={q.id}
            data-testid={`quadrant-${q.id}`}
            className={`absolute border ${TINTS[q.id]}`}
            style={{ left: q.x, top: q.y, width: QUADRANT_WIDTH, height: QUADRANT_HEIGHT }}
          >
            <div className="px-5 py-3">
              <div className="text-2xl font-semibold text-stone-400">
                {q.number} · {q.label}
              </div>
              <div className="text-sm text-stone-400">{q.description}</div>
            </div>
          </div>
        ))}
      </div>
    </ViewportPortal>
  );
}
