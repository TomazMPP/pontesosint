/** When a framing can run: the nodes are in React Flow, at their new places, with a size. Pure. */
import type { XYPosition } from "@xyflow/react";

/** Where the data puts a node, relative to its group like React Flow's position. */
export interface Place {
  id: string;
  x: number;
  y: number;
}

/** A node as React Flow's store holds it, as far as framing cares. */
export interface Placed {
  position: XYPosition;
  measured?: { width?: number; height?: number };
}

/** Rounding between the data and the store. */
const TOLERANCE = 0.5;

/** The places of the nodes asked for; the ones not in the data cannot be framed. */
export function placesOf(nodes: readonly Place[], ids: readonly string[]): Place[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return ids.flatMap((id) => {
    const n = byId.get(id);
    return n ? [{ id, x: n.x, y: n.y }] : [];
  });
}

/**
 * Whether React Flow shows every node where the data puts it, measured.
 * fitView leaves out a node it has not measured, and frames a moved one at
 * its old place until the new data reaches the store.
 */
export function placed(places: readonly Place[], lookup: ReadonlyMap<string, Placed>): boolean {
  return (
    places.length > 0 &&
    places.every((p) => {
      const node = lookup.get(p.id);
      return (
        node !== undefined &&
        Math.abs(node.position.x - p.x) <= TOLERANCE &&
        Math.abs(node.position.y - p.y) <= TOLERANCE &&
        Boolean(node.measured?.width && node.measured.height)
      );
    })
  );
}
