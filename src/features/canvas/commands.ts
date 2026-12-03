/** What a person can do on the canvas, in one place for buttons, menus and keys. */
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import { useReactFlow, useReactFlowStoreApi, type XYPosition } from "@xyflow/react";
import { entityHref, evidenceHref } from "@/app/links";
import { useUi } from "@/app/store";
import {
  EXPAND_LIMIT,
  type CanvasCommand,
  type ColorToken,
  type LayoutAlgorithm,
  type LayoutScope,
  type NodeRef,
} from "@/domain/canvas";
import { absoluteAt, nodeSize, ring } from "@/domain/canvas-layout";
import { canvasNeighbors, type CanvasData, type CanvasNeighbor, type CanvasNodeView } from "@/repo/canvas";
import { restoreEntity } from "@/repo/entities";
import { listNotes, setNoteEntities } from "@/repo/notes";
import { db, userCtx } from "@/lib/db";
import { toast } from "@/components/ui/toast";
import { FIT_PADDING, FOCUS_PADDING, placed, placesOf, type Place } from "./framing";
import { openSpots } from "./geometry";
import type { CanvasSession } from "./session";
import { nodeTitle, type FlowEdge, type FlowNode } from "./view";

/** The one dialog or popover that is open. Positions are of the canvas, except `client`. */
export type CanvasDialog =
  | { kind: "add"; at?: XYPosition }
  | { kind: "new-entity"; at?: XYPosition }
  | { kind: "text"; at: XYPosition }
  | { kind: "group"; nodeIds: string[] }
  | { kind: "expand"; nodeId: string; neighbors: CanvasNeighbor[] }
  | { kind: "link"; from: string; to: string; client: XYPosition }
  | { kind: "bundle"; relationIds: string[]; client: XYPosition }
  | { kind: "retract"; relationId: string }
  | { kind: "export" }
  | { kind: "report" };

/** The canvas that is on the screen. Keys work while the focus is inside it. */
export const canvasRoot = () => document.querySelector<HTMLElement>(".react-flow");
export const focusCanvas = () => canvasRoot()?.focus({ preventScroll: true });

const glide = () => ({ duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220 });
const relationIdsOf = (edge: FlowEdge): string[] =>
  edge.type === "relation" ? (edge.data?.relations.map((r) => r.id) ?? []) : [];

/** How long a framing waits for the new places: after "Arrumar", or for what the agent points at. */
const FRAMING_WAIT_MS = 2000;

const items = (n: number) => `${n} ${n === 1 ? "item" : "itens"}`;

export const uniqueRefs = (neighbors: CanvasNeighbor[]): NodeRef[] => [
  ...new Map(neighbors.map((n) => [`${n.kind}:${n.id}`, { kind: n.kind, id: n.id }])).values(),
];

export function useCanvasCommands(session: CanvasSession, data: CanvasData, open: (dialog: CanvasDialog) => void) {
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const store = useReactFlowStoreApi<FlowNode, FlowEdge>();
  const navigate = useNavigate();
  const latest = useRef(data);
  useLayoutEffect(() => {
    latest.current = data;
  });
  /** What came in while this screen is open, for "Arrumar novos". */
  const fresh = useRef(new Set<string>());
  /**
   * A framing that waits for new places: for the cards to glide after
   * "Arrumar", or, with `places`, for React Flow to show the nodes there.
   */
  const framing = useRef<{ nodeIds?: string[]; until: number; places?: Place[] } | null>(null);
  const deadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Stable, so that the memoized nodes that use it do not render again.
  const commands = useMemo(() => {
    const { run } = session;
    const viewOf = (id: string): CanvasNodeView | undefined => latest.current.nodes.find((n) => n.id === id);
    const selectedIds = () => rf.getNodes().filter((n) => n.selected && !n.hidden).map((n) => n.id);
    const selectedRelations = () => rf.getEdges().filter((e) => e.selected).flatMap(relationIdsOf);
    const selectNodes = (ids: string[]) => store.optionsStore.getState().addSelectedNodes(ids);
    const clearSelection = () => store.optionsStore.getState().resetSelectedElements();

    const focusNodes = (ids: string[]) =>
      void rf.fitView({ nodes: ids.map((id) => ({ id })), padding: FOCUS_PADDING, maxZoom: 1, ...glide() });
    const fit = () => void rf.fitView({ padding: FIT_PADDING, maxZoom: 1, ...glide() });
    const frame = (nodeIds?: string[]) => (nodeIds ? focusNodes(nodeIds) : fit());

    /** Runs a framing with places once React Flow shows every node there; when late, with what is there. */
    const settle = (late = false) => {
      const waiting = framing.current;
      if (!waiting?.places) return;
      if (!late && !placed(waiting.places, store.nodesStore.getState().nodeLookup)) return;
      framing.current = null;
      frame(waiting.nodeIds);
    };

    /** Shows the node in Detalhes. Groups and texts have nothing there. */
    const inspect = (view: CanvasNodeView) => {
      if (view.ref_id && view.kind !== "group" && view.kind !== "text") {
        useUi.getState().select({ kind: view.kind, id: view.ref_id });
      }
    };

    const openProfile = (view: CanvasNodeView) => {
      if (view.kind === "entity" && view.ref_id) void navigate(entityHref(view.ref_id));
      else if (view.kind === "evidence" && view.ref_id) void navigate(evidenceHref(view.ref_id));
      else inspect(view);
    };

    const remember = async (result: ReturnType<typeof run>) => {
      for (const id of (await result)?.nodeIds ?? []) fresh.current.add(id);
    };

    /** The middle of what is on the screen; undefined when the canvas is not on it. */
    const viewCenter = (): XYPosition | undefined => {
      const box = canvasRoot()?.getBoundingClientRect();
      return box && rf.screenToFlowPosition({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    };

    const addRefs = (refs: NodeRef[], at = viewCenter()) => {
      const { nodes } = latest.current;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const taken = nodes.map((n) => ({ ...absoluteAt(n, byId), ...nodeSize(n) }));
      const spots = at ? openSpots(at, refs.length, taken) : [];
      return remember(
        run(`Adicionar ${items(refs.length)}`, [
          { op: "add_nodes", nodes: refs.map((ref, i) => ({ ref, at: spots[i] })) },
        ]),
      );
    };

    const addAround = (nodeId: string, refs: NodeRef[]) => {
      const view = viewOf(nodeId);
      if (!view) return;
      const byId = new Map(latest.current.nodes.map((n) => [n.id, n]));
      const spots = ring(absoluteAt(view, byId), refs.length);
      return remember(
        run(`Expandir ${nodeTitle(view)}`, [
          { op: "add_nodes", nodes: refs.map((ref, i) => ({ ref, at: spots[i] })) },
        ]),
      );
    };

    const expand = async (nodeId: string) => {
      const view = viewOf(nodeId);
      if (view?.kind !== "entity" || !view.ref_id) return;
      try {
        const neighbors = await canvasNeighbors(db, latest.current.canvas.id, view.ref_id);
        const refs = uniqueRefs(neighbors);
        if (refs.length === 0) toast.show("Nada a expandir", "Tudo o que está ligado a este item já está no canvas.");
        else if (refs.length <= EXPAND_LIMIT) await remember(run(`Expandir ${nodeTitle(view)}`, [{ op: "expand", nodeId }]));
        else open({ kind: "expand", nodeId, neighbors });
      } catch (e) {
        toast.error("Não foi possível expandir", e);
      }
    };

    const layout = (algorithm: LayoutAlgorithm, only?: string[]) => {
      const ids = only ?? selectedIds();
      const scope: LayoutScope = only || ids.length > 1 ? { kind: "nodes", nodeIds: ids } : { kind: "unpinned" };
      const rootNodeId = algorithm === "radial" ? selectedIds()[0] : undefined;
      if (algorithm === "radial" && !rootNodeId) {
        toast.show("Selecione um item", "O layout radial se abre a partir do item selecionado.");
        return;
      }
      void run("Arrumar", [{ op: "layout", algorithm, scope, rootNodeId }]).then((result) => {
        // The places reach React Flow after the canvas is read again. A layout
        // that moves nothing glides nothing, so the wait has an end.
        if (!result) return;
        const nodeIds = scope.kind === "nodes" ? scope.nodeIds : undefined;
        framing.current = { nodeIds, until: performance.now() + FRAMING_WAIT_MS };
      });
    };

    const groupsOf = (ids: string[]) => {
      const groups = ids.flatMap((id) => {
        const view = viewOf(id);
        return view?.kind === "group" ? [id] : view?.parent_id ? [view.parent_id] : [];
      });
      return [...new Set(groups)];
    };

    /** Two entities get a relation, evidence and notes get linked, the rest an annotation. */
    const link = (from: string, to: string, client: XYPosition) => {
      const a = viewOf(from);
      const b = viewOf(to);
      if (!a || !b || a.id === b.id) return;
      const [entity, other] = a.kind === "entity" ? [a, b] : [b, a];
      if (entity.kind === "entity" && other.kind === "evidence") {
        void run("Ligar evidência", [{ op: "link_evidence", evidenceNode: other.id, entityNode: entity.id }]);
      } else if (entity.kind === "entity" && other.kind === "note" && entity.ref_id && other.ref_id) {
        void linkNote(other.ref_id, entity.ref_id);
      } else {
        open({ kind: "link", from, to, client });
      }
    };

    // Not a canvas command: there is no undo step for it.
    const linkNote = async (noteId: string, entityId: string) => {
      try {
        const note = (await listNotes(db)).find((n) => n.id === noteId);
        if (!note) return;
        await setNoteEntities(userCtx(), noteId, [...note.entityIds, entityId]);
        toast.show("Nota ligada à entidade", "Para desfazer, edite as entidades da nota.");
      } catch (e) {
        toast.error("Não foi possível ligar a nota", e);
      }
    };

    return {
      viewOf,
      selectedIds,
      selectedRelations,
      edgeOf: (id: string) => rf.getEdge(id),
      toCanvas: (client: XYPosition) => rf.screenToFlowPosition(client),
      openEdge: (edge: FlowEdge, client: XYPosition) => {
        const relationIds = relationIdsOf(edge);
        if (relationIds.length === 1) useUi.getState().select({ kind: "relation", id: relationIds[0] });
        else if (relationIds.length > 1) open({ kind: "bundle", relationIds, client });
      },
      selectNodes,
      clearSelection,
      focusNodes,
      inspect,
      openProfile,
      addRefs,
      addAround,
      expand,
      layout,
      link,
      fit,
      settle,
      /**
       * Frames nodes that the same change may have added or moved. fitView
       * reads React Flow's store, which gets the new data a few renders
       * after the canvas is read again.
       */
      focusWhenPlaced: (nodeIds: string[], data: CanvasData) => {
        const places = placesOf(data.nodes, nodeIds);
        if (places.length === 0) return;
        framing.current = { nodeIds: places.map((p) => p.id), until: performance.now() + FRAMING_WAIT_MS, places };
        clearTimeout(deadline.current);
        deadline.current = setTimeout(() => settle(true), FRAMING_WAIT_MS);
        settle();
      },
      /** The cards started to glide to new places: a framing that waited for them runs. */
      glided: () => {
        const waiting = framing.current;
        // A framing with places waits for its own nodes, not for a glide.
        if (waiting?.places) return;
        framing.current = null;
        if (waiting && performance.now() <= waiting.until) frame(waiting.nodeIds);
      },
      fitSelection: () => {
        const ids = selectedIds();
        if (ids.length > 0) focusNodes(ids);
      },
      selectAll: () => selectNodes(rf.getNodes().filter((n) => !n.hidden).map((n) => n.id)),
      layoutFresh: () => {
        const ids = [...fresh.current].filter((id) => viewOf(id));
        if (ids.length === 0) toast.show("Nada novo para arrumar", "Só conta o que entrou desde que este canvas foi aberto.");
        else layout("stress", ids);
      },
      addText: (label: string, at: XYPosition) => run("Adicionar texto", [{ op: "add_text", label, at }]),
      annotate: (from: string, to: string, label: string) =>
        run("Anotar ligação", [{ op: "annotate", from, to, label: label.trim() || undefined }]),
      connect: (command: Omit<Extract<CanvasCommand, { op: "connect" }>, "op">) =>
        run("Criar relação", [{ op: "connect", ...command }]),
      remove: (ids: string[]) => {
        if (ids.length > 0) void run(`Remover ${items(ids.length)}`, [{ op: "remove_nodes", nodeIds: ids }]);
      },
      togglePin: (ids: string[]) => {
        if (ids.length === 0) return;
        const pinned = ids.some((id) => !viewOf(id)?.pinned);
        void run(pinned ? "Fixar" : "Soltar", [{ op: "pin", nodeIds: ids, pinned }]);
      },
      startGroup: (ids: string[]) => {
        const nodeIds = ids.filter((id) => viewOf(id)?.kind !== "group");
        if (nodeIds.length > 0) open({ kind: "group", nodeIds });
      },
      group: (nodeIds: string[], label: string) => run("Agrupar", [{ op: "group", nodeIds, label }]),
      ungroup: (ids: string[]) => {
        const groups = groupsOf(ids);
        if (groups.length > 0) void run("Desagrupar", groups.map((groupId) => ({ op: "ungroup", groupId })));
      },
      collapse: (groupId: string, collapsed: boolean) =>
        void run(collapsed ? "Recolher grupo" : "Expandir grupo", [{ op: "collapse", groupId, collapsed }]),
      resize: (nodeId: string, size: { w: number; h: number }) =>
        void run("Redimensionar", [{ op: "resize_node", nodeId, w: Math.round(size.w), h: Math.round(size.h) }]),
      setColor: (nodeIds: string[], color: ColorToken) =>
        void run("Mudar a cor", [{ op: "set_style", nodeIds, color }]),
      hideRelations: (relationIds: string[], hidden: boolean) => {
        if (relationIds.length === 0) return;
        const label = `${hidden ? "Esconder" : "Mostrar"} ${relationIds.length} ${relationIds.length === 1 ? "relação" : "relações"}`;
        void run(label, [{ op: "hide_relations", relationIds, hidden }]);
      },
      restore: (entityId: string) => {
        restoreEntity(userCtx(), entityId).then(
          () => toast.show("Entidade restaurada"),
          (e: unknown) => toast.error("Não foi possível restaurar", e),
        );
      },
    };
  }, [session.run, rf, store, navigate, open]);

  // The new data and the sizes reach React Flow's store after the canvas is read again.
  useEffect(() => {
    const unsubscribe = store.nodesStore.subscribe(() => commands.settle());
    return () => {
      unsubscribe();
      clearTimeout(deadline.current);
    };
  }, [store, commands]);

  return commands;
}

export type CanvasCommands = ReturnType<typeof useCanvasCommands>;
