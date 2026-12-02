/** The JSON export of a canvas, version 1 (docs/canvas.md, section 9). */
import type { CanvasData, CanvasNodeView } from "@/repo/canvas";

/** What the node was called when it was exported; on import the database wins. */
function snapshot({ entity, evidence, note, kind, label }: CanvasNodeView) {
  if (entity) return { type: entity.type, label: entity.label };
  if (evidence) return { type: evidence.kind, label: evidence.title };
  if (note) return { type: note.kind, label: note.title };
  return { type: kind, label };
}

export function canvasToJson(data: CanvasData, exportedAt: string): string {
  const { canvas, nodes, relations, hidden, hiddenRelationIds, annotations } = data;
  const doc = {
    format: "pontes.canvas",
    version: 1,
    exportedAt,
    canvas: {
      id: canvas.id,
      name: canvas.name,
      investigationId: canvas.investigation_id,
      viewport: { x: canvas.viewport_x, y: canvas.viewport_y, zoom: canvas.zoom },
      settings: canvas.settings,
    },
    nodes: nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      refId: n.ref_id,
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
      z: n.z,
      parentId: n.parent_id,
      pinned: n.pinned,
      collapsed: n.collapsed,
      style: n.style,
      snapshot: snapshot(n),
    })),
    relations: [...relations, ...hidden].map((r) => ({
      id: r.id,
      sourceId: r.source_id,
      targetId: r.target_id,
      type: r.type,
      status: r.status,
      confidence: r.confidence,
      reviewState: r.review_state,
    })),
    hiddenRelationIds,
    annotations: annotations.map((a) => ({
      id: a.id,
      fromNode: a.from_node,
      toNode: a.to_node,
      label: a.label,
      style: a.style,
    })),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}
