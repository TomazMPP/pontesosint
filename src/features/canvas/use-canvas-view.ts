/** Nodes and edges on the screen: the data, plus selection and what is being moved. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OnEdgesChange, OnNodesChange } from "@xyflow/react";
import type { CanvasData } from "@/repo/canvas";
import type { CanvasSession } from "./session";
import { buildView, mergeEdges, mergeNodes, movesNodes, type FlowEdge, type FlowNode, type Marks } from "./view";

const GLIDE_MS = 300;

export function useCanvasView(data: CanvasData, marks: Marks, moves: CanvasSession["moves"]) {
  const view = useMemo(() => buildView(data, marks), [data, marks]);
  const [nodes, setNodes] = useState(view.nodes);
  const [edges, setEdges] = useState(view.edges);
  const [gliding, setGliding] = useState(false);

  const shown = useRef(nodes);
  useLayoutEffect(() => {
    shown.current = nodes;
  });

  useEffect(() => {
    const dragged = new Set(shown.current.filter((n) => n.dragging).map((n) => n.id));
    const held = (id: string) => dragged.has(id) || moves.has(id);
    if (movesNodes(shown.current, view.nodes, held)) setGliding(true);
    setNodes((old) => mergeNodes(old, view.nodes, held));
    setEdges((old) => mergeEdges(old, view.edges));
  }, [view, moves]);

  useEffect(() => {
    if (!gliding) return;
    const timer = setTimeout(() => setGliding(false), GLIDE_MS);
    return () => clearTimeout(timer);
  }, [gliding]);

  const onNodesChange: OnNodesChange<FlowNode> = useCallback(
    (changes) => {
      for (const change of changes.getByType("position")) {
        // False at the end of a drag and for the arrow keys.
        if (change.position && change.dragging === false) moves.set(change.id, change.position);
      }
      setNodes((old) => changes.applyTo(old));
    },
    [moves],
  );

  const onEdgesChange: OnEdgesChange<FlowEdge> = useCallback((changes) => setEdges((old) => changes.applyTo(old)), []);

  return { nodes, edges, gliding, onNodesChange, onEdgesChange };
}
