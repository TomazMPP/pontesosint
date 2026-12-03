import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { rowHistory } from "./audit";
import { PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity } from "./entities";
import { cite, createEvidence } from "./evidence";
import { createInvestigation } from "./investigations";
import { createNote } from "./notes";
import { groupPending, listPending, pendingCounts, reviewMany, type PendingItem } from "./review";
import { addAttribute, addRelation, listAttributes, retractAttribute } from "./statements";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;
let tool: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
  tool = { db, actor: "tool:run2" };
});

const person = async (ctx: Ctx, label: string) => (await createEntity(ctx, { type: "person", label })).entity;
const items = async () => (await listPending(db)).flatMap((g) => g.items);
const state = async (table: string, id: string) =>
  (await db.select<{ review_state: string }>(`SELECT review_state FROM ${table} WHERE id = ?`, [id]))[0].review_state;

describe("listPending", () => {
  it("groups what waits by the run that proposed it", async () => {
    const ana = await person(user, "Ana");
    await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "Aninha" });
    await addAttribute(agent, { entityId: ana.id, prop: "location", value: "Recife" });
    await createEntity(tool, { type: "account", data: { platform: "github", handle: "anadev" } });
    const groups = await listPending(db);
    expect(groups.map((g) => [g.key, g.items.length]).sort()).toEqual([
      ["agent:run1", 2],
      ["tool:run2", 1],
    ]);
    expect(groups.find((g) => g.origin === "agent")?.items.map((i) => i.value)).toEqual(["Aninha", "Recife"]);
  });

  it("names the run when it is known", async () => {
    const now = "2026-11-01T00:00:00.000Z";
    await db.execute("INSERT INTO tool_run (id, tool, input, started_at, created_at) VALUES (?, ?, ?, ?, ?)", [
      "run2",
      "username",
      "{}",
      now,
      now,
    ]);
    await person(tool, "Ana");
    expect(await listPending(db)).toMatchObject([{ title: "username", date: now }]);
    await db.execute("UPDATE tool_run SET tool = 'wmn', input = ?", [JSON.stringify({ username: "anadev" })]);
    expect(await listPending(db)).toMatchObject([{ title: "Busca de nome de usuário: anadev" }]);
  });

  it("describes each kind of item, its reasoning and its citations", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const ana = await person(user, "Ana");
    const conta = await createEntity(agent, { type: "account", data: { platform: "x", handle: "ana" } });
    const evidence = await createEvidence(user, { kind: "text", title: "Perfil", contentText: "x" });
    const rel = await addRelation(agent, {
      sourceId: ana.id,
      targetId: conta.entity.id,
      type: "owns_account",
      confidence: 60,
      qualifiers: { rationale: " Mesmo avatar " },
      evidenceIds: [evidence.id],
    });
    await cite(agent, { evidenceId: evidence.id, targetType: "relation", targetId: rel.id, stance: "contradicts" });
    const note = await createNote(agent, { investigationId: inv.id, kind: "hypothesis", title: "Uma só", body: "Texto" });

    const found = new Map((await items()).map((i) => [i.kind, i]));
    expect(found.get("relation")).toMatchObject({
      status: "claim",
      confidence: 60,
      prop: "owns_account",
      rationale: "Mesmo avatar",
      citations: 2,
      contradictions: 1,
      subject: { label: "Ana", reviewState: "accepted" },
      object: { id: conta.entity.id, reviewState: "pending" },
    });
    expect(found.get("note")).toMatchObject({
      id: note.id,
      noteKind: "hypothesis",
      value: "Uma só",
      rationale: "Texto",
      investigationId: inv.id,
    });
    expect(found.get("entity")?.subject?.id).toBe(conta.entity.id);
  });

  it("gives each end what its on-screen name needs", async () => {
    const ana = await person(user, "Ana");
    const github = await createEntity(user, { type: "account", data: { platform: "github", handle: "ana" } });
    const reddit = await createEntity(agent, { type: "account", data: { platform: "reddit", handle: "ana" } });
    await addAttribute(agent, { entityId: github.entity.id, prop: "display_name", value: "Ana" });
    await addRelation(agent, { sourceId: ana.id, targetId: reddit.entity.id, type: "owns_account" });

    const found = new Map((await items()).map((i) => [i.kind, i]));
    expect(found.get("entity")?.subject).toMatchObject({ label: "@ana", type: "account", data: { platform: "reddit" } });
    expect(found.get("attribute")?.subject).toMatchObject({ label: "@ana", data: { platform: "github" } });
    expect(found.get("relation")?.subject).toMatchObject({ label: "Ana", data: {} });
    expect(found.get("relation")?.object).toMatchObject({ label: "@ana", data: { platform: "reddit" } });
  });

  it("leaves out retracted statements and deleted entities, and agrees with the counts", async () => {
    const [ana, bia] = [await person(user, "Ana"), await person(user, "Bia")];
    const gone = await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "Aninha" });
    await retractAttribute(user, gone.id, "Engano");
    await addAttribute(agent, { entityId: bia.id, prop: "alias", value: "B" });
    await addRelation(agent, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    await addAttribute(agent, { entityId: ana.id, prop: "location", value: "Recife" });
    await deleteEntity(user, bia.id);
    expect((await items()).map((i) => i.value)).toEqual(["Recife"]);
    expect(await pendingCounts(db)).toMatchObject({ attributes: 1, relations: 0, total: 1 });
  });
});

describe("groupPending", () => {
  const item = (id: string, originRef: string | null, createdAt: string): PendingItem => ({
    kind: "entity",
    id,
    origin: "agent",
    originRef,
    createdAt,
    status: null,
    confidence: null,
    subject: null,
    object: null,
    prop: null,
    value: null,
    noteKind: null,
    investigationId: null,
    rationale: null,
    citations: 0,
    contradictions: 0,
  });

  it("puts the newest run first and its items in order", () => {
    const groups = groupPending([
      item("b", "r1", "2026-01-02"),
      item("a", "r1", "2026-01-01"),
      item("c", "r2", "2026-01-03"),
      item("d", null, "2025-12-01"),
    ]);
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([["c"], ["a", "b"], ["d"]]);
    expect(groups[1].date).toBe("2026-01-01");
  });
});

describe("reviewMany", () => {
  it("decides several kinds at once and keeps the status of statements", async () => {
    const ana = await person(agent, "Ana");
    const alias = await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "A", status: "hypothesis" });
    const targets = [
      { kind: "entity" as const, id: ana.id },
      { kind: "attribute" as const, id: alias.id },
    ];
    expect(await reviewMany(user, targets, "accepted")).toHaveLength(2);
    expect((await listAttributes(db, ana.id))[0]).toMatchObject({ status: "hypothesis", review_state: "accepted" });
    for (const [table, id] of [["entity", ana.id], ["attribute", alias.id]]) {
      const reviews = (await rowHistory(db, table, id)).filter((h) => h.action === "review");
      expect(reviews).toHaveLength(1);
      expect(reviews[0].actor).toBe("user");
    }
    expect((await pendingCounts(db)).total).toBe(0);
  });

  it("keeps the reason of a rejection in the history", async () => {
    const ana = await person(agent, "Ana");
    await reviewMany({ ...user, reason: "Homônima" }, [{ kind: "entity", id: ana.id }], "rejected");
    expect(await state("entity", ana.id)).toBe("rejected");
    expect((await rowHistory(db, "entity", ana.id)).find((h) => h.action === "review")?.reason).toBe("Homônima");
  });

  it("leaves alone what was already decided or retracted", async () => {
    const ana = await person(agent, "Ana");
    const alias = await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "A" });
    await retractAttribute(user, alias.id, "Engano");
    await reviewMany(user, [{ kind: "entity", id: ana.id }], "accepted");
    const done = await reviewMany(
      user,
      [
        { kind: "entity", id: ana.id },
        { kind: "attribute", id: alias.id },
      ],
      "rejected",
    );
    expect(done).toEqual([]);
    expect(await state("entity", ana.id)).toBe("accepted");
    expect(await state("attribute", alias.id)).toBe("pending");
  });

  it("is a human decision", async () => {
    const ana = await person(agent, "Ana");
    for (const ctx of [agent, tool]) {
      await expect(reviewMany(ctx, [{ kind: "entity", id: ana.id }], "accepted")).rejects.toBeInstanceOf(PermissionError);
    }
  });
});
