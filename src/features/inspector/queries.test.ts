import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createEntity, deleteEntity } from "@/repo/entities";
import { cite, createEvidence } from "@/repo/evidence";
import { createInvestigation } from "@/repo/investigations";
import { createNote } from "@/repo/notes";
import { addAttribute, addRelation, deleteAttribute, retractAttribute } from "@/repo/statements";
import { citationCounts, evidenceUses, getAttribute, getRelation } from "./queries";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
const evidence = (title: string) => createEvidence(user, { kind: "text", title });

describe("single statements", () => {
  it("reads an attribute with its owner and scope, also after retraction", async () => {
    const ana = await person("Ana");
    const inv = await createInvestigation(user, { title: "Caso" });
    const attr = await addAttribute(user, {
      entityId: ana.id,
      prop: "alias",
      value: "aninha",
      investigationId: inv.id,
      qualifiers: { idioma: "pt" },
    });
    expect(await getAttribute(db, attr.id)).toMatchObject({
      value: "aninha",
      qualifiers: { idioma: "pt" },
      investigation_title: "Caso",
      owner: { id: ana.id, label: "Ana", type: "person", deleted_at: null },
    });
    await retractAttribute(user, attr.id, "Outra pessoa");
    expect(await getAttribute(db, attr.id)).toMatchObject({ retraction_reason: "Outra pessoa" });
    expect(await getAttribute(db, "x")).toBeNull();
  });

  it("reads a relation with both ends, even when one was deleted", async () => {
    const ana = await person("Ana");
    const bia = await person("Bia");
    const rel = await addRelation(user, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    await deleteEntity(user, bia.id);
    const found = await getRelation(db, rel.id);
    expect(found).toMatchObject({ investigation_title: null, source: { label: "Ana", deleted_at: null } });
    expect(found?.target.deleted_at).not.toBeNull();
    expect(await getRelation(db, "x")).toBeNull();
  });
});

describe("account names", () => {
  it("gives each end what its on-screen name needs", async () => {
    const ana = await person("Ana");
    const gh = (await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo" } })).entity;
    const rel = await addRelation(user, { sourceId: ana.id, targetId: gh.id, type: "owns_account" });
    const attr = await addAttribute(user, { entityId: gh.id, prop: "display_name", value: "Ana" });
    const found = await getRelation(db, rel.id);
    expect(found?.source.data).toEqual({});
    expect(found?.target).toMatchObject({ label: "@ana_exemplo", data: { platform: "github" } });
    expect((await getAttribute(db, attr.id))?.owner.data).toEqual({ platform: "github" });

    const ev = await evidence("Perfil");
    await cite(user, { evidenceId: ev.id, targetType: "relation", targetId: rel.id });
    await cite(user, { evidenceId: ev.id, targetType: "entity", targetId: gh.id });
    expect((await evidenceUses(db, ev.id)).map((u) => u.label)).toEqual([
      "Ana possui a conta @ana_exemplo (GitHub)",
      "@ana_exemplo (GitHub)",
    ]);
  });
});

describe("citations", () => {
  it("counts citations per statement", async () => {
    const ana = await person("Ana");
    const ev = await evidence("Página");
    const cited = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "a", evidenceIds: [ev.id] });
    const bare = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "b" });
    await cite(user, { evidenceId: ev.id, targetType: "attribute", targetId: cited.id, stance: "contradicts" });
    const counts = await citationCounts(db, "attribute", [cited.id, bare.id]);
    expect(counts.get(cited.id)).toBe(2);
    expect(counts.has(bare.id)).toBe(false);
  });

  it("says in words where an evidence is used", async () => {
    const ana = await person("Ana");
    const bia = await person("Bia");
    const ev = await evidence("Página");
    const attr = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "aninha", status: "fact" });
    const rel = await addRelation(user, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    const note = await createNote(user, { body: "Talvez parentes" });
    const gone = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "x" });
    for (const [targetType, targetId] of [
      ["attribute", attr.id],
      ["relation", rel.id],
      ["note", note.id],
      ["entity", ana.id],
    ] as const) {
      await cite(user, { evidenceId: ev.id, targetType, targetId, quote: "trecho" });
    }
    await retractAttribute(user, attr.id, "Erro");
    await cite(user, { evidenceId: ev.id, targetType: "attribute", targetId: gone.id });
    await deleteAttribute(user, gone.id);

    const uses = await evidenceUses(db, ev.id);
    expect(uses.map((u) => u.label)).toEqual([
      "Ana · Apelido / alias: aninha",
      "Ana conhece Bia",
      "Talvez parentes",
      "Ana",
    ]);
    expect(uses[0]).toMatchObject({
      selection: { kind: "attribute", id: attr.id },
      status: "fact",
      retracted: true,
      quote: "trecho",
    });
    expect(uses[2]).toMatchObject({ selection: { kind: "note", id: note.id }, status: null, retracted: false });
  });
});
