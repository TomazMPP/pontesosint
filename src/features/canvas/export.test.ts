import { describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { listCanvases, loadCanvas } from "@/repo/canvas";
import { CanvasBus } from "@/repo/canvas-bus";
import { createEntity } from "@/repo/entities";
import { createInvestigation } from "@/repo/investigations";
import { createNote } from "@/repo/notes";
import { addRelation } from "@/repo/statements";
import { canvasToJson } from "./export";

const AT = "2026-12-02T12:00:00Z";

describe("canvasToJson", () => {
  it("writes version 1 of the format", async () => {
    const db = new MemoryDriver();
    const user = { db, actor: "user" as const };
    const inv = await createInvestigation(user, { title: "Caso" });
    const [canvas] = await listCanvases(db, inv.id);
    const a = (await createEntity(user, { type: "person", label: "A" })).entity;
    const b = (await createEntity(user, { type: "person", label: "B" })).entity;
    const note = await createNote(user, { body: "corpo secreto", investigationId: inv.id });
    const relation = await addRelation(user, { sourceId: a.id, targetId: b.id, type: "knows", status: "claim" });
    const bus = new CanvasBus(db, canvas!.id);
    const added = await bus.run("Adicionar", [
      {
        op: "add_nodes",
        nodes: [
          { ref: { kind: "entity", id: a.id }, at: { x: 120, y: 80 } },
          { ref: { kind: "entity", id: b.id }, at: { x: 500, y: 80 } },
          { ref: { kind: "note", id: note.id }, at: { x: 0, y: 300 } },
        ],
      },
      { op: "hide_relations", relationIds: [relation.id], hidden: true },
    ]);
    if (!added.ok) throw new Error(added.message);
    const [na, nb] = added.nodeIds;
    await bus.run("Grupo", [{ op: "group", nodeIds: [nb!], label: "Grupo 1" }]);
    await bus.run("Anotar", [{ op: "annotate", from: na!, to: nb!, label: "ver" }]);

    const text = canvasToJson((await loadCanvas(db, canvas!.id))!, AT);
    const doc = JSON.parse(text);
    expect(doc).toMatchObject({
      format: "pontes.canvas",
      version: 1,
      exportedAt: AT,
      canvas: {
        id: canvas!.id,
        name: "Canvas principal",
        investigationId: inv.id,
        viewport: { x: 0, y: 0, zoom: 1 },
        settings: {},
      },
      hiddenRelationIds: [relation.id],
      annotations: [{ fromNode: na, toNode: nb, label: "ver" }],
    });
    expect(doc.nodes.find((n: { id: string }) => n.id === na)).toEqual({
      id: na,
      kind: "entity",
      refId: a.id,
      x: 120,
      y: 80,
      w: null,
      h: null,
      z: 0,
      parentId: null,
      pinned: false,
      collapsed: false,
      style: {},
      snapshot: { type: "person", label: "A" },
    });
    expect(doc.nodes[0]).toMatchObject({ kind: "group", refId: null, snapshot: { type: "group", label: "Grupo 1" } });
    expect(doc.relations).toEqual([
      {
        id: relation.id,
        sourceId: a.id,
        targetId: b.id,
        type: "knows",
        status: "claim",
        confidence: relation.confidence,
        reviewState: "accepted",
      },
    ]);
    expect(text).not.toContain("corpo secreto");
  });
});
