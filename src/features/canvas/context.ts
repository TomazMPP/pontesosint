/** What the nodes and edges share with the screen around them. */
import { createContext, useContext } from "react";
import { useViewportStore } from "@xyflow/react";

export interface NodeActions {
  expand: (nodeId: string) => void;
  remove: (nodeIds: string[]) => void;
  restore: (entityId: string) => void;
  collapse: (groupId: string, collapsed: boolean) => void;
  resize: (nodeId: string, size: { w: number; h: number }) => void;
}

export const NodeActionsContext = createContext<NodeActions | null>(null);

export function useNodeActions(): NodeActions {
  const actions = useContext(NodeActionsContext);
  if (!actions) throw new Error("Nós do canvas fora da tela do canvas");
  return actions;
}

export type Lod = "full" | "chip" | "dot";

/** An exported picture always has the whole cards. */
export const ExportingContext = createContext(false);

/** Level of detail by zoom (docs/canvas.md, section 7.6). */
export function useLod(): Lod {
  const exporting = useContext(ExportingContext);
  const lod = useViewportStore((s): Lod => {
    const zoom = s.transform[2];
    return zoom >= 0.75 ? "full" : zoom >= 0.4 ? "chip" : "dot";
  });
  return exporting ? "full" : lod;
}
