import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ControlButton,
  Controls,
  ReactFlow,
  useNodesState,
  useReactFlow,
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
} from "../../shared/board";
import { QuadrantLayer } from "./QuadrantLayer";
import { StickyNode, type StickyNodeType } from "./StickyNode";

const nodeTypes: NodeTypes = { sticky: StickyNode };
const DRAFT_ID = "draft";
const BOARD_BOUNDS = { x: 0, y: 0, width: 2 * QUADRANT_WIDTH, height: 2 * QUADRANT_HEIGHT };

interface BoardProps {
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onCompleted: (id: number, summary: string) => void;
}

export function Board({ selectedId, onSelect, onCompleted }: BoardProps) {
  const queryClient = useQueryClient();
  const { screenToFlowPosition, fitBounds } = useReactFlow();
  const board = useQuery({ queryKey: keys.board, queryFn: api.board });
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<StickyNodeType>([]);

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
    mutationFn: (v: { summary: string; x: number; y: number }) => api.create(v.summary, v.x, v.y),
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
  const builtNodes = useMemo<StickyNodeType[]>(() => {
    const saved: StickyNodeType[] = (stickies ?? []).map((s) => ({
      id: String(s.id),
      type: "sticky",
      position: { x: s.x, y: s.y },
      data: {
        summary: s.summary,
        deadline: s.deadline,
        project: s.project,
        sourceCount: s.sourceCount,
        active: s.id === selectedId,
        onCommit: (summary) => rename.mutate({ id: s.id, summary }),
        onCancel: () => {},
        onComplete: () => complete.mutate(s.id),
        onDelete: () => {
          if (window.confirm(`Delete "${s.summary}"? This cannot be undone.`)) remove.mutate(s.id);
        },
      },
    }));
    if (!draft) return saved;
    return [
      ...saved,
      {
        id: DRAFT_ID,
        type: "sticky",
        position: draft,
        draggable: false,
        selected: true,
        data: {
          summary: "",
          draft: true,
          onCommit: (summary) => create.mutate({ summary, ...draft }),
          onCancel: () => setDraft(null),
          onComplete: () => {},
          onDelete: () => setDraft(null),
        },
      },
    ];
    // mutate functions are stable; depending on the mutation objects would rebuild nodes (and reset drags) on every status change.
  }, [stickies, draft, selectedId]);

  useEffect(() => setNodes(builtNodes), [builtNodes, setNodes]);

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
    <div className="w-full h-full relative" onDoubleClick={onPaneDoubleClick}>
      <ReactFlow
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => node.id !== DRAFT_ID && onSelect(Number(node.id))}
        onPaneClick={() => onSelect(null)}
        onNodeDragStop={(_, node) => {
          if (node.id === DRAFT_ID) return;
          const saved = stickies?.find((s) => String(s.id) === node.id);
          if (saved && saved.x === node.position.x && saved.y === node.position.y) return;
          if (!quadrantAtSticky(node.position.x, node.position.y)) {
            // Dropped outside the board: snap back to the saved position.
            setNodes(builtNodes);
            return;
          }
          move.mutate({ id: Number(node.id), x: node.position.x, y: node.position.y });
        }}
        onInit={(flow) => void flow.fitBounds(BOARD_BOUNDS, { padding: 0.03 })}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        nodesConnectable={false}
        minZoom={0.1}
        maxZoom={2}
      >
        <QuadrantLayer />
        <Controls showInteractive={false} showFitView={false}>
          <ControlButton title="Fit board" aria-label="Fit board" onClick={() => void fitBounds(BOARD_BOUNDS, { padding: 0.03, duration: 200 })}>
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
