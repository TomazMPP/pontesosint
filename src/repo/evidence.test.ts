import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "./core";
import { createEntity } from "./entities";
import {
  citationsFor,
  citationsOfEvidence,
  cite,
  createEvidence,
  deleteEvidence,
  evidenceByHash,
  evidenceEntities,
  evidenceHistory,
  getEvidence,
  linkEvidenceEntity,
  listEvidence,
  uncite,
  unlinkEvidenceEntity,
  updateEvidence,
} from "./evidence";
import { addEvidenceToInvestigation, createInvestigation } from "./investigations";
import { createNote } from "./notes";
import { addAttribute, addRelation, retractAttribute } from "./statements";
import { addTag } from "./tags";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
const evidence = (title: string, sha256?: string) => createEvidence(user, { kind: "document", title, sha256 });

describe("listEvidence", () => {
  it("lists either the live rows or the deleted ones", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const gone = await evidence("Excluída");
    await deleteEvidence(user, gone.id);
    const live = await evidence("Ativa");
    await addEvidenceToInvestigation(user, inv.id, [gone.id, live.id]);

    const ids = async (f: Parameters<typeof listEvidence>[1]) => (await listEvidence(db, f)).map((e) => e.id);
    expect(await ids({})).toEqual([live.id]);
    expect(await ids({ onlyDeleted: true })).toEqual([gone.id]);
    expect(await ids({ investigationId: inv.id, onlyDeleted: true })).toEqual([gone.id]);
    expect(await ids({ kind: "image", onlyDeleted: true })).toEqual([]);
  });

  it("finds a deleted row older than as many live ones as the limit", async () => {
    const gone = await evidence("Excluída");
    await deleteEvidence(user, gone.id);
    await evidence("Ativa 1");
    await evidence("Ativa 2");
    expect((await listEvidence(db, { onlyDeleted: true, limit: 1 })).map((e) => e.id)).toEqual([gone.id]);
  });
});

describe("evidenceByHash", () => {
  it("finds every row that holds the blob, live ones first", async () => {
    const gone = await evidence("Excluída", HASH_A);
    await deleteEvidence(user, gone.id);
    const live = await evidence("Ativa", HASH_A);
    await evidence("Outra", HASH_B);
    await evidence("Sem arquivo");

    const rows = await evidenceByHash(db, [HASH_A]);
    expect(rows.map((r) => r.id)).toEqual([live.id, gone.id]);
    expect(rows[0].deleted_at).toBeNull();
    expect(rows[1].deleted_at).not.toBeNull();
    expect(await evidenceByHash(db, [])).toEqual([]);
  });
});

describe("citationsOfEvidence", () => {
  it("names the target and its owner for each kind of target", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const ana = await person("Ana");
    const bia = await person("Bia");
    const ev = await evidence("Página");
    const attr = await addAttribute(user, { entityId: ana.id, prop: "location", value: "Curitiba" });
    const rel = await addRelation(user, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    const note = await createNote(user, { body: "Corpo da nota", investigationId: inv.id });
    const [a, b] = [ana, bia].sort((x, y) => (x.id < y.id ? -1 : 1));
    await db.execute(
      `INSERT INTO match_judgement (id, a_id, b_id, judgement, proposed_by, created_at)
       VALUES ('m1', ?, ?, 'pending', 'user', '2026-12-02T00:00:00.000Z')`,
      [a.id, b.id],
    );
    await cite(user, { evidenceId: ev.id, targetType: "attribute", targetId: attr.id, stance: "contradicts" });
    await cite(user, { evidenceId: ev.id, targetType: "relation", targetId: rel.id });
    await cite(user, { evidenceId: ev.id, targetType: "note", targetId: note.id });
    await cite(user, { evidenceId: ev.id, targetType: "entity", targetId: bia.id });
    await cite(user, { evidenceId: ev.id, targetType: "match", targetId: "m1" });
    await cite(user, { evidenceId: ev.id, targetType: "note", targetId: "gone" });

    const uses = await citationsOfEvidence(db, ev.id);
    const of = (type: string) => uses.find((u) => u.target_type === type);
    expect(uses).toHaveLength(6);
    expect(of("attribute")).toMatchObject({
      target_label: "Curitiba",
      prop: "location",
      owner_id: ana.id,
      owner_label: "Ana",
      stance: "contradicts",
      retracted_at: null,
    });
    expect(of("relation")).toMatchObject({ prop: "knows", owner_id: ana.id, owner_label: "Ana", other_label: "Bia" });
    expect(of("note")).toMatchObject({ target_label: "Corpo da nota", owner_id: inv.id, owner_label: "Caso" });
    expect(of("entity")).toMatchObject({ target_label: "Bia", owner_id: bia.id });
    expect(of("match")).toMatchObject({ target_label: a.label, owner_id: a.id, other_label: b.label });
    expect(uses.find((u) => u.target_id === "gone")).toMatchObject({ target_label: null, owner_id: null });
  });

  it("gives what the names of accounts need: type and platform", async () => {
    const ana = await person("Ana");
    const gh = (await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo" } })).entity;
    const ev = await evidence("Página");
    const rel = await addRelation(user, { sourceId: ana.id, targetId: gh.id, type: "owns_account" });
    const attr = await addAttribute(user, { entityId: gh.id, prop: "display_name", value: "Ana" });
    await linkEvidenceEntity(user, ev.id, gh.id);
    await cite(user, { evidenceId: ev.id, targetType: "relation", targetId: rel.id });
    await cite(user, { evidenceId: ev.id, targetType: "attribute", targetId: attr.id });

    const uses = await citationsOfEvidence(db, ev.id);
    expect(uses.find((u) => u.target_type === "relation")).toMatchObject({
      owner_type: "person",
      owner_platform: null,
      other_type: "account",
      other_platform: "github",
    });
    expect(uses.find((u) => u.target_type === "attribute")).toMatchObject({
      owner_type: "account",
      owner_platform: "github",
    });
    expect(await evidenceEntities(db, ev.id)).toEqual([
      { id: gh.id, label: "@ana_exemplo", type: "account", data: { platform: "github" } },
    ]);
  });

  it("tells a retracted statement apart", async () => {
    const ana = await person("Ana");
    const ev = await evidence("Página");
    const attr = await addAttribute(user, { entityId: ana.id, prop: "location", value: "Curitiba", evidenceIds: [ev.id] });
    await retractAttribute(user, attr.id, "fonte errada");
    expect((await citationsOfEvidence(db, ev.id))[0].retracted_at).not.toBeNull();
  });
});

describe("citationsFor", () => {
  it("keeps citations of deleted evidence and says so", async () => {
    const ana = await person("Ana");
    const ev = await evidence("Página");
    await cite(user, { evidenceId: ev.id, targetType: "entity", targetId: ana.id });
    expect((await citationsFor(db, "entity", [ana.id]))[0].evidence_deleted_at).toBeNull();
    await deleteEvidence(user, ev.id);
    expect((await citationsFor(db, "entity", [ana.id]))[0].evidence_deleted_at).not.toBeNull();
  });
});

describe("evidenceHistory", () => {
  it("covers the row, its links, tags, memberships and removed citations", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const ana = await person("Ana");
    const ev = await evidence("Página", HASH_A);
    await evidence("Outra", HASH_B);
    await updateEvidence(user, ev.id, { title: "Página arquivada" });
    await linkEvidenceEntity(user, ev.id, ana.id);
    await unlinkEvidenceEntity(user, ev.id, ana.id);
    await addEvidenceToInvestigation(user, inv.id, [ev.id]);
    await addTag(user, "evidence", [ev.id], "importante");
    const citation = await cite(user, { evidenceId: ev.id, targetType: "entity", targetId: ana.id });
    await uncite(user, citation.id);

    const rows = (await evidenceHistory(db, ev.id)).reverse().map((r) => `${r.action} ${r.tbl}`);
    expect(rows).toEqual([
      "create evidence",
      "update evidence",
      "link evidence_entity",
      "unlink evidence_entity",
      "link investigation_evidence",
      "link tagging",
      "create citation",
      "delete citation",
    ]);
  });

  it("never records a change of hash or collection time", async () => {
    const ev = await evidence("Página", HASH_A);
    await updateEvidence(user, ev.id, { title: "Outro", kind: "text", description: "Notas", publishedAt: "2026-11-30" });
    const after = await getEvidence(db, ev.id);
    expect(after).toMatchObject({ sha256: HASH_A, collected_at: ev.collected_at, published_at: "2026-11-30" });
    await expect(db.execute("UPDATE evidence SET sha256 = ? WHERE id = ?", [HASH_B, ev.id])).rejects.toThrow();
  });
});
