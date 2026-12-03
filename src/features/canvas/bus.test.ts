import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { CanvasCommand } from "@/domain/canvas";
import { listCanvases, listNodes, loadCanvas } from "@/repo/canvas";
import { applyAgentCanvas, readCanvasForAgent } from "@/repo/canvas-agent";
import { CanvasBus, canvasBus, type CanvasEvent } from "@/repo/canvas-bus";
import { runBatch } from "@/repo/canvas-commands";
import type { Ctx } from "@/repo/core";
import { createEntity } from "@/repo/entities";
import { createEvidence } from "@/repo/evidence";
import { addToInvestigation, createInvestigation } from "@/repo/investigations";
import { createNote } from "@/repo/notes";
import { addRelation, updateRelation } from "@/repo/statements";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;
let inv: string;
let canvasId: string;
let bus: CanvasBus;

async function member(label: string) {
  const { entity } = await createEntity(user, { type: "person", label });
  await addToInvestigation(user, inv, [entity.id]);
  return entity.id;
}

const add = (...ids: string[]): CanvasCommand => ({
  op: "add_nodes",
  nodes: ids.map((id) => ({ ref: { kind: "entity", id } })),
});

async function run(label: string, commands: CanvasCommand[]) {
  const result = await bus.run(label, commands);
  if (!result.ok) throw new Error(result.message);
  return result;
}

/** Somebody who does not go through the bus of this screen. */
const elsewhere = (commands: CanvasCommand[], baseVersion: number) =>
  runBatch(db, { canvasId, baseVersion, actor: "user", label: "x", commands }, async (g) => g);

const count = async () => (await listNodes(db, canvasId)).length;

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
  inv = (await createInvestigation(user, { title: "Caso" })).id;
  canvasId = (await listCanvases(db, inv))[0]!.id;
  bus = canvasBus(db, canvasId);
});

describe("CanvasBus", () => {
  it("undoes and redoes by name, and a new command forgets the redo", async () => {
    const [a, b] = [await member("A"), await member("B")];
    await run("Adicionar A", [add(a)]);
    await run("Adicionar B", [add(b)]);
    expect(bus.history).toEqual({ undo: "Adicionar B", redo: null });
    expect(await bus.undo()).toEqual({ ok: true, label: "Adicionar B" });
    expect(bus.history).toEqual({ undo: "Adicionar A", redo: "Adicionar B" });
    await bus.redo();
    expect(await count()).toBe(2);
    await bus.undo();
    await bus.undo();
    expect(await count()).toBe(0);
    expect(await bus.undo()).toBeNull();
    await run("Adicionar B", [add(b)]);
    expect(bus.history).toEqual({ undo: "Adicionar B", redo: null });
    expect(await bus.redo()).toBeNull();
  });

  it("remembers 100 steps", async () => {
    const a = await member("A");
    const { nodeIds } = await run("Adicionar", [add(a)]);
    for (let i = 0; i < 100; i++) {
      await run(`Mover ${i}`, [{ op: "move_nodes", moves: [{ nodeId: nodeIds[0]!, x: i, y: 0 }] }]);
    }
    let steps = 0;
    while (await bus.undo()) steps++;
    expect(steps).toBe(100);
    expect(await count()).toBe(1);
  });

  it("runs commands one after the other", async () => {
    const ids = [await member("A"), await member("B"), await member("C")];
    const results = await Promise.all(ids.map((id) => bus.run("Adicionar", [add(id)])));
    expect(results.map((r) => r.ok && r.version)).toEqual([1, 2, 3]);
  });

  it("reapplies once when the canvas changed elsewhere", async () => {
    const [a, b, c] = [await member("A"), await member("B"), await member("C")];
    await run("Adicionar A", [add(a)]);
    await elsewhere([add(b)], 1);
    expect(await run("Adicionar C", [add(c)])).toMatchObject({ version: 3 });
    expect(await count()).toBe(3);
  });

  it("explains when what it needed is gone", async () => {
    const [a, b] = [await member("A"), await member("B")];
    const { nodeIds } = await run("Adicionar", [add(a, b)]);
    await elsewhere([{ op: "remove_nodes", nodeIds: [nodeIds[0]!] }], 1);
    const result = await bus.run("Ligar", [{ op: "connect", from: nodeIds[0]!, to: nodeIds[1]!, type: "knows" }]);
    expect(result).toMatchObject({ ok: false, error: "not_found" });
    expect(!result.ok && result.message).toContain("mudou em outro lugar");
  });

  it("refuses to undo an edited relation, says so and lets go of the step", async () => {
    const [a, b] = [await member("A"), await member("B")];
    const { nodeIds } = await run("Adicionar", [add(a, b)]);
    const { relationIds } = await run("Ligar", [
      { op: "connect", from: nodeIds[0]!, to: nodeIds[1]!, type: "knows" },
    ]);
    await updateRelation(user, relationIds[0]!, { confidence: 10 });
    const refused = await bus.undo();
    expect(refused).toMatchObject({ ok: false, label: "Ligar" });
    expect(refused && !refused.ok && refused.message).toContain("saiu do histórico");
    expect(bus.history.undo).toBe("Adicionar");
    expect((await loadCanvas(db, canvasId))!.relations).toHaveLength(1);
  });

  it("sends view commands to who is watching and nothing to the history", async () => {
    const a = await member("A");
    const { nodeIds } = await run("Adicionar", [add(a)]);
    const events: CanvasEvent[] = [];
    const stop = bus.subscribe((e) => events.push(e));
    await run("Destacar", [{ op: "highlight", nodeIds }]);
    stop();
    await run("Focar", [{ op: "focus", nodeIds }]);
    expect(events).toEqual([{ type: "effect", command: { op: "highlight", nodeIds } }]);
    expect(bus.history.undo).toBe("Adicionar");
  });
});

describe("applyAgentCanvas", () => {
  const apply = (commands: unknown[], target: object = {}) =>
    applyAgentCanvas(agent, { canvasId, ...target }, { rationale: "Organizar o caso", commands });

  it("is one step that a person can undo, and says what it did", async () => {
    const [a, b] = [await member("A"), await member("B")];
    const events: CanvasEvent[] = [];
    bus.subscribe((e) => events.push(e));
    const result = await apply([add(a, b)]);
    expect(result).toMatchObject({ ok: true, version: 1 });
    expect(bus.history.undo).toBe("Agente: Organizar o caso");
    expect(events.find((e) => e.type === "agent")).toMatchObject({
      batch: { rationale: "Organizar o caso" },
      result,
      addedNodeIds: result.ok && result.nodeIds,
    });
    const audit = await db.select<{ actor: string; reason: string }>(
      "SELECT actor, reason FROM audit_log WHERE tbl = 'canvas_node'",
    );
    expect(new Set(audit.map((x) => `${x.actor} ${x.reason}`))).toEqual(new Set(["agent:run1 Organizar o caso"]));
    await bus.undo();
    expect(await count()).toBe(0);
  });

  it("answers a conflict with the canvas as it is now", async () => {
    const [a, b] = [await member("A"), await member("B")];
    await run("Adicionar A", [add(a)]);
    const result = await apply([add(b)], { baseVersion: 0 });
    expect(result).toMatchObject({ ok: false, error: "version_conflict", canvas: { version: 1 } });
    expect(result.canvas!.nodes.map((n) => n.label)).toEqual(["A"]);
    expect(await count()).toBe(1);
  });

  it("refuses what the schema does not know", async () => {
    const a = await member("A");
    const error = async (commands: unknown[]) => {
      const result = await apply(commands);
      return result.ok ? null : result.error;
    };
    expect(await error([{ op: "remove_nodes", nodeIds: ["x"] }])).toBe("invalid");
    expect(await error([{ ...add(a), actor: "user" }])).toBe("invalid");
    expect(await error([{ op: "connect", from: "a", to: "b", type: "knows", status: "fact" }])).toBe("invalid");
    expect(await error([{ op: "connect", from: "a", to: "b", type: "knows", confidence: 101 }])).toBe("invalid");
    expect(await error([])).toBe("invalid");
    expect(await error(Array(51).fill({ op: "focus", nodeIds: ["x"] }))).toBe("limit");
    expect(await error([add(...Array<string>(101).fill(a))])).toBe("limit");
    expect(await error([{ op: "highlight", ttlMs: 10_001 }])).toBe("limit");
    const noReason = await applyAgentCanvas(agent, { canvasId }, { commands: [add(a)] });
    expect(noReason).toMatchObject({ ok: false, error: "invalid" });
    const chosenCanvas = { rationale: "x", canvasId: "y", commands: [add(a)] };
    expect(await applyAgentCanvas(agent, { canvasId }, chosenCanvas)).toMatchObject({ ok: false, error: "invalid" });
    expect(await count()).toBe(0);
  });

  it("is only for the agent", async () => {
    const input = { rationale: "x", commands: [{ op: "focus", nodeIds: ["x"] }] };
    await expect(applyAgentCanvas(user, { canvasId }, input)).rejects.toThrow("agente");
    await expect(applyAgentCanvas({ db, actor: "tool:run1" }, { canvasId }, input)).rejects.toThrow("agente");
  });
});

describe("readCanvasForAgent", () => {
  it("gives ids, types, labels, status and confidence, and no content", async () => {
    const [a, b] = [await member("A"), await member("B")];
    const ev = await createEvidence(user, {
      kind: "webpage",
      title: "Página",
      url: "https://exemplo.invalid/segredo",
      investigationId: inv,
      entityIds: [a],
    });
    const note = await createNote(user, { body: "corpo secreto", investigationId: inv, entityIds: [a] });
    const rel = await addRelation(user, {
      sourceId: a,
      targetId: b,
      type: "knows",
      status: "hypothesis",
      confidence: 40,
      investigationId: inv,
    });
    await run("Adicionar", [
      add(a, b),
      { op: "add_nodes", nodes: [{ ref: { kind: "evidence", id: ev.id } }, { ref: { kind: "note", id: note.id } }] },
    ]);

    const view = (await readCanvasForAgent(db, canvasId))!;
    const at = (refId: string) => view.nodes.find((n) => n.refId === refId)!;
    expect(view.version).toBe(1);
    expect(at(a)).toMatchObject({ kind: "entity", type: "person", label: "A", pinned: false });
    expect(at(ev.id)).toMatchObject({ kind: "evidence", type: "webpage", label: "Página" });
    expect(at(note.id)).toMatchObject({ kind: "note", type: "note", label: "Nota" });
    expect(view.relations).toEqual([
      { id: rel.id, from: at(a).id, to: at(b).id, type: "knows", status: "hypothesis", confidence: 40 },
    ]);
    expect(JSON.stringify(view)).not.toContain("secreto");
    expect(JSON.stringify(view)).not.toContain("segredo");
    expect(await readCanvasForAgent(db, "nope")).toBeNull();
  });
});
