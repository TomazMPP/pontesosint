/** When a framing can run: the nodes are in React Flow, at their new places, with a size. Pure. */
import type { XYPosition } from "@xyflow/react";
import type { LayoutNode } from "@/domain/canvas-layout";

/** Where the data puts a node on the canvas, adding the group it is in. */
export interface Place {
  id: string;
  x: number;
  y: number;
}

/** A node as React Flow's store holds it, as far as framing cares. */
export interface Placed {
  hidden?: boolean;
  measured?: { width?: number; height?: number };
  internals: { positionAbsolute: XYPosition };
}

/**
 * Margin left around what a framing shows, on each side, as a share of the
 * pane. React Flow 13 reads a bare number as pixels, so a fraction such as
 * 0.15 leaves no margin at all. A focus on a few nodes keeps more of what is
 * around them in view.
 */
export const FIT_PADDING = "6%";
export const FOCUS_PADDING = "12%";

/** Rounding between the data and the store. */
const TOLERANCE = 0.5;

type Spot = Pick<LayoutNode, "id" | "parent_id" | "x" | "y">;

/**
 * The places of the nodes asked for; the ones not in the data cannot be
 * framed. A layout moves a group and not what is in it, so a child's own
 * position stays the same while it goes elsewhere on the canvas.
 */
export function placesOf(nodes: readonly Spot[], ids: readonly string[]): Place[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return ids.flatMap((id) => {
    const n = byId.get(id);
    if (!n) return [];
    // Groups do not nest.
    const group = n.parent_id ? byId.get(n.parent_id) : undefined;
    return [{ id, x: n.x + (group?.x ?? 0), y: n.y + (group?.y ?? 0) }];
  });
}

/**
 * Whether React Flow shows every node where the data puts it, measured.
 * fitView leaves out a node it has not measured, and frames a moved one at
 * its old place until the new data reaches the store. A hidden node is
 * never measured and fitView leaves it out, so nothing waits for it.
 */
export function placed(places: readonly Place[], lookup: ReadonlyMap<string, Placed>): boolean {
  return (
    places.length > 0 &&
    places.every((p) => {
      const node = lookup.get(p.id);
      if (!node) return false;
      if (node.hidden) return true;
      const at = node.internals.positionAbsolute;
      return (
        Math.abs(at.x - p.x) <= TOLERANCE &&
        Math.abs(at.y - p.y) <= TOLERANCE &&
        Boolean(node.measured?.width && node.measured.height)
      );
    })
  );
}
