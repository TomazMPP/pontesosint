import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { DEFAULT_FILTERS, type NodeRef } from "@/domain/canvas";
import type { EntityType } from "@/domain/model";
import {
  canvasNeighbors,
  createCanvas,
  deleteCanvas,
  duplicateCanvas,
  listCanvases,
  loadCanvas,
  renameCanvas,
  restoreCanvas,
  runTainted,
  saveFilters,
  saveNodes,
  saveViewport,
} from "./canvas";
import { CanvasDraft } from "./canvas-steps";
import { commit, insertStmt, newId, type Ctx } from "./core";
import { createEntity, deleteEntity } from "./entities";
import { createEvidence } from "./evidence";
import { addToInvestigation, createInvestigation } from "./investigations";
import { createNote } from "./notes";
import { addRelation } from "./statements";

const T = "2026-01-01T00:00:00.000Z";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;
let inv: string;
let canvasId: string;

async function entity(label: string, type: EntityType = "person") {
  return (await createEntity(user, { type, label })).entity.id;
}

const relate = (sourceId: string, targetId: string, extra: object = {}) =>
  addRelation(user, { sourceId, targetId, type: "associated_with", status: "hypothesis", ...extra });

/** Straight to the canvas, without the command rules. */
async function place(refs: NodeRef[]): Promise<string[]> {
  const draft = await CanvasDraft.load(user, canvasId);
  const nodes = refs.map((ref, i) => ({
    id: newId(),
    canvas_id: canvasId,
    kind: ref.kind,
    ref_id: ref.id,
    parent_id: null,
    label: null,
    x: i * 10,
    y: 0,
    w: null,
    h: null,
    pinned: false,
    collapsed: false,
    style: {},
    z: 0,
    added_by: "user",
    created_at: T,
    updated_at: T,
  }));
  await draft.apply({ step: "insert_nodes", nodes });
  await draft.commit();
  return nodes.map((n) => n.id);
}

const entities = (...ids: string[]) => ids.map((id): NodeRef => ({ kind: "entity", id }));

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
  inv = (await createInvestigation(user, { title: "Caso" })).id;
  canvasId = (await listCanvases(db, inv))[0]!.id;
});

describe("canvases", () => {
  it("creates, renames, deletes and brings back", async () => {
    const c = await createCanvas(user, inv, "  Linha do tempo ");
    expect(c.name).toBe("Linha do tempo");
    await renameCanvas(user, c.id, "Pessoas");
    expect((await listCanvases(db, inv)).map((x) => x.name).sort()).toEqual(["Canvas principal", "Pessoas"]);

    await deleteCanvas(user, c.id);
    expect((await listCanvases(db, inv)).map((x) => x.id)).not.toContain(c.id);
    expect((await listCanvases(db, inv, { includeDeleted: true })).map((x) => x.id)).toContain(c.id);
    await restoreCanvas(user, c.id);
    expect((await listCanvases(db, inv)).map((x) => x.id)).toContain(c.id);

    const actions = await db.select<{ action: string }>(
      "SELECT action FROM audit_log WHERE tbl = 'canvas' AND row_id = ? ORDER BY id",
      [c.id],
    );
    expect(actions.map((a) => a.action)).toEqual(["create", "update", "delete", "restore"]);
  });

  it("refuses an empty name and any machine", async () => {
    await expect(createCanvas(user, inv, "  ")).rejects.toThrow("obrigatório");
    await expect(createCanvas(agent, inv, "X")).rejects.toThrow("humana");
    await expect(renameCanvas(agent, canvasId, "X")).rejects.toThrow("humana");
    await expect(deleteCanvas(agent, canvasId)).rejects.toThrow("humana");
    await expect(saveNodes(agent, canvasId, [])).rejects.toThrow("comandos");
    await expect(saveViewport(agent, canvasId, { x: 0, y: 0, zoom: 1 })).rejects.toThrow("comandos");
    await expect(saveFilters(agent, canvasId, DEFAULT_FILTERS)).rejects.toThrow("comandos");
  });

  it("duplicates nodes, groups, annotations, hidden relations and settings", async () => {
    const [a, b] = [await entity("A"), await entity("B")];
    const rel = await relate(a, b);
    const [na, nb] = await place(entities(a, b));
    const draft = await CanvasDraft.load(user, canvasId);
    const group = { ...draft.node(na!), id: newId(), kind: "group" as const, ref_id: null, label: "G" };
    const annotation = {
      id: newId(),
      canvas_id: canvasId,
      from_node: na!,
      to_node: nb!,
      label: "anotação",
      style: {},
      created_by: "user",
      created_at: T,
      updated_at: T,
    };
    await draft.apply({ step: "insert_nodes", nodes: [group] });
    await draft.apply({ step: "set_parent", moves: [{ id: na!, parent_id: group.id, x: 1, y: 2 }] });
    await draft.apply({ step: "insert_annotations", annotations: [annotation] });
    await draft.apply({ step: "set_hidden", relationIds: [rel.id], hidden: true });
    await draft.commit();
    await saveFilters(user, canvasId, { ...DEFAULT_FILTERS, minConfidence: 40 });

    const copy = await duplicateCanvas(user, canvasId);
    const [from, to] = [(await loadCanvas(db, canvasId))!, (await loadCanvas(db, copy.id))!];
    const shape = (data: typeof from) => data.nodes.map((n) => [n.kind, n.ref_id, n.label, n.x, n.y]).sort();
    expect(to.canvas).toMatchObject({ name: "Canvas principal (cópia)", version: 0 });
    expect(shape(to)).toEqual(shape(from));
    expect(to.nodes.some((n) => from.nodes.some((o) => o.id === n.id))).toBe(false);
    const child = to.nodes.find((n) => n.ref_id === a)!;
    expect(child.parent_id).toBe(to.nodes.find((n) => n.kind === "group")!.id);
    expect(to.annotations[0]).toMatchObject({ label: "anotação", from_node: child.id });
    expect(to.hiddenRelationIds).toEqual([rel.id]);
    expect(to.filters.minConfidence).toBe(40);
  });
});

describe("loadCanvas", () => {
  it("brings what the cards show and the edges between entities of the canvas", async () => {
    const [a, b, c] = [await entity("A"), await entity("B"), await entity("C")];
    await addToInvestigation(user, inv, [a]);
    const rel = await relate(a, b);
    await relate(a, c);
    const ev = await createEvidence(user, { kind: "webpage", title: "Página", entityIds: [a] });
    const note = await createNote(user, { body: "corpo da nota", entityIds: [b], investigationId: inv });
    await place([...entities(a, b), { kind: "evidence", id: ev.id }, { kind: "note", id: note.id }]);

    const data = (await loadCanvas(db, canvasId))!;
    const by = (id: string) => data.nodes.find((n) => n.ref_id === id)!;
    expect(by(a).entity).toMatchObject({ label: "A", type: "person", member: true, neighbors: 1 });
    expect(by(b).entity).toMatchObject({ member: false, neighbors: 0 });
    expect(by(ev.id).evidence).toMatchObject({ title: "Página", kind: "webpage" });
    expect(by(note.id).note).toMatchObject({ excerpt: "corpo da nota", origin: "user" });
    expect(data.relations.map((r) => r.id)).toEqual([rel.id]);
    expect(data.links.map((l) => [l.kind, l.to_node])).toEqual([
      ["evidence", by(a).id],
      ["note", by(b).id],
    ]);
    expect(await loadCanvas(db, "nope")).toBeNull();
  });

  it("keeps a node whose entity was deleted", async () => {
    const a = await entity("A");
    await place(entities(a));
    await deleteEntity(user, a);
    const data = (await loadCanvas(db, canvasId))!;
    expect(data.nodes[0]!.entity).toMatchObject({ label: "A" });
    expect(data.nodes[0]!.entity!.deleted_at).not.toBeNull();
  });

  it("leaves out retracted, rejected, hidden and foreign relations", async () => {
    const other = (await createInvestigation(user, { title: "Outro" })).id;
    const [a, b] = [await entity("A"), await entity("B")];
    const kept = await relate(a, b, { investigationId: inv });
    const free = await relate(a, b, { type: "knows" });
    const hidden = await relate(a, b, { type: "mentions" });
    const foreign = await relate(a, b, { investigationId: other });
    const rejected = await relate(b, a);
    const retracted = await relate(b, a, { type: "knows" });
    await place(entities(a, b));
    await db.execute("UPDATE relation SET review_state = 'rejected' WHERE id = ?", [rejected.id]);
    await db.execute("UPDATE relation SET retracted_at = ? WHERE id = ?", [T, retracted.id]);
    const draft = await CanvasDraft.load(user, canvasId);
    await draft.apply({ step: "set_hidden", relationIds: [hidden.id], hidden: true });
    await draft.commit();

    const ids = async () => (await loadCanvas(db, canvasId))!.relations.map((r) => r.id).sort();
    expect(await ids()).toEqual([kept.id, free.id].sort());
    expect((await loadCanvas(db, canvasId))!.hidden.map((r) => r.id)).toEqual([hidden.id]);

    await saveFilters(user, canvasId, {
      ...DEFAULT_FILTERS,
      otherInvestigations: true,
      reviewStates: ["accepted", "pending", "rejected"],
    });
    expect(await ids()).toEqual([kept.id, free.id, foreign.id, rejected.id].sort());
  });
});

describe("view state", () => {
  it("saves positions, colour, pin, viewport and filters without audit or version", async () => {
    const [n] = await place(entities(await entity("A")));
    const audits = async () => (await db.select<{ n: number }>("SELECT count(*) AS n FROM audit_log"))[0]!.n;
    const before = await audits();
    const version = (await loadCanvas(db, canvasId))!.canvas.version;
    await saveNodes(user, canvasId, [{ id: n!, x: 7, y: 8, w: 300, pinned: true, style: { color: "cat-person" } }]);
    await saveViewport(user, canvasId, { x: 1, y: 2, zoom: 0.5 });
    await saveFilters(user, canvasId, { ...DEFAULT_FILTERS, mode: "hide" });
    const data = (await loadCanvas(db, canvasId))!;
    expect(data.nodes[0]).toMatchObject({ x: 7, y: 8, w: 300, pinned: true, style: { color: "cat-person" } });
    expect(data.canvas).toMatchObject({ viewport_x: 1, viewport_y: 2, zoom: 0.5, version });
    expect(data.filters.mode).toBe("hide");
    expect(await audits()).toBe(before);
  });

  it("does not move nodes of another canvas", async () => {
    const [n] = await place(entities(await entity("A")));
    const other = await createCanvas(user, inv, "Outro");
    await saveNodes(user, other.id, [{ id: n!, x: 99 }]);
    expect((await loadCanvas(db, canvasId))!.nodes[0]!.x).toBe(0);
  });
});

describe("account names", () => {
  const account = async (platform: string) =>
    (await createEntity(user, { type: "account", data: { platform, handle: "ana_exemplo" } })).entity.id;

  it("gives cards and neighbours the platform their name needs", async () => {
    const [gh, rd, ana] = [await account("github"), await account("reddit"), await entity("Ana")];
    await relate(ana, rd, { type: "owns_account" });
    await place(entities(gh, ana));

    const data = (await loadCanvas(db, canvasId))!;
    const by = (id: string) => data.nodes.find((n) => n.ref_id === id)!;
    expect(by(gh).entity).toMatchObject({ label: "@ana_exemplo", data: { platform: "github" } });
    // The platform travels in `data` only, as the card type says.
    expect(by(gh).entity).not.toHaveProperty("platform");
    expect(by(ana).entity!.data).toEqual({});
    expect((await canvasNeighbors(db, canvasId, ana)).map((f) => [f.label, f.data])).toEqual([
      ["@ana_exemplo", { platform: "reddit" }],
    ]);
  });
});

describe("canvasNeighbors", () => {
  it("offers what is not on the canvas, by relation type", async () => {
    const [a, b, c, d] = [await entity("A"), await entity("B"), await entity("C"), await entity("D")];
    await relate(a, b);
    await relate(c, a, { type: "knows" });
    await relate(a, d);
    const ev = await createEvidence(user, { kind: "webpage", title: "Página", entityIds: [a] });
    await place(entities(a, b));

    const found = await canvasNeighbors(db, canvasId, a);
    expect(found.map((f) => [f.kind, f.label, f.via])).toEqual([
      ["entity", "D", "associated_with"],
      ["entity", "C", "knows"],
      ["evidence", "Página", null],
    ]);
    expect(found[2]!.id).toBe(ev.id);
    expect((await canvasNeighbors(db, canvasId, a, { relationTypes: ["knows"] })).map((f) => f.id)).toEqual([c]);

    await deleteEntity(user, d);
    expect((await canvasNeighbors(db, canvasId, a)).map((f) => f.id)).not.toContain(d);
  });

  it("does not show notes of another investigation", async () => {
    const a = await entity("A");
    const other = (await createInvestigation(user, { title: "Outro" })).id;
    await createNote(user, { body: "segredo", entityIds: [a], investigationId: other });
    await place(entities(a));
    expect(await canvasNeighbors(db, canvasId, a)).toEqual([]);
  });
});

describe("runTainted", () => {
  it("knows the runs that read content from outside", async () => {
    const run = { started_at: T };
    const session = { title: "S", provider: "anthropic", model: "m", created_at: T, updated_at: T };
    // Two sessions: a later run of a tainted session starts tainted.
    await commit(
      user,
      [
        insertStmt("agent_session", { ...session, id: "s1" }),
        insertStmt("agent_session", { ...session, id: "s2" }),
        insertStmt("agent_run", { ...run, session_id: "s1", id: "outside", status: "completed", tainted: 1 }),
        insertStmt("agent_run", { ...run, session_id: "s2", id: "inside" }),
      ],
      ["agent_run"],
    );
    expect(await runTainted(db, "outside")).toBe(true);
    expect(await runTainted(db, "inside")).toBe(false);
    expect(await runTainted(db, "unknown")).toBe(false);
  });
});
