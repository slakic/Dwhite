import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { STICKY_HEIGHT, STICKY_WIDTH } from "../../shared/board";

export type GhostNodeType = Node<{ summary: string; label: string }, "ghost">;

const hidden = { opacity: 0, pointerEvents: "none" as const };

/** Faded preview of where a proposed sticky would appear. Not interactive. */
export function GhostNode({ data }: NodeProps<GhostNodeType>) {
  return (
    <div
      data-testid="ghost"
      className="relative rounded-sm border-2 border-dashed border-sky-500 bg-yellow-100/70 p-3 text-stone-700"
      style={{ width: STICKY_WIDTH, height: STICKY_HEIGHT }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={hidden} />
      <span className="absolute -top-3 left-2 rounded bg-sky-600 px-1.5 py-0.5 text-[11px] font-medium text-white">{data.label}</span>
      <p className="text-[15px] leading-snug line-clamp-4 break-words">{data.summary}</p>
    </div>
  );
}
