import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { elkLayout } from "@/lib/elk";
import { AGENT_OPS, type CanvasCommand, type CommandError, type CommandResult, type NodeRef } from "@/domain/canvas";
import type { EntityType } from "@/domain/model";
import { auditSubjects, recentAudit } from "./audit";
import { listCanvases, listNodes, loadCanvas, saveNodes } from "./canvas";
import { runBatch, type BatchOutcome } from "./canvas-commands";
import { CanvasDraft, runSteps, UNDO_REASON } from "./canvas-steps";
import { ConflictError, type Actor, type Ctx } from "./core";
import { createEntity, deleteEntity } from "./entities";
import { createEvidence, evidenceEntities, linkEvidenceEntity } from "./evidence";
import { addToInvestigation, createInvestigation, memberRoles } from "./investigations";
import { addRelation, updateRelation } from "./statements";

const AGENT: Actor = "agent:run1";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;
let inv: string;
let canvasId: string;

async function entity(label: string, type: EntityType = "person") {
  return (await createEntity(user, { type, label })).entity.id;
}

async function members(...labels: string[]) {
  const ids = await Promise.all(labels.map((l) => entity(l)));
  await addToInvestigation(user, inv, ids);
  return ids;
}

const relate = (sourceId: string, targetId: string, type = "associated_with") =>
  addRelation(user, { sourceId, targetId, type, status: "hypothesis" });

const version = async () => (await loadCanvas(db, canvasId))!.canvas.version;

async function run(commands: CanvasCommand[], actor: Actor = "user", baseVersion?: number): Promise<BatchOutcome> {
  const base = baseVersion ?? (await version());
  return runBatch(db, { canvasId, baseVersion: base, actor, label: "Teste", commands }, elkLayout);
}

async function ok(commands: CanvasCommand[], actor: Actor = "user") {
  const { result, inverse } = await run(commands, actor);
  if (!result.ok) throw new Error(`${result.error}: ${result.message}`);
  return { ...result, inverse };
}

/** The error of a batch that must not write anything. */
async function refused(commands: CanvasCommand[], actor: Actor = "user"): Promise<CommandError> {
  const before = await snapshot();
  const { result } = await run(commands, actor);
  expect(await snapshot()).toEqual(before);
  if (result.ok) throw new Error("the batch was not refused");
  return result.error;
}

async function snapshot() {
  const counts = await db.select(
    `SELECT (SELECT count(*) FROM canvas_node) AS nodes, (SELECT count(*) FROM relation) AS relations,
            (SELECT count(*) FROM audit_log) AS audit, (SELECT count(*) FROM investigation_entity) AS members`,
  );
  return { counts, version: await version() };
}

const refs = (...ids: string[]): { ref: NodeRef }[] => ids.map((id) => ({ ref: { kind: "entity", id } }));
const add = (...ids: string[]): CanvasCommand => ({ op: "add_nodes", nodes: refs(...ids) });
const nodesOf = async () => new Map((await listNodes(db, canvasId)).map((n) => [n.id, n]));
const relation = async (id: string) => (await db.select<Record<string, unknown>>("SELECT * FROM relation WHERE id = ?", [id]))[0]!;
const roleOf = async (id: string) => (await memberRoles(db, inv)).get(id);

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: AGENT };
  inv = (await createInvestigation(user, { title: "Caso" })).id;
  canvasId = (await listCanvases(db, inv))[0]!.id;
});

describe("add_nodes", () => {
  it("adds in one commit, brings non-members into the investigation, and undoes both", async () => {
    const a = await entity("A");
    const { nodeIds, version: v, inverse } = await ok([add(a)]);
    expect(v).toBe(1);
    expect(await roleOf(a)).toBe("related");

    const undone = await runSteps(user, canvasId, inverse);
    expect(undone.version).toBe(2);
    expect((await nodesOf()).size).toBe(0);
    expect(await roleOf(a)).toBeUndefined();

    await runSteps(user, canvasId, undone.inverse);
    expect([...(await nodesOf()).keys()]).toEqual(nodeIds);
    expect(await roleOf(a)).toBe("related");
  });

  it("finds the node when the item is already there", async () => {
    const [a] = await members("A");
    const first = await ok([add(a!)]);
    const second = await ok([add(a!)]);
    expect(second.nodeIds).toEqual(first.nodeIds);
    expect(second.version).toBe(1);
    expect(second.inverse).toEqual([]);
  });

  it("keeps nodes without a position apart", async () => {
    const ids = await members("A", "B", "C");
    await ok([add(...ids)]);
    expect(new Set([...(await nodesOf()).values()].map((n) => `${n.x},${n.y}`)).size).toBe(3);
  });

  it("refuses what does not exist, and a parent that is not a group", async () => {
    const [a, b] = await members("A", "B");
    const { nodeIds } = await ok([add(a!)]);
    expect(await refused([add("nope")])).toBe("not_found");
    expect(await refused([{ op: "add_nodes", nodes: [{ ...refs(b!)[0]!, parentId: nodeIds[0] }] }])).toBe("invalid");
    await deleteEntity(user, b!);
    expect(await refused([add(b!)])).toBe("not_found");
  });

  it("writes nothing when a later command fails", async () => {
    const [a] = await members("A");
    expect(await refused([add(a!), { op: "ungroup", groupId: "nope" }])).toBe("not_found");
  });
});

describe("connect", () => {
  async function pair() {
    const [a, b] = await members("A", "B");
    const { nodeIds } = await ok([add(a!, b!)]);
    return { a: a!, b: b!, from: nodeIds[0]!, to: nodeIds[1]! };
  }

  it("creates a hypothesis of the investigation in the same commit", async () => {
    const { a, b, from, to } = await pair();
    const ev = await createEvidence(user, { kind: "webpage", title: "Página", investigationId: inv });
    const { relationIds, version: v } = await ok([{ op: "connect", from, to, type: "knows", evidenceIds: [ev.id] }]);
    expect(v).toBe(2);
    expect(await relation(relationIds[0]!)).toMatchObject({
      source_id: a,
      target_id: b,
      type: "knows",
      status: "hypothesis",
      review_state: "accepted",
      investigation_id: inv,
    });
    const cited = await db.select("SELECT * FROM citation WHERE target_id = ?", [relationIds[0]!]);
    expect(cited).toHaveLength(1);
    expect((await loadCanvas(db, canvasId))!.relations.map((r) => r.id)).toEqual(relationIds);
  });

  it("waits for review when the agent draws it", async () => {
    const { from, to } = await pair();
    const { relationIds } = await ok([{ op: "connect", from, to, type: "knows", status: "claim" }], AGENT);
    expect(await relation(relationIds[0]!)).toMatchObject({ status: "claim", review_state: "pending", origin: "agent" });
  });

  it("is never born a fact, whoever draws it", async () => {
    const { from, to } = await pair();
    const fact = { op: "connect", from, to, type: "knows", status: "fact" } as unknown as CanvasCommand;
    expect(await refused([fact])).toBe("forbidden");
    expect(await refused([fact], AGENT)).toBe("forbidden");
  });

  it("refuses what makes no sense", async () => {
    const { from, to } = await pair();
    const { nodeIds } = await ok([{ op: "add_text", label: "texto", at: { x: 0, y: 0 } }]);
    expect(await refused([{ op: "connect", from, to: from, type: "knows" }])).toBe("invalid");
    expect(await refused([{ op: "connect", from, to: nodeIds[0]!, type: "knows" }])).toBe("invalid");
    expect(await refused([{ op: "connect", from, to, type: "works_at" }])).toBe("invalid");
    expect(await refused([{ op: "connect", from, to, type: "invented" }])).toBe("invalid");
    expect(await refused([{ op: "connect", from, to, type: "knows", confidence: 101 }])).toBe("invalid");
    expect(await refused([{ op: "connect", from, to, type: "knows", evidenceIds: ["nope"] }])).toBe("not_found");
  });

  it("is retracted by undo and restored by redo", async () => {
    const { from, to } = await pair();
    const { relationIds, inverse } = await ok([{ op: "connect", from, to, type: "knows" }]);
    const id = relationIds[0]!;
    const undone = await runSteps(user, canvasId, inverse);
    expect(await relation(id)).toMatchObject({ retraction_reason: UNDO_REASON });
    expect((await loadCanvas(db, canvasId))!.relations).toEqual([]);
    const redone = await runSteps(user, canvasId, undone.inverse);
    expect(await relation(id)).toMatchObject({ retracted_at: null, retraction_reason: null });
    await runSteps(user, canvasId, redone.inverse);
    expect((await relation(id)).retracted_at).not.toBeNull();
    const trail = await db.select<{ action: string }>("SELECT action FROM audit_log WHERE row_id = ? ORDER BY id", [id]);
    expect(trail.map((t) => t.action)).toEqual(["create", "retract", "restore", "retract"]);
  });

  it("refuses to undo a relation that was edited since", async () => {
    const { from, to } = await pair();
    const { relationIds, inverse } = await ok([{ op: "connect", from, to, type: "knows" }]);
    await updateRelation(user, relationIds[0]!, { confidence: 80 });
    await expect(runSteps(user, canvasId, inverse)).rejects.toThrow("alterada");
    expect((await relation(relationIds[0]!)).retracted_at).toBeNull();
  });
});

describe("evidence and annotations", () => {
  it("links evidence to an entity and undoes it", async () => {
    const [a] = await members("A");
    const ev = await createEvidence(user, { kind: "webpage", title: "Página", investigationId: inv });
    const { nodeIds } = await ok([{ op: "add_nodes", nodes: [...refs(a!), { ref: { kind: "evidence", id: ev.id } }] }]);
    const [entityNode, evidenceNode] = [nodeIds[0]!, nodeIds[1]!];
    expect(await refused([{ op: "link_evidence", evidenceNode: entityNode, entityNode: evidenceNode }])).toBe("invalid");
    const { inverse } = await ok([{ op: "link_evidence", evidenceNode, entityNode }]);
    expect(await evidenceEntities(db, ev.id)).toHaveLength(1);
    expect((await ok([{ op: "link_evidence", evidenceNode, entityNode }])).inverse).toEqual([]);
    await runSteps(user, canvasId, inverse);
    expect(await evidenceEntities(db, ev.id)).toHaveLength(0);
  });

  it("annotates without touching the knowledge base", async () => {
    const [a, b] = await members("A", "B");
    const { nodeIds } = await ok([add(a!, b!)]);
    const { inverse } = await ok([{ op: "annotate", from: nodeIds[0]!, to: nodeIds[1]!, label: " ver " }]);
    const data = (await loadCanvas(db, canvasId))!;
    expect(data.annotations[0]).toMatchObject({ label: "ver", created_by: "user" });
    expect(data.relations).toEqual([]);
    expect(await refused([{ op: "annotate", from: nodeIds[0]!, to: nodeIds[0]! }])).toBe("invalid");
    await runSteps(user, canvasId, inverse);
    expect((await loadCanvas(db, canvasId))!.annotations).toEqual([]);
  });
});

describe("groups and removal", () => {
  async function grouped() {
    const [a, b] = await members("A", "B");
    const { nodeIds } = await ok([
      {
        op: "add_nodes",
        nodes: [
          { ref: { kind: "entity", id: a! }, at: { x: 100, y: 100 } },
          { ref: { kind: "entity", id: b! }, at: { x: 400, y: 300 } },
        ],
      },
    ]);
    const group = await ok([{ op: "group", nodeIds, label: "Família", color: "cat-person" }]);
    return { na: nodeIds[0]!, nb: nodeIds[1]!, groupId: group.nodeIds[0]!, inverse: group.inverse };
  }

  it("keeps the members where they are on the screen, inside and out", async () => {
    const { na, groupId, inverse } = await grouped();
    let nodes = await nodesOf();
    const group = nodes.get(groupId)!;
    expect(group).toMatchObject({ kind: "group", label: "Família", z: -1, style: { color: "cat-person" } });
    const inside = nodes.get(na)!;
    expect(inside.parent_id).toBe(groupId);
    expect([group.x + inside.x, group.y + inside.y]).toEqual([100, 100]);

    const ungrouped = await ok([{ op: "ungroup", groupId }]);
    expect((await nodesOf()).get(na)).toMatchObject({ parent_id: null, x: 100, y: 100 });
    await runSteps(user, canvasId, ungrouped.inverse);
    await runSteps(user, canvasId, inverse);
    nodes = await nodesOf();
    expect(nodes.has(groupId)).toBe(false);
    expect(nodes.get(na)).toMatchObject({ parent_id: null, x: 100, y: 100 });
  });

  it("brings back a removed group, its members, its annotations and their places", async () => {
    const { na, nb, groupId } = await grouped();
    await ok([{ op: "annotate", from: na, to: nb }]);
    const before = await loadCanvas(db, canvasId);
    const { inverse } = await ok([{ op: "remove_nodes", nodeIds: [groupId, na] }]);
    expect([...(await nodesOf()).keys()]).toEqual([nb]);
    expect((await loadCanvas(db, canvasId))!.annotations).toEqual([]);
    await runSteps(user, canvasId, inverse);
    const after = (await loadCanvas(db, canvasId))!;
    const shape = (d: typeof after) =>
      d.nodes.map((n) => ({ id: n.id, parent: n.parent_id, x: n.x, y: n.y })).sort((x, y) => x.id.localeCompare(y.id));
    expect(shape(after)).toEqual(shape(before!));
    expect(after.annotations.map((x) => x.id)).toEqual(before!.annotations.map((x) => x.id));
  });

  it("does not remove anything from the knowledge base", async () => {
    const { na } = await grouped();
    const { ref_id } = (await nodesOf()).get(na)!;
    await ok([{ op: "remove_nodes", nodeIds: [na] }]);
    expect(await db.select("SELECT 1 FROM entity WHERE id = ? AND deleted_at IS NULL", [ref_id])).toHaveLength(1);
    expect(await roleOf(ref_id!)).toBe("related");
  });

  it("refuses nesting, empty names and empty groups", async () => {
    const { na, groupId } = await grouped();
    expect(await refused([{ op: "group", nodeIds: [groupId], label: "X" }])).toBe("invalid");
    expect(await refused([{ op: "group", nodeIds: [na], label: "  " }])).toBe("invalid");
    expect(await refused([{ op: "group", nodeIds: [], label: "X" }])).toBe("invalid");
  });
});

describe("hidden relations", () => {
  it("hides only on this canvas and undoes it", async () => {
    const [a, b] = await members("A", "B");
    const rel = await relate(a!, b!);
    await ok([add(a!, b!)]);
    const { inverse } = await ok([{ op: "hide_relations", relationIds: [rel.id], hidden: true }]);
    expect((await loadCanvas(db, canvasId))!.relations).toEqual([]);
    expect(await relation(rel.id)).toMatchObject({ retracted_at: null });
    await runSteps(user, canvasId, inverse);
    expect((await loadCanvas(db, canvasId))!.relations.map((r) => r.id)).toEqual([rel.id]);
    expect(await refused([{ op: "hide_relations", relationIds: ["nope"], hidden: true }])).toBe("not_found");
  });
});

describe("expand", () => {
  it("brings neighbours once, up to the limit, as members, and undoes both", async () => {
    const [a] = await members("A");
    const others = await Promise.all(Array.from({ length: 30 }, (_, i) => entity(`N${i}`)));
    for (const id of others) await relate(a!, id);
    await relate(others[0]!, a!, "knows");
    const { nodeIds } = await ok([add(a!)]);
    const { nodeIds: added, inverse } = await ok([{ op: "expand", nodeId: nodeIds[0]! }]);
    expect(added).toHaveLength(25);
    const nodes = await nodesOf();
    expect(new Set(added.map((id) => `${nodes.get(id)!.x},${nodes.get(id)!.y}`)).size).toBe(25);
    expect(await roleOf(nodes.get(added[0]!)!.ref_id!)).toBe("related");
    expect((await loadCanvas(db, canvasId))!.nodes.find((n) => n.ref_id === a)!.entity!.neighbors).toBe(5);

    await runSteps(user, canvasId, inverse);
    expect((await nodesOf()).size).toBe(1);
    expect((await memberRoles(db, inv)).size).toBe(1);

    const some = await ok([{ op: "expand", nodeId: nodeIds[0]!, relationTypes: ["knows"], limit: 3 }]);
    expect(some.nodeIds).toHaveLength(1);
    expect(await refused([{ op: "expand", nodeId: nodeIds[0]!, limit: 26 }])).toBe("invalid");
  });
});

describe("view commands", () => {
  it("moves, sizes, colours and pins without a new version, and undoes it", async () => {
    const [a] = await members("A");
    const { nodeIds } = await ok([add(a!)]);
    const id = nodeIds[0]!;
    const before = (await nodesOf()).get(id)!;
    const { version: v, inverse } = await ok([
      { op: "move_nodes", moves: [{ nodeId: id, x: 50, y: 60 }] },
      { op: "resize_node", nodeId: id, w: 300, h: 90 },
      { op: "set_style", nodeIds: [id], color: "neutral" },
      { op: "pin", nodeIds: [id], pinned: true },
    ]);
    expect(v).toBe(1);
    expect((await nodesOf()).get(id)).toMatchObject({ x: 50, y: 60, w: 300, h: 90, pinned: true, style: { color: "neutral" } });
    await runSteps(user, canvasId, inverse);
    const { updated_at: _, ...same } = before;
    expect((await nodesOf()).get(id)).toMatchObject(same);
    expect(await refused([{ op: "move_nodes", moves: [{ nodeId: id, x: NaN, y: 0 }] }])).toBe("invalid");
    expect(await refused([{ op: "resize_node", nodeId: id, w: 0, h: 10 }])).toBe("invalid");
    expect(await refused([{ op: "collapse", groupId: id, collapsed: true }])).toBe("invalid");
  });

  it("lays out around what is pinned and undoes it", async () => {
    const ids = await members("A", "B", "C");
    await relate(ids[0]!, ids[1]!);
    await relate(ids[1]!, ids[2]!);
    const { nodeIds } = await ok([add(...ids)]);
    await saveNodes(user, canvasId, [{ id: nodeIds[0]!, x: 900, y: 900, pinned: true }]);
    const before = await nodesOf();
    const scope = { kind: "nodes" as const, nodeIds };
    const { inverse, version: v } = await ok([{ op: "layout", algorithm: "stress", scope }], AGENT);
    expect(v).toBe(1);
    const after = await nodesOf();
    expect(after.get(nodeIds[0]!)).toMatchObject({ x: 900, y: 900 });
    expect(after.get(nodeIds[2]!)).not.toMatchObject({ x: before.get(nodeIds[2]!)!.x, y: before.get(nodeIds[2]!)!.y });
    await runSteps(user, canvasId, inverse);
    const undone = await nodesOf();
    for (const id of nodeIds) expect(undone.get(id)).toMatchObject({ x: before.get(id)!.x, y: before.get(id)!.y });
    expect(await refused([{ op: "layout", algorithm: "radial", scope: { kind: "unpinned" } }])).toBe("invalid");
  });

  it("does not lay out along hidden relations", async () => {
    const ids = await members("A", "B", "C");
    const rel = await relate(ids[0]!, ids[1]!);
    const { nodeIds } = await ok([add(...ids), { op: "hide_relations", relationIds: [rel.id], hidden: true }]);
    const seen: number[] = [];
    await runBatch(
      db,
      {
        canvasId,
        baseVersion: 1,
        actor: "user",
        label: "Organizar",
        commands: [{ op: "layout", algorithm: "stress", scope: { kind: "nodes", nodeIds } }],
      },
      async (graph) => {
        seen.push(graph.edges?.length ?? 0);
        return graph;
      },
    );
    expect(Math.max(0, ...seen)).toBe(0);
  });

  it("hands highlight and focus back without writing", async () => {
    const [a] = await members("A");
    const { nodeIds } = await ok([add(a!)]);
    const { effects, inverse, result } = await run([{ op: "highlight", nodeIds }, { op: "focus", nodeIds }]);
    expect(effects.map((e) => e.op)).toEqual(["highlight", "focus"]);
    expect(inverse).toEqual([]);
    expect(result).toMatchObject({ ok: true, version: 1 });
    expect(await refused([{ op: "focus", nodeIds: ["nope"] }])).toBe("not_found");
  });
});

describe("conflict", () => {
  it("refuses a structural batch built on an old version, and not a move", async () => {
    const [a, b] = await members("A", "B");
    const { nodeIds } = await ok([add(a!)]);
    const stale = await run([add(b!)], "user", 0);
    expect(stale.result).toMatchObject({ ok: false, error: "version_conflict" });
    const move = await run([{ op: "move_nodes", moves: [{ nodeId: nodeIds[0]!, x: 1, y: 1 }] }], "user", 0);
    expect(move.result.ok).toBe(true);
  });

  it("lets only one of two writers that read the same version win", async () => {
    const [a] = await members("A");
    const late = await CanvasDraft.load(user, canvasId);
    await ok([add(a!)]);
    await late.apply({ step: "add_members", entityIds: [await entity("B")] });
    await expect(late.commit()).rejects.toBeInstanceOf(ConflictError);
    expect((await memberRoles(db, inv)).size).toBe(1);
  });

  it("answers not_found for a canvas that is gone", async () => {
    const { result } = await runBatch(
      db,
      { canvasId: "nope", baseVersion: 0, actor: "user", label: "x", commands: [] },
      elkLayout,
    );
    expect(result).toMatchObject({ ok: false, error: "not_found" } satisfies Partial<CommandResult>);
  });
});

describe("the agent", () => {
  const USER_ONLY: CanvasCommand[] = [
    { op: "remove_nodes", nodeIds: [] },
    { op: "move_nodes", moves: [] },
    { op: "resize_node", nodeId: "x", w: 1, h: 1 },
    { op: "link_evidence", evidenceNode: "x", entityNode: "y" },
    { op: "annotate", from: "x", to: "y" },
    { op: "add_text", label: "oi", at: { x: 0, y: 0 } },
    { op: "ungroup", groupId: "x" },
    { op: "collapse", groupId: "x", collapsed: true },
    { op: "set_style", nodeIds: [], color: "neutral" },
    { op: "pin", nodeIds: [], pinned: false },
    { op: "hide_relations", relationIds: [], hidden: true },
  ];

  it("may use only its own commands", async () => {
    for (const command of USER_ONLY) {
      expect((AGENT_OPS as readonly string[]).includes(command.op)).toBe(false);
      expect(await refused([command], AGENT)).toBe("forbidden");
    }
  });

  it("brings in only members and neighbours of what is on the canvas", async () => {
    const [a] = await members("A");
    const [near, far] = [await entity("Perto"), await entity("Longe")];
    await relate(a!, near);
    expect(await refused([add(near)], AGENT)).toBe("forbidden");
    await ok([add(a!)], AGENT);
    const { nodeIds } = await ok([add(near)], AGENT);
    expect((await nodesOf()).get(nodeIds[0]!)!.added_by).toBe(AGENT);
    expect(await refused([add(far)], AGENT)).toBe("forbidden");
  });

  it("cites only evidence it can reach", async () => {
    const [a, b] = await members("A", "B");
    const { nodeIds } = await ok([add(a!, b!)]);
    const ev = await createEvidence(user, { kind: "webpage", title: "De outro caso" });
    const connect: CanvasCommand = {
      op: "connect",
      from: nodeIds[0]!,
      to: nodeIds[1]!,
      type: "knows",
      evidenceIds: [ev.id],
    };
    expect(await refused([connect], AGENT)).toBe("forbidden");
    await linkEvidenceEntity(user, ev.id, a!);
    expect((await ok([connect], AGENT)).relationIds).toHaveLength(1);
  });

  it("has limits on commands, nodes and highlights", async () => {
    const [a] = await members("A");
    const { nodeIds } = await ok([add(a!)]);
    const focus: CanvasCommand = { op: "focus", nodeIds };
    expect((await run(Array(50).fill(focus), AGENT)).result.ok).toBe(true);
    expect(await refused(Array(51).fill(focus), AGENT)).toBe("limit");
    expect(await refused([{ op: "highlight", ttlMs: 10_001 }], AGENT)).toBe("limit");

    const many = await members(...Array.from({ length: 101 }, (_, i) => `M${i}`));
    expect(await refused([add(...many)], AGENT)).toBe("limit");
    expect((await ok([add(...many.slice(0, 100))], AGENT)).nodeIds).toHaveLength(100);
  });

  it("cannot undo or redo", async () => {
    const [a] = await members("A");
    const { inverse } = await ok([add(a!)], AGENT);
    await expect(runSteps(agent, canvasId, inverse)).rejects.toThrow("pessoa");
    await runSteps(user, canvasId, inverse);
    expect((await nodesOf()).size).toBe(0);
  });
});

describe("audit", () => {
  it("names what left the canvas and what was hidden in it", async () => {
    const [a, b] = await members("Ana", "Bruno");
    const rel = await relate(a!, b!, "knows");
    const { nodeIds } = await ok([add(a!, b!), { op: "hide_relations", relationIds: [rel.id], hidden: true }]);
    await ok([{ op: "remove_nodes", nodeIds: [nodeIds[0]!] }]);
    const entries = await recentAudit(db);
    const subjects = await auditSubjects(db, entries);
    const text = (tbl: string, action: string) =>
      entries.filter((e) => e.tbl === tbl && e.action === action).map((e) => subjects.get(e.id));
    expect(text("canvas_node", "delete")).toEqual(["Ana"]);
    expect(text("canvas_hidden_relation", "link")).toEqual(["Canvas principal · Ana conhece Bruno"]);
  });
});
