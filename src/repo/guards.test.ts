import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity, restoreEntity, updateEntity } from "./entities";
import {
  addAttribute,
  addRelation,
  restoreAttribute,
  restoreRelation,
  retractAttribute,
  retractRelation,
  reviewAttribute,
  updateAttribute,
  updateRelation,
} from "./statements";
import {
  addEvidenceToInvestigation,
  addToInvestigation,
  createInvestigation,
  deleteInvestigation,
  memberRoles,
  removeEvidenceFromInvestigation,
  removeFromInvestigation,
  restoreInvestigation,
  setMemberRole,
  updateInvestigation,
} from "./investigations";
import {
  cite,
  citationsFor,
  createEvidence,
  deleteEvidence,
  evidenceEntities,
  linkEvidenceEntity,
  listSources,
  restoreEvidence,
  setSourceReliability,
  uncite,
  unlinkEvidenceEntity,
  updateEvidence,
} from "./evidence";
import { createNote, deleteNote, listNotes, restoreNote, reviewNote, setNoteEntities, updateNote } from "./notes";
import { auditPayload, entityHistory, getSetting, recentAudit, rowHistory, setSetting } from "./audit";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;
let otherRun: Ctx;
let tool: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
  otherRun = { db, actor: "agent:run2" };
  tool = { db, actor: "tool:run1" };
});

const denied = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(PermissionError);

/** The (action, table) pairs written after `since`, oldest first. */
async function auditSince(since: number): Promise<string[]> {
  const rows = await recentAudit(db, { limit: 1000 });
  return rows
    .filter((r) => r.id > since)
    .reverse()
    .map((r) => `${r.action} ${r.tbl}`);
}

async function lastAudit(): Promise<number> {
  return (await recentAudit(db, { limit: 1 }))[0]?.id ?? 0;
}

async function scenario() {
  const inv = await createInvestigation(user, { title: "Caso" });
  const ana = (await createEntity(user, { type: "person", label: "Ana", investigationId: inv.id })).entity;
  const bia = (await createEntity(user, { type: "person", label: "Bia" })).entity;
  const ev = await createEvidence(user, {
    kind: "webpage",
    title: "Perfil",
    url: "https://example.com/ana",
    entityIds: [ana.id],
    investigationId: inv.id,
  });
  return { inv, ana, bia, ev };
}

describe("what machines may not do", () => {
  it("retract, restore, unlink or remove", async () => {
    const { inv, ana, bia, ev } = await scenario();
    const attr = await addAttribute(user, { entityId: ana.id, prop: "location", value: "Curitiba" });
    const rel = await addRelation(user, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    const citation = await cite(user, { evidenceId: ev.id, targetType: "attribute", targetId: attr.id });
    for (const machine of [agent, tool]) {
      await denied(retractAttribute(machine, attr.id, "motivo"));
      await denied(retractRelation(machine, rel.id, "motivo"));
      await denied(restoreAttribute(machine, attr.id));
      await denied(restoreRelation(machine, rel.id));
      await denied(uncite(machine, citation.id));
      await denied(unlinkEvidenceEntity(machine, ev.id, ana.id));
      await denied(removeFromInvestigation(machine, inv.id, ana.id));
      await denied(removeEvidenceFromInvestigation(machine, inv.id, ev.id));
      await denied(setMemberRole(machine, inv.id, ana.id, "subject"));
      await denied(setSourceReliability(machine, ev.source_id!, "A"));
      await denied(updateInvestigation(machine, inv.id, { status: "closed" }));
      await denied(setSetting(machine, "theme", "dark"));
    }
    expect(await citationsFor(db, "attribute", [attr.id])).toHaveLength(1);
    expect(await evidenceEntities(db, ev.id)).toHaveLength(1);
    expect((await memberRoles(db, inv.id)).get(ana.id)).toBe("related");
  });

  it("retract its own pending proposal", async () => {
    const { ana } = await scenario();
    const attr = await addAttribute(agent, { entityId: ana.id, prop: "location", value: "Curitiba" });
    await denied(retractAttribute(agent, attr.id, "motivo"));
  });

  it("restore what a person deleted", async () => {
    const { inv, ana, ev } = await scenario();
    const note = await createNote(user, { body: "texto" });
    await deleteEntity(user, ana.id);
    await deleteEvidence(user, ev.id);
    await deleteNote(user, note.id);
    await deleteInvestigation(user, inv.id);
    await denied(restoreEntity(agent, ana.id));
    await denied(restoreEvidence(agent, ev.id));
    await denied(restoreNote(agent, note.id));
    await denied(restoreInvestigation(agent, inv.id));
  });

  it("edit rows a person created", async () => {
    const { ana, bia, ev } = await scenario();
    const attr = await addAttribute(user, { entityId: ana.id, prop: "location", value: "Curitiba", status: "fact" });
    const rel = await addRelation(user, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    const note = await createNote(user, { kind: "hypothesis", body: "Mesma pessoa?" });
    for (const machine of [agent, tool]) {
      await denied(updateEntity(machine, ana.id, { label: "Outra" }));
      await denied(updateAttribute(machine, attr.id, { value: "Recife" }));
      await denied(updateRelation(machine, rel.id, { type: "family_of" }));
      await denied(updateNote(machine, note.id, { hypothesisState: "supported" }));
      await denied(setNoteEntities(machine, note.id, [ana.id]));
      await denied(updateEvidence(machine, ev.id, { title: "Outro" }));
    }
  });

  it("edit a proposal after review, or another run's proposal", async () => {
    const { ana } = await scenario();
    const attr = await addAttribute(agent, { entityId: ana.id, prop: "location", value: "Curitiba" });
    await updateAttribute(agent, attr.id, { value: "Curitiba, PR" });
    await denied(updateAttribute(otherRun, attr.id, { value: "Recife" }));
    // Same run id, different kind of actor.
    await denied(updateAttribute(tool, attr.id, { value: "Recife" }));
    await reviewAttribute(user, attr.id, "accepted");
    await denied(updateAttribute(agent, attr.id, { value: "Recife" }));

    const note = await createNote(agent, { kind: "hypothesis", body: "Mesma pessoa?" });
    await updateNote(agent, note.id, { body: "Talvez a mesma pessoa" });
    await setNoteEntities(agent, note.id, [ana.id]);
    await reviewNote(user, note.id, "accepted");
    await denied(updateNote(agent, note.id, { hypothesisState: "supported" }));
  });

  it("assert facts as a tool, below the app layer too", async () => {
    const { ana, bia } = await scenario();
    await denied(addAttribute(tool, { entityId: ana.id, prop: "full_name", value: "Ana", status: "fact" }));
    await expect(
      db.execute(
        `INSERT INTO attribute (id, entity_id, prop, value, status, origin, updated_by, created_at, updated_at)
         VALUES ('a', ?, 'full_name', 'Ana', 'fact', 'tool', 'tool:run1', '', '')`,
        [ana.id],
      ),
    ).rejects.toThrow(/machine cannot assert/);
    await expect(
      db.execute(
        `INSERT INTO relation (id, source_id, target_id, type, status, origin, updated_by, created_at, updated_at)
         VALUES ('r', ?, ?, 'knows', 'fact', 'tool', 'tool:run1', '', '')`,
        [ana.id, bia.id],
      ),
    ).rejects.toThrow(/machine cannot assert/);
    const rel = await addRelation(tool, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    await expect(
      db.execute("UPDATE relation SET status = 'fact', updated_by = 'tool:run1' WHERE id = ?", [rel.id]),
    ).rejects.toThrow(/machine cannot promote/);
  });
});

describe("audit coverage", () => {
  it("audits every row an investigation and its members create", async () => {
    await scenario();
    expect(await auditSince(0)).toEqual([
      "create investigation",
      "create canvas",
      "create entity",
      "link investigation_entity",
      "create entity",
      "create source",
      "create evidence",
      "link evidence_entity",
      "link investigation_evidence",
    ]);
  });

  it("audits citations created with a statement and links created with a note", async () => {
    const { ana, ev } = await scenario();
    const since = await lastAudit();
    await addAttribute(user, { entityId: ana.id, prop: "location", value: "Curitiba", evidenceIds: [ev.id, ev.id] });
    await createNote(user, { body: "texto", entityIds: [ana.id] });
    expect(await auditSince(since)).toEqual([
      "create attribute",
      "create citation",
      "create note",
      "link note_entity",
    ]);
    expect((await entityHistory(db, ana.id)).some((h) => h.tbl === "note_entity")).toBe(true);
  });

  it("audits links only when something changes", async () => {
    const { inv, ana, bia, ev } = await scenario();
    const since = await lastAudit();
    await addToInvestigation(user, inv.id, [ana.id, bia.id, bia.id]);
    await addEvidenceToInvestigation(user, inv.id, [ev.id]);
    await linkEvidenceEntity(user, ev.id, ana.id);
    await setMemberRole(user, inv.id, bia.id, "subject");
    await setMemberRole(user, inv.id, bia.id, "subject");
    await removeFromInvestigation(user, inv.id, bia.id);
    await removeFromInvestigation(user, inv.id, bia.id);
    await removeEvidenceFromInvestigation(user, inv.id, ev.id);
    await addEvidenceToInvestigation(user, inv.id, [ev.id]);
    await unlinkEvidenceEntity(user, ev.id, ana.id);
    await unlinkEvidenceEntity(user, ev.id, ana.id);
    expect(await auditSince(since)).toEqual([
      "link investigation_entity",
      "update investigation_entity",
      "unlink investigation_entity",
      "unlink investigation_evidence",
      "link investigation_evidence",
      "unlink evidence_entity",
    ]);
    const [, roleChange] = await rowHistory(db, "investigation_entity", `${inv.id}:${bia.id}`);
    expect(auditPayload(roleChange!)).toEqual({ before: { role: "related" }, after: { role: "subject" } });
  });

  it("does not link an existing selector twice", async () => {
    const { inv } = await scenario();
    await createEntity(user, { type: "email", label: "ana@example.com", investigationId: inv.id });
    const since = await lastAudit();
    const again = await createEntity(user, { type: "email", label: "ana@example.com", investigationId: inv.id });
    expect(again.created).toBe(false);
    expect(await auditSince(since)).toEqual([]);
  });

  it("records what a review, a restore and a note link changed", async () => {
    const { ana, bia } = await scenario();
    const note = await createNote(agent, { body: "texto", entityIds: [ana.id] });
    await reviewNote(user, note.id, "accepted");
    await setNoteEntities(user, note.id, [bia.id]);
    await deleteNote(user, note.id);
    expect(await listNotes(db)).toHaveLength(0);
    await restoreNote(user, note.id);
    expect((await listNotes(db))[0]?.entityIds).toEqual([bia.id]);
    const [restored, deleted, reviewed] = await rowHistory(db, "note", note.id);
    expect(auditPayload(reviewed!).before).toEqual({ review_state: "pending" });
    expect(auditPayload(restored!).before).toEqual({ deleted_at: auditPayload(deleted!).after?.deleted_at });
    expect((await rowHistory(db, "note_entity", `${note.id}:${ana.id}`)).map((h) => h.action)).toEqual([
      "unlink",
      "link",
    ]);
  });

  it("audits settings and source reliability", async () => {
    const { ev } = await scenario();
    const since = await lastAudit();
    await setSetting(user, "theme", "dark");
    await setSetting(user, "theme", "dark");
    await setSetting(user, "theme", "light");
    await setSourceReliability(user, ev.source_id!, "B");
    await setSourceReliability(user, ev.source_id!, "B");
    expect(await getSetting(db, "theme", "dark")).toBe("light");
    expect((await listSources(db))[0]?.reliability).toBe("B");
    expect(await auditSince(since)).toEqual(["create setting", "update setting", "update source"]);
  });

  it("refuses to act on rows that do not exist", async () => {
    for (const p of [
      deleteEvidence(user, "x"),
      deleteNote(user, "x"),
      deleteInvestigation(user, "x"),
      restoreNote(user, "x"),
      reviewNote(user, "x", "accepted"),
      setNoteEntities(user, "x", []),
    ]) {
      await expect(p).rejects.toThrow(/não encontrado/);
    }
    expect(await recentAudit(db)).toHaveLength(0);
  });

  it("keeps the log and the collection time immutable", async () => {
    const { ev } = await scenario();
    await expect(db.execute("UPDATE audit_log SET actor = 'x'")).rejects.toThrow();
    await expect(db.execute("UPDATE evidence SET collected_at = 'x' WHERE id = ?", [ev.id])).rejects.toThrow();
  });
});
