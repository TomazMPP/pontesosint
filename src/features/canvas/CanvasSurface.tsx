/** The drawing: React Flow with our nodes, edges, keys and menus. */
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  Background,
  ConnectionMode,
  MiniMap,
  Panel,
  ReactFlow,
  useReactFlow,
  type OnConnectEnd,
  type XYPosition,
} from "@xyflow/react";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import type { CanvasData } from "@/repo/canvas";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/menu";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CanvasMenu, type MenuTarget } from "./CanvasMenu";
import { focusCanvas, type CanvasCommands, type CanvasDialog } from "./commands";
import { NodeActionsContext } from "./context";
import { edgeTypes } from "./edges";
import { FIT_PADDING } from "./framing";
import { onCanvasKey } from "./keyboard";
import { nodeTypes } from "./nodes";
import { SelectionBar } from "./SelectionBar";
import type { CanvasSession } from "./session";
import { useCanvasView } from "./use-canvas-view";
import { colorVar, nodeColor, type FlowEdge, type FlowNode, type Marks } from "./view";
import "./canvas.css";

const WAY: Record<string, string> = { up: "para cima", down: "para baixo", left: "para a esquerda", right: "para a direita" };

const ARIA = {
  "node.a11yDescription.default":
    "Enter mostra o item em Detalhes e, de novo, abre o perfil. Setas movem, Delete remove do canvas, Esc limpa a seleção.",
  "node.a11yDescription.ariaLiveMessage": ({ direction, x, y }: { direction: string; x: number; y: number }) =>
    `Movido ${WAY[direction] ?? direction}. Posição: ${Math.round(x)}, ${Math.round(y)}.`,
  "edge.a11yDescription.default": "Enter mostra a relação em Detalhes. Delete esconde a relação neste canvas.",
  "minimap.ariaLabel": "Miniatura do canvas",
  "handle.ariaLabel": "Arraste até outro item para ligar os dois",
};

const pointOf = (e: globalThis.MouseEvent | TouchEvent): XYPosition => {
  const p = "changedTouches" in e ? e.changedTouches[0] : e;
  return { x: p.clientX, y: p.clientY };
};

const nodeAt = (p: XYPosition): string | undefined =>
  document
    .elementsFromPoint(p.x, p.y)
    .map((el) => el.closest<HTMLElement>(".react-flow__node")?.dataset.id)
    .find(Boolean);

export function CanvasSurface({
  data,
  marks,
  session,
  commands,
  open,
  empty,
}: {
  data: CanvasData;
  marks: Marks;
  session: CanvasSession;
  commands: CanvasCommands;
  open: (dialog: CanvasDialog) => void;
  /** Shown over the canvas while there is nothing on it. */
  empty: ReactNode;
}) {
  const { nodes, edges, gliding, onNodesChange, onEdgesChange } = useCanvasView(data, marks, session.moves);
  const [menu, setMenu] = useState<MenuTarget>({ kind: "pane", client: { x: 0, y: 0 } });
  const link = useLinkDrawing(commands);
  const { canvas } = data;
  const untouched = canvas.viewport_x === 0 && canvas.viewport_y === 0 && canvas.zoom === 1;
  const selected = nodes.filter((n) => n.selected && !n.hidden);

  useEffect(focusCanvas, []);
  // In the same commit as the new places, after React Flow took them.
  useEffect(() => {
    if (gliding) commands.glided();
  }, [gliding, commands]);
  // The focus goes with an item that is removed; the keys need it on the canvas.
  useEffect(() => {
    if (document.activeElement === document.body) focusCanvas();
  }, [nodes.length]);

  const onNodeMenu = (_: MouseEvent, node: FlowNode) => {
    const ids = selected.map((n) => n.id);
    setMenu({ kind: "nodes", ids: ids.includes(node.id) ? ids : [node.id] });
  };

  return (
    <NodeActionsContext.Provider value={commands}>
      <ContextMenu>
        <ContextMenuTrigger
          className="@container relative size-full"
          // Nodes and edges say the rest, after this.
          onContextMenuCapture={(e: MouseEvent) => setMenu({ kind: "pane", client: { x: e.clientX, y: e.clientY } })}
        >
          <ReactFlow<FlowNode, FlowEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            className={cn(gliding && "canvas-glide")}
            tabIndex={-1}
            aria-label={`Canvas ${canvas.name}`}
            ariaLabelConfig={ARIA}
            onKeyDown={(e) => onCanvasKey(e, session, commands, link.cancel)}
            onPaneClick={focusCanvas}
            onNodeClick={(e, node) => {
              if (!e.ctrlKey && !e.metaKey && !e.shiftKey) commands.inspect(node.data.view);
            }}
            onNodeDoubleClick={(_, node) => commands.openProfile(node.data.view)}
            onNodeContextMenu={onNodeMenu}
            onSelectionContextMenu={(_, list) => setMenu({ kind: "nodes", ids: list.map((n) => n.id) })}
            onEdgeClick={(e, edge) => commands.openEdge(edge, { x: e.clientX, y: e.clientY })}
            onEdgeContextMenu={(e, edge) => setMenu({ kind: "edge", edge, client: { x: e.clientX, y: e.clientY } })}
            onConnectStart={link.start}
            onConnectEnd={link.end}
            connectionLineStyle={link.cancelled ? { visibility: "hidden" } : undefined}
            connectionMode={ConnectionMode.Loose}
            connectOnClick={false}
            onMoveEnd={(_, viewport) => session.viewport.set("viewport", viewport)}
            defaultViewport={{ x: canvas.viewport_x, y: canvas.viewport_y, zoom: canvas.zoom }}
            fitView={untouched}
            fitViewOptions={{ padding: FIT_PADDING, maxZoom: 1 }}
            minZoom={0.1}
            maxZoom={2}
            zoomOnDoubleClick={false}
            deleteKeyCode={null}
          >
            <Background gap={24} size={1} />
            <MiniMap<FlowNode>
              pannable
              zoomable
              // By the width of the canvas, not of the window: side panels narrow it.
              className="@max-[40rem]:hidden!"
              nodeColor={(n) => colorVar(nodeColor(n.data.view))}
              nodeBorderRadius={8}
            />
            <ZoomPanel commands={commands} />
            {selected.length > 0 && (
              <Panel position="bottom-center" className="max-w-[calc(100%-7rem)]">
                <SelectionBar views={selected.map((n) => n.data.view)} commands={commands} />
              </Panel>
            )}
          </ReactFlow>
          {data.nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center [&_button]:pointer-events-auto">
              {empty}
            </div>
          )}
        </ContextMenuTrigger>
        <CanvasMenu target={menu} commands={commands} open={open} />
      </ContextMenu>
    </NodeActionsContext.Provider>
  );
}

/** Drawing a line from one node to another. Esc gives up without saving anything. */
function useLinkDrawing(commands: CanvasCommands) {
  const drawing = useRef(false);
  const [cancelled, setCancelled] = useState(false);
  const start = useCallback(() => {
    drawing.current = true;
    setCancelled(false);
  }, []);
  const cancel = useCallback(() => {
    const was = drawing.current;
    drawing.current = false;
    setCancelled(was);
    return was;
  }, []);
  const end: OnConnectEnd = useCallback(
    (event, { fromNode, toNode }) => {
      const was = drawing.current;
      drawing.current = false;
      const client = pointOf(event);
      const to = toNode?.id ?? nodeAt(client);
      if (was && fromNode && to) commands.link(fromNode.id, to, client);
    },
    [commands],
  );
  return { start, cancel, end, cancelled };
}

function ZoomPanel({ commands }: { commands: CanvasCommands }) {
  const rf = useReactFlow();
  const buttons = [
    { label: "Aproximar", icon: <ZoomIn />, run: () => void rf.zoomIn() },
    { label: "Afastar", icon: <ZoomOut />, run: () => void rf.zoomOut() },
    { label: "Enquadrar tudo", icon: <Maximize />, run: commands.fit, shortcut: "Shift+1" },
  ];
  return (
    <Panel position="bottom-left" className="flex flex-col gap-0.5 rounded-lg bg-popover p-0.5 shadow-[var(--e1),var(--top)]">
      {buttons.map((b) => (
        <Tip key={b.label} content={b.label} shortcut={b.shortcut} side="right">
          <Button size="icon" variant="ghost" aria-label={b.label} onClick={b.run}>
            {b.icon}
          </Button>
        </Tip>
      ))}
    </Panel>
  );
}
