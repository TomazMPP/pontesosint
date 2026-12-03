import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { onTablesChanged } from "@/lib/db/events";
import type { AuditEntry } from "@/domain/model";
import { auditSubjects, entityHistory, investigationHistory, recentAudit } from "./audit";
import { commit, humanizeDbError, insertStmt, newId, PermissionError, type Ctx } from "./core";
import { createEntity } from "./entities";
import { cite, createEvidence } from "./evidence";
import { addToInvestigation, createInvestigation } from "./investigations";
import { proposeMatch } from "./matches";
import { createNote } from "./notes";
import {
  addAttribute,
  addRelation,
  deleteAttribute,
  deleteRelation,
  reviewRelation,
  updateAttribute,
} from "./statements";
import { addTag, listTags, removeTag, tagsByItem, tagsOf } from "./tags";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;

describe("schema guards in Portuguese", () => {
  it("explains the refusal instead of showing the trigger text", async () => {
    const ana = await person("Ana");
    const now = "2026-12-02T00:00:00.000Z";
    const row = {
      id: newId(),
      entity_id: ana.id,
      prop: "alias",
      value: "x",
      status: "fact",
      origin: "agent",
      created_at: now,
      updated_at: now,
      updated_by: "agent:run1",
    };
    const write = commit(agent, [insertStmt("attribute", row)], ["attribute"]);
    await expect(write).rejects.toBeInstanceOf(PermissionError);
    await expect(write).rejects.toThrow("Só uma pessoa pode registrar um fato");
  });

  it("keeps other errors as they are", () => {
    const e = new Error("disk I/O error");
    expect(humanizeDbError(e)).toBe(e);
  });
});

describe("history", () => {
  it("announces the audit log with every write", async () => {
    const seen: string[] = [];
    const off = onTablesChanged((t) => seen.push(...t));
    await person("Ana");
    off();
    expect(seen).toContain("audit_log");
  });

  it("puts every kind of entry of an entity in words", async () => {
    const ana = await person("Ana");
    const { entity: account } = await createEntity(user, {
      type: "account",
      label: "anadev",
      data: { platform: "github", handle: "anadev" },
    });
    const ev = await createEvidence(user, { kind: "text", title: "Print do perfil" });
    const attr = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "Aninha" });
    const rel = await addRelation(user, { sourceId: ana.id, targetId: account.id, type: "owns_account" });
    await cite(user, { evidenceId: ev.id, targetType: "relation", targetId: rel.id, stance: "supports" });
    await addTag(user, "entity", [ana.id], "Prioridade");

    const entries = await entityHistory(db, ana.id);
    const subjects = await auditSubjects(db, entries);
    const texts = entries.map((e) => `${e.tbl}|${subjects.get(e.id)}`);
    expect(texts).toEqual(
      expect.arrayContaining([
        "entity|Ana",
        expect.stringMatching(/^attribute\|.+: Aninha$/),
        "relation|Ana possui a conta anadev (GitHub)",
        "citation|Print do perfil",
        "tagging|Prioridade · Ana",
      ]),
    );
    expect(attr.id).toBeTruthy();
  });

  it("tells apart two accounts with one handle", async () => {
    const ana = await person("Ana");
    const account = async (platform: string) =>
      (await createEntity(user, { type: "account", data: { platform, handle: "ana_exemplo" } })).entity;
    const [github, reddit] = [await account("github"), await account("reddit")];
    const inv = await createInvestigation(user, { title: "Caso" });
    await addToInvestigation(user, inv.id, [reddit.id], "subject");
    const rel = await addRelation(user, { sourceId: ana.id, targetId: github.id, type: "owns_account" });
    await deleteRelation(user, rel.id);
    await proposeMatch(user, { aId: github.id, bId: reddit.id });

    const entries = await recentAudit(db);
    const subjects = await auditSubjects(db, entries);
    const texts = entries.map((e) => `${e.tbl}|${e.action}|${subjects.get(e.id)}`);
    expect(texts).toEqual(
      expect.arrayContaining([
        "entity|create|@ana_exemplo (GitHub)",
        "entity|create|@ana_exemplo (Reddit)",
        "investigation_entity|link|Caso · @ana_exemplo (Reddit)",
        "relation|create|Ana possui a conta @ana_exemplo (GitHub)",
        "relation|delete|Ana possui a conta @ana_exemplo (GitHub)",
        "match_judgement|create|@ana_exemplo (GitHub) · @ana_exemplo (Reddit)",
      ]),
    );
  });

  it("still names a row that was deleted for good", async () => {
    const ana = await person("Ana");
    const bia = await person("Bia");
    const attr = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "Aninha" });
    await updateAttribute(user, attr.id, { status: "fact" });
    await deleteAttribute(user, attr.id);
    const rel = await addRelation(agent, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    await reviewRelation(user, rel.id, "accepted");
    await deleteRelation(user, rel.id);

    const entries = (await recentAudit(db)).filter((e) => e.row_id === attr.id || e.row_id === rel.id);
    const subjects = await auditSubjects(db, entries);
    expect(entries.map((e) => `${e.action}|${subjects.get(e.id)}`)).toEqual([
      "delete|Ana conhece Bia",
      "review|Ana conhece Bia",
      "create|Ana conhece Bia",
      "delete|Apelido / alias: Aninha",
      "promote|Apelido / alias: Aninha",
      "create|Apelido / alias: Aninha",
    ]);
  });

  it("keeps what was deleted for good in the history of the entity and of the investigation", async () => {
    const ana = await person("Ana");
    const bia = await person("Bia");
    const inv = await createInvestigation(user, { title: "Caso" });
    await addToInvestigation(user, inv.id, [ana.id, bia.id], "subject");
    const ev = await createEvidence(user, { kind: "text", title: "Página" });
    const attr = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "Aninha", evidenceIds: [ev.id] });
    const rel = await addRelation(user, { sourceId: ana.id, targetId: bia.id, type: "knows" });
    await deleteAttribute(user, attr.id);
    await deleteRelation(user, rel.id);

    for (const entries of [await entityHistory(db, ana.id), await investigationHistory(db, inv.id)]) {
      const subjects = await auditSubjects(db, entries);
      const texts = entries.map((e) => `${e.tbl}|${e.action}|${subjects.get(e.id)}`);
      expect(texts).toEqual(
        expect.arrayContaining([
          "attribute|create|Apelido / alias: Aninha",
          "attribute|delete|Apelido / alias: Aninha",
          "relation|create|Ana conhece Bia",
          "relation|delete|Ana conhece Bia",
        ]),
      );
    }
    expect((await entityHistory(db, ana.id)).map((e) => `${e.tbl}|${e.action}`)).toContain("citation|create");
    expect((await entityHistory(db, bia.id)).map((e) => e.row_id)).not.toContain(attr.id);
  });

  it("names the evidence a tag was put on", async () => {
    const ev = await createEvidence(user, { kind: "text", title: "Print do perfil" });
    await addTag(user, "evidence", [ev.id], "Prioridade");
    const entries = (await recentAudit(db)).filter((e) => e.tbl === "tagging");
    expect((await auditSubjects(db, entries)).get(entries[0].id)).toBe("Prioridade · Print do perfil");
  });

  it("reads a name for every table it knows", async () => {
    const tables = ["entity", "investigation", "evidence", "note", "source", "tag", "canvas", "report", "attribute", "relation", "match_judgement"];
    const entries = tables.map((tbl, i) => ({ id: i, tbl, row_id: "none", before: null, after: null }) as unknown as AuditEntry);
    await expect(auditSubjects(db, entries)).resolves.toEqual(new Map());
  });

  it("gathers the activity of one investigation only", async () => {
    const ana = await person("Ana");
    const bruno = await person("Bruno");
    const a = await createInvestigation(user, { title: "Caso A" });
    const b = await createInvestigation(user, { title: "Caso B" });
    await addToInvestigation(user, a.id, [ana.id], "subject");
    await addToInvestigation(user, b.id, [bruno.id], "subject");
    await createNote(user, { investigationId: a.id, kind: "note", body: "Primeira nota" });
    const rows = (await investigationHistory(db, a.id)).map((e) => `${e.tbl}:${e.action}`);
    expect(rows).toEqual(expect.arrayContaining(["investigation:create", "investigation_entity:link", "note:create", "entity:create"]));
    const ids = (await investigationHistory(db, a.id)).map((e) => e.row_id);
    expect(ids).not.toContain(b.id);
    expect(ids).not.toContain(bruno.id);
  });
});

describe("tags", () => {
  it("creates a tag once, whatever the case, and counts its uses", async () => {
    const ana = await person("Ana");
    const bruno = await person("Bruno");
    await addTag(user, "entity", [ana.id], "  Prioridade  alta ");
    await addTag(user, "entity", [ana.id, bruno.id], "prioridade alta");
    expect(await listTags(db)).toMatchObject([{ name: "Prioridade alta", uses: 2 }]);
    expect((await tagsByItem(db, "entity", [ana.id, bruno.id])).get(bruno.id)).toHaveLength(1);
  });

  it("removes a tag from one item and keeps the trail", async () => {
    const ana = await person("Ana");
    const tag = await addTag(user, "entity", [ana.id], "Revisar");
    await removeTag(user, "entity", ana.id, tag.id);
    await removeTag(user, "entity", ana.id, tag.id);
    expect(await tagsOf(db, "entity", ana.id)).toEqual([]);
    const trail = (await recentAudit(db)).filter((e) => e.tbl === "tagging").map((e) => e.action);
    expect(trail).toEqual(["unlink", "link"]);
  });

  it("refuses machines and empty names", async () => {
    const ana = await person("Ana");
    await expect(addTag(agent, "entity", [ana.id], "x")).rejects.toBeInstanceOf(PermissionError);
    await expect(addTag(user, "entity", [ana.id], "  ")).rejects.toThrow("Informe o nome");
  });
});
