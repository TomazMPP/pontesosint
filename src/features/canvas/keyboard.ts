/** Keys of the canvas (docs/canvas.md, section 12). Selection, Tab and arrows are React Flow's. */
import type { KeyboardEvent } from "react";
import { useUi } from "@/app/store";
import { focusCanvas, type CanvasCommands } from "./commands";
import type { CanvasSession } from "./session";

/** Enter shows the item in Detalhes; on the one that is already there, it opens the profile. */
function openItem(commands: CanvasCommands, nodeId: string) {
  const view = commands.viewOf(nodeId);
  if (!view) return;
  const { selection, rightPanel } = useUi.getState();
  const inDetails = rightPanel === "inspector" && selection?.kind === view.kind && selection.id === view.ref_id;
  if (inDetails) commands.openProfile(view);
  else commands.inspect(view);
}

export function onCanvasKey(
  e: KeyboardEvent<HTMLElement>,
  session: CanvasSession,
  commands: CanvasCommands,
  /** True when there was a line being drawn. */
  cancelLink: () => boolean,
) {
  const target = e.target as Element;
  // Popups bubble through React, not the DOM. Space and Enter belong to the button.
  if (!e.currentTarget.contains(target) || target.closest("input, textarea")) return;
  if (target.closest("button") && (e.key === "Enter" || e.key === " ")) return;

  const focusedNode = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
  const focusedEdge = target.closest(".react-flow__edge");
  const selected = commands.selectedIds();
  const nodeIds = selected.length > 0 ? selected : focusedNode ? [focusedNode] : [];
  const current = focusedNode ?? selected[0];
  const edge = focusedEdge && commands.edgeOf(focusedEdge.getAttribute("data-id") ?? "");

  const action = (): (() => void) | undefined => {
    const key = e.key.toLowerCase();
    if (e.altKey) return;
    if (e.ctrlKey || e.metaKey) {
      if (key === "z") return () => void (e.shiftKey ? session.redo() : session.undo());
      if (key === "y") return () => void session.redo();
      if (key === "g") return () => (e.shiftKey ? commands.ungroup(nodeIds) : commands.startGroup(nodeIds));
      if (key === "a") return () => commands.selectAll();
      return;
    }
    if (e.shiftKey && e.code === "Digit1") return () => commands.fit();
    if (e.shiftKey && e.code === "Digit2") return () => commands.fitSelection();
    if (e.shiftKey) return;
    if (key === "delete" || key === "backspace") {
      if (nodeIds.length > 0) return () => commands.remove(nodeIds);
      return () => commands.hideRelations(commands.selectedRelations(), true);
    }
    if (key === "escape") {
      return () => {
        if (!cancelLink()) commands.clearSelection();
        focusCanvas();
      };
    }
    if (key === "enter" && edge) {
      const box = focusedEdge.getBoundingClientRect();
      return () => commands.openEdge(edge, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    if (key === "enter" && current) return () => openItem(commands, current);
    if (key === "e" && current) return () => void commands.expand(current);
    if (key === "l") return () => commands.layout("stress");
    if (key === "p") return () => commands.togglePin(nodeIds);
  };

  const run = action();
  if (!run) return;
  e.preventDefault();
  run();
}
