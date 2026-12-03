import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { AuditEntry, EntityType } from "@/domain/model";
import { commit, insertStmt, newId, PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity, listEntities } from "./entities";
import {
  addToInvestigation,
  createInvestigation,
  deleteInvestigation,
  getInvestigationSummary,
  investigationCanvases,
  investigationPending,
  memberRoles,
  membersByRole,
  removeFromInvestigation,
  restoreInvestigation,
  setMemberRole,
} from "./investigations";
import { createNote } from "./notes";
import { pendingCounts } from "./review";
import { addAttribute, addRelation, listAttributes } from "./statements";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
});

const entity = async (label: string, type: EntityType = "person", ctx: Ctx = user) =>
  (await createEntity(ctx, { type, label })).entity;
const investigation = (title: string) => createInvestigation(user, { title });
const membershipAudit = (action: string) =>
  db.select<AuditEntry>("SELECT * FROM audit_log WHERE tbl = 'investigation_entity' AND action = ? ORDER BY id", [action]);

describe("the same person in two investigations", () => {
  it("keeps one record, one role per investigation and the origin of each statement", async () => {
    const ana = await entity("Ana");
    const a = await investigation("Caso A");
    const b = await investigation("Caso B");
    await addToInvestigation(user, a.id, [ana.id], "subject");
    await addToInvestigation(user, b.id, [ana.id], "reference");

    expect((await memberRoles(db, a.id)).get(ana.id)).toBe("subject");
    expect((await memberRoles(db, b.id)).get(ana.id)).toBe("reference");
    expect(await listEntities(db)).toHaveLength(1);

    await addAttribute(user, { entityId: ana.id, prop: "alias", value: "Aninha", investigationId: a.id });
    const [alias] = await listAttributes(db, ana.id);
    expect(alias.investigation_id).toBe(a.id);
  });

  it("leaves the role of an existing member alone when adding again", async () => {
    const ana = await entity("Ana");
    const a = await investigation("Caso A");
    await addToInvestigation(user, a.id, [ana.id], "subject");
    await addToInvestigation(user, a.id, [ana.id], "reference");
    expect((await memberRoles(db, a.id)).get(ana.id)).toBe("subject");
  });
});

describe("batch membership", () => {
  it("changes the role of several members and audits only the ones that moved", async () => {
    const [ana, bia] = [await entity("Ana"), await entity("Bia")];
    const a = await investigation("Caso A");
    await addToInvestigation(user, a.id, [ana.id], "subject");
    await addToInvestigation(user, a.id, [bia.id]);

    await setMemberRole(user, a.id, [ana.id, bia.id], "subject");

    expect([...(await memberRoles(db, a.id)).values()]).toEqual(["subject", "subject"]);
    expect((await membershipAudit("update")).map((e) => e.row_id)).toEqual([`${a.id}:${bia.id}`]);
  });

  it("changes nothing when one of the entities is not a member", async () => {
    const [ana, bia] = [await entity("Ana"), await entity("Bia")];
    const a = await investigation("Caso A");
    await addToInvestigation(user, a.id, [ana.id]);
    await expect(setMemberRole(user, a.id, [ana.id, bia.id], "subject")).rejects.toThrow("não faz parte");
    expect((await memberRoles(db, a.id)).get(ana.id)).toBe("related");
  });

  it("removes members without deleting the entities", async () => {
    const [ana, bia] = [await entity("Ana"), await entity("Bia")];
    const a = await investigation("Caso A");
    await addToInvestigation(user, a.id, [ana.id, bia.id], "subject");

    await removeFromInvestigation(user, a.id, [ana.id, bia.id]);

    expect((await memberRoles(db, a.id)).size).toBe(0);
    expect(await listEntities(db)).toHaveLength(2);
    expect(await membershipAudit("unlink")).toHaveLength(2);
  });

  it("is closed to machines", async () => {
    const ana = await entity("Ana");
    const a = await investigation("Caso A");
    await addToInvestigation(user, a.id, [ana.id]);
    await expect(setMemberRole(agent, a.id, [ana.id], "subject")).rejects.toBeInstanceOf(PermissionError);
    await expect(removeFromInvestigation(agent, a.id, [ana.id])).rejects.toBeInstanceOf(PermissionError);
  });
});

describe("membersByRole", () => {
  it("counts every live member of a role beyond the ones it lists", async () => {
    const a = await investigation("Caso A");
    const related = [await entity("Ana"), await entity("Bia"), await entity("Caio"), await entity("Davi")];
    const site = await entity("exemplo.com", "domain");
    await addToInvestigation(user, a.id, related.map((e) => e.id));
    await addToInvestigation(user, a.id, [site.id], "subject");
    const other = await investigation("Caso B");
    await addToInvestigation(user, other.id, [site.id], "reference");
    await deleteEntity(user, related[0].id);

    const groups = await membersByRole(db, a.id, 2);

    expect(groups.map((g) => [g.role, g.total, g.members.length])).toEqual([
      ["subject", 1, 1],
      ["related", 3, 2],
    ]);
    expect(groups[0].members[0]).toMatchObject({ id: site.id, type: "domain", label: "exemplo.com" });
    expect(groups[1].members.map((m) => m.id)).not.toContain(related[0].id);
  });

  it("is empty without members", async () => {
    expect(await membersByRole(db, (await investigation("Caso A")).id, 8)).toEqual([]);
  });

  it("gives an account the platform its name needs", async () => {
    const a = await investigation("Caso A");
    const gh = (await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo" } })).entity;
    const ana = await entity("Ana");
    await addToInvestigation(user, a.id, [gh.id, ana.id]);
    const [related] = await membersByRole(db, a.id, 8);
    expect(related.members.map((m) => [m.label, m.data]).sort()).toEqual([
      ["@ana_exemplo", { platform: "github" }],
      ["Ana", {}],
    ]);
  });
});

describe("getInvestigationSummary", () => {
  it("counts what the investigation shows and still finds it after deletion", async () => {
    const [ana, site] = [await entity("Ana"), await entity("exemplo.com", "domain")];
    const a = await investigation("Caso A");
    await addToInvestigation(user, a.id, [ana.id, site.id]);
    await createNote(user, { investigationId: a.id, body: "Primeira nota" });
    expect(await getInvestigationSummary(db, a.id)).toMatchObject({
      title: "Caso A",
      entity_count: 2,
      person_count: 1,
      evidence_count: 0,
      note_count: 1,
    });

    await deleteEntity(user, site.id);
    expect((await getInvestigationSummary(db, a.id))?.entity_count).toBe(1);

    await deleteInvestigation(user, a.id);
    expect((await getInvestigationSummary(db, a.id))?.deleted_at).not.toBeNull();
    await restoreInvestigation(user, a.id);
    expect((await getInvestigationSummary(db, a.id))?.deleted_at).toBeNull();
  });

  it("returns null for an unknown id", async () => {
    expect(await getInvestigationSummary(db, "nope")).toBeNull();
  });
});

describe("investigationPending", () => {
  it("counts proposals of this investigation and the global ones about its members", async () => {
    const [ana, bia] = [await entity("Ana"), await entity("Bia")];
    const [a, b] = [await investigation("Caso A"), await investigation("Caso B")];
    const email = await entity("ana@exemplo.com", "email", agent);
    await addToInvestigation(user, a.id, [ana.id, email.id]);

    await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "global" });
    await addAttribute(agent, { entityId: bia.id, prop: "alias", value: "deste caso", investigationId: a.id });
    await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "outro caso", investigationId: b.id });
    await addAttribute(agent, { entityId: bia.id, prop: "alias", value: "fora do caso" });
    await addAttribute(user, { entityId: ana.id, prop: "alias", value: "já aceito" });
    await addRelation(agent, { sourceId: bia.id, targetId: ana.id, type: "knows" });
    await createNote(agent, { investigationId: a.id, body: "Rascunho" });
    await createNote(agent, { investigationId: b.id, body: "De outro caso" });

    expect(await investigationPending(db, a.id)).toEqual({
      entities: 1,
      attributes: 2,
      relations: 1,
      notes: 1,
      total: 5,
    });
  });
});

describe("investigationPending of deleted records", () => {
  it("matches the review queue, which does not list them", async () => {
    const [ana, bia] = [await entity("Ana"), await entity("Bia")];
    const inv = await investigation("Caso");
    await addToInvestigation(user, inv.id, [ana.id]);
    await addAttribute(agent, { entityId: bia.id, prop: "alias", value: "x", investigationId: inv.id });
    await addRelation(agent, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    expect((await investigationPending(db, inv.id)).total).toBe(2);
    await deleteEntity(user, bia.id);
    expect((await investigationPending(db, inv.id)).total).toBe(0);
    expect((await pendingCounts(db)).total).toBe(0);
  });
});

describe("investigationCanvases", () => {
  it("lists the canvases of one investigation, without the deleted ones", async () => {
    const [a, b] = [await investigation("Caso A"), await investigation("Caso B")];
    const now = "2026-12-02T00:00:00.000Z";
    const row = { investigation_id: a.id, created_at: now, updated_at: now };
    await commit(
      user,
      [
        insertStmt("canvas", { ...row, id: newId(), name: "Excluído", deleted_at: now }),
        insertStmt("canvas", { ...row, id: newId(), name: "Antigo", updated_at: "2020-01-01T00:00:00.000Z" }),
      ],
      ["canvas"],
    );
    expect((await investigationCanvases(db, a.id)).map((c) => c.name)).toEqual(["Canvas principal", "Antigo"]);
    expect(await investigationCanvases(db, b.id)).toMatchObject([{ name: "Canvas principal", node_count: 0 }]);
  });
});
