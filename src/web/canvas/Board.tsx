import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ControlButton,
  Controls,
  MarkerType,
  ReactFlow,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import "@xyflow/react/dist/style.css";
import { api } from "../api";
import { keys } from "../queries";
import type { BoardDto, StickyDto } from "../../shared/api";
import {
  QUADRANT_HEIGHT,
  QUADRANT_WIDTH,
  STICKY_HEIGHT,
  STICKY_WIDTH,
  quadrantAtSticky,
  splitSummary,
} from "../../shared/board";
import { QuadrantLayer } from "./QuadrantLayer";
import { StickyNode, type StickyNodeType } from "./StickyNode";
import { GhostNode, type GhostNodeType } from "./GhostNode";
import { EMPTY_PREVIEW, type BoardPreview } from "../inbox/preview";

const nodeTypes: NodeTypes = { sticky: StickyNode, ghost: GhostNode };
type BoardNode = StickyNodeType | GhostNodeType;
const DRAFT_ID = "draft";
const BOARD_BOUNDS = { x: 0, y: 0, width: 2 * QUADRANT_WIDTH, height: 2 * QUADRANT_HEIGHT };

interface BoardProps {
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onCompleted: (id: number, summary: string) => void;
  /** Proposal preview from the inbox (ghost stickies, arrows, highlights). */
  preview?: BoardPreview;
}

export function Board({ selectedId, onSelect, onCompleted, preview = EMPTY_PREVIEW }: BoardProps) {
  const queryClient = useQueryClient();
  const { screenToFlowPosition, fitBounds } = useReactFlow();
  const board = useQuery({ queryKey: keys.board, queryFn: api.board });
  const today = useQuery({ queryKey: keys.today, queryFn: api.today });
  const todayDate = today.data?.date;
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>([]);

  const updateCache = useCallback(
    (fn: (stickies: StickyDto[]) => StickyDto[]) =>
      queryClient.setQueryData<BoardDto>(keys.board, (old) =>
        old ? { ...old, stickies: fn(old.stickies) } : old,
      ),
    [queryClient],
  );

  const refreshDetail = useCallback(
    (id: number) => void queryClient.invalidateQueries({ queryKey: keys.detail(id) }),
    [queryClient],
  );

  const onFailure = useCallback(
    (err: Error) => {
      setError(err.message);
      void queryClient.invalidateQueries({ queryKey: keys.board });
    },
    [queryClient],
  );

  const create = useMutation({
    mutationFn: (v: { text: string; x: number; y: number }) => {
      const { summary, details } = splitSummary(v.text);
      return api.create(summary, v.x, v.y, details);
    },
    onSuccess: (s) => {
      updateCache((all) => [...all, s]);
      setDraft(null);
    },
    onError: (err) => {
      setDraft(null);
      onFailure(err);
    },
  });

  const move = useMutation({
    mutationFn: (v: { id: number; x: number; y: number }) => api.move(v.id, v.x, v.y),
    onMutate: (v) => updateCache((all) => all.map((s) => (s.id === v.id ? { ...s, x: v.x, y: v.y } : s))),
    onSuccess: (s) => {
      updateCache((all) => all.map((x) => (x.id === s.id ? s : x)));
      refreshDetail(s.id);
    },
    onError: onFailure,
  });

  const rename = useMutation({
    mutationFn: (v: { id: number; summary: string }) => api.update(v.id, { summary: v.summary }),
    onSuccess: (s) => {
      updateCache((all) => all.map((x) => (x.id === s.id ? s : x)));
      refreshDetail(s.id);
    },
    onError: onFailure,
  });

  const complete = useMutation({
    mutationFn: (id: number) => api.complete(id),
    onSuccess: (s) => {
      updateCache((all) => all.filter((x) => x.id !== s.id));
      void queryClient.invalidateQueries({ queryKey: keys.archive });
      void queryClient.invalidateQueries({ queryKey: keys.today });
      if (selectedId === s.id) onSelect(null);
      onCompleted(s.id, s.summary);
    },
    onError: onFailure,
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.remove(id),
    onSuccess: (_, id) => {
      updateCache((all) => all.filter((s) => s.id !== id));
      if (selectedId === id) onSelect(null);
    },
    onError: onFailure,
  });

  const stickies = board.data?.stickies;

  // Rebuild nodes whenever server data or the draft changes; React Flow owns positions mid-drag.
  const builtNodes = useMemo<BoardNode[]>(() => {
    const highlighted = new Set(preview.highlightIds);
    const ghosts: GhostNodeType[] = preview.ghosts.map((g) => ({
      id: g.id,
      type: "ghost",
      position: { x: g.x, y: g.y },
      data: { summary: g.summary, label: g.label },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: 10,
    }));
    const saved: BoardNode[] = (stickies ?? []).map((s) => ({
      id: String(s.id),
      type: "sticky",
      position: { x: s.x, y: s.y },
      data: {
        stickyId: s.id,
        summary: s.summary,
        deadline: s.deadline,
        project: s.project,
        sourceCount: s.sourceCount,
        active: s.id === selectedId,
        highlight: highlighted.has(s.id),
        focus: Boolean(todayDate && s.focusDate === todayDate),
        onCommit: (summary) => rename.mutate({ id: s.id, summary }),
        onCancel: () => {},
        onComplete: () => complete.mutate(s.id),
        onDelete: () => {
          if (window.confirm(`Delete "${s.summary}"? This cannot be undone.`)) remove.mutate(s.id);
        },
      },
    }));
    if (!draft) return [...saved, ...ghosts];
    return [
      ...saved,
      ...ghosts,
      {
        id: DRAFT_ID,
        type: "sticky",
        position: draft,
        draggable: false,
        selected: true,
        data: {
          summary: "",
          draft: true,
          onCommit: (text) => create.mutate({ text, ...draft }),
          onCancel: () => setDraft(null),
          onComplete: () => {},
          onDelete: () => setDraft(null),
        },
      },
    ];
    // mutate functions are stable; depending on the mutation objects would rebuild nodes (and reset drags) on every status change.
  }, [stickies, draft, selectedId, preview, todayDate]);

  const edges = useMemo<Edge[]>(
    () =>
      preview.edges.map((e) => ({
        ...e,
        animated: true,
        style: { stroke: "#0284c7", strokeWidth: 2, strokeDasharray: "6 4" },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#0284c7" },
        selectable: false,
      })),
    [preview],
  );

  // A live update (e.g. Claude applied a proposal) must not yank a sticky out from under the
  // pointer: while dragging, hold server updates and sync once the drag ends.
  const dragging = useRef(false);
  const syncPending = useRef(false);
  useEffect(() => {
    if (dragging.current) {
      syncPending.current = true;
      return;
    }
    setNodes(builtNodes);
  }, [builtNodes, setNodes]);
  const endDrag = () => {
    dragging.current = false;
    if (syncPending.current) {
      syncPending.current = false;
      setNodes(builtNodes);
    }
  };

  // Keep the whole board in view when the canvas is resized (inbox or panel opening), but only
  // until the user pans or zooms themselves; "Fit board" hands control back to auto-fit.
  const containerRef = useRef<HTMLDivElement>(null);
  const userAdjusted = useRef(false);
  const fitBoard = useCallback(
    (duration = 0) => {
      userAdjusted.current = false;
      void fitBounds(BOARD_BOUNDS, { padding: 0.03, duration });
    },
    [fitBounds],
  );
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!userAdjusted.current) fitBoard();
      }, 50);
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [fitBoard]);

  const onPaneDoubleClick = (e: React.MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.classList.contains("react-flow__pane")) return;
    const p = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const pos = { x: p.x - STICKY_WIDTH / 2, y: p.y - STICKY_HEIGHT / 2 };
    if (quadrantAtSticky(pos.x, pos.y)) {
      setError(null);
      setDraft(pos);
    }
  };

  if (board.isError) {
    return <div className="p-6 text-red-700">Could not load the board: {board.error.message}</div>;
  }

  return (
    <div ref={containerRef} className="w-full h-full relative" onDoubleClick={onPaneDoubleClick}>
      <ReactFlow
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        edges={edges}
        onNodeClick={(_, node) => node.type === "sticky" && node.id !== DRAFT_ID && onSelect(Number(node.id))}
        onPaneClick={() => onSelect(null)}
        onNodeDragStart={() => {
          dragging.current = true;
        }}
        onNodeDragStop={(_, node: Node) => {
          endDrag();
          if (node.id === DRAFT_ID || node.type === "ghost") return;
          const saved = stickies?.find((s) => String(s.id) === node.id);
          if (saved && saved.x === node.position.x && saved.y === node.position.y) return;
          if (!quadrantAtSticky(node.position.x, node.position.y)) {
            // Dropped outside the board: snap back to the saved position.
            setNodes(builtNodes);
            return;
          }
          move.mutate({ id: Number(node.id), x: node.position.x, y: node.position.y });
        }}
        onInit={() => fitBoard()}
        onMoveStart={(event) => {
          // Only user gestures carry an event; programmatic fits don't.
          if (event) userAdjusted.current = true;
        }}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        nodesConnectable={false}
        minZoom={0.1}
        maxZoom={2}
      >
        <QuadrantLayer />
        <Controls showInteractive={false} showFitView={false}>
          <ControlButton title="Fit board" aria-label="Fit board" onClick={() => fitBoard(200)}>
            ⤢
          </ControlButton>
        </Controls>
      </ReactFlow>
      {error && (
        <div
          role="alert"
          className="absolute top-3 left-1/2 -translate-x-1/2 rounded bg-red-100 text-red-800 px-3 py-2 text-sm shadow"
        >
          {error}
          <button type="button" className="ml-3 underline" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
