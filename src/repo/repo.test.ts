import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { onTablesChanged } from "@/lib/db/events";
import { PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity, listEntities, reviewEntity, updateEntity, entityInvestigations } from "./entities";
import {
  addAttribute,
  addRelation,
  listAttributes,
  listRelations,
  retractAttribute,
  reviewAttribute,
  updateAttribute,
  pendingReview,
} from "./statements";
import { createInvestigation, listInvestigations } from "./investigations";
import { cite, citationsFor, createEvidence, listEvidence } from "./evidence";
import { createNote, listNotes } from "./notes";
import { findDuplicateCandidates, ftsQuery, search, snippetParts, trigramQuery } from "./search";
import { entityHistory } from "./audit";
import { dedupeKey, dedupeKeys, normalizeText, normalizeUrl, detectSelector } from "@/domain/normalize";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
});

describe("normalize", () => {
  it("folds case and diacritics", () => {
    expect(normalizeText("  João  da SILVA ")).toBe("joao da silva");
  });
  it("builds dedupe keys for selectors only", () => {
    expect(dedupeKey("email", "Ana@Example.com ", {})).toBe("email:ana@example.com");
    expect(dedupeKey("account", "x", { platform: "Twitter", handle: "@AnaDev" })).toBe("account:x:anadev");
    expect(dedupeKey("account", "x", { platform: "github", handle: "a", platform_id: "123" })).toBe("account:github#123");
    expect(dedupeKey("domain", "https://www.Example.com/path", {})).toBe("domain:example.com");
    expect(dedupeKey("person", "Ana", {})).toBeNull();
    expect(dedupeKeys("account", "x", { platform: "github", handle: "@A", platform_id: "123" })).toEqual([
      "account:github#123",
      "account:github:a",
    ]);
    expect(dedupeKeys("account", "x", { handle: "a", platform_id: "1" })).toEqual([]);
    expect(dedupeKeys("person", "Ana", {})).toEqual([]);
  });
  it("normalizes urls", () => {
    expect(normalizeUrl("HTTPS://WWW.Example.com:443/a/#frag")).toBe("https://example.com/a");
    expect(normalizeUrl("example.com")).toBe("https://example.com");
  });
  it("detects selectors", () => {
    expect(detectSelector("ana@example.com")).toBe("email");
    expect(detectSelector("https://example.com")).toBe("url");
    expect(detectSelector("+55 11 99999-0000")).toBe("phone");
    expect(detectSelector("example.org")).toBe("domain");
    expect(detectSelector("Ana Souza")).toBeNull();
  });
});

describe("entities", () => {
  it("creates, dedupes selectors and audits", async () => {
    const a = await createEntity(user, { type: "email", label: "Ana@Example.com" });
    const b = await createEntity(user, { type: "email", label: "ana@example.com" });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.entity.id).toBe(a.entity.id);
    const audit = await db.select<{ action: string }>("SELECT action FROM audit_log WHERE row_id = ?", [a.entity.id]);
    expect(audit.map((r) => r.action)).toEqual(["create"]);
  });

  it("never dedupes persons with the same name", async () => {
    await createEntity(user, { type: "person", label: "Ana Souza" });
    await createEntity(user, { type: "person", label: "Ana Souza" });
    expect(await listEntities(db, { type: "person" })).toHaveLength(2);
    const dups = await findDuplicateCandidates(db);
    expect(dups[0]?.reason).toBe("same_label");
    expect(dups[0]?.entities).toHaveLength(2);
  });

  it("marks agent-created entities as pending and only humans review", async () => {
    const { entity } = await createEntity(agent, { type: "person", label: "Proposta" });
    expect(entity.review_state).toBe("pending");
    expect(entity.origin).toBe("agent");
    await expect(reviewEntity(agent, entity.id, "accepted")).rejects.toBeInstanceOf(PermissionError);
    await reviewEntity(user, entity.id, "accepted");
    expect((await listEntities(db, { reviewState: "accepted" })).map((e) => e.id)).toContain(entity.id);
  });

  it("agent cannot delete", async () => {
    const { entity } = await createEntity(user, { type: "person", label: "Ana" });
    await expect(deleteEntity(agent, entity.id)).rejects.toBeInstanceOf(PermissionError);
    await deleteEntity(user, entity.id);
    expect(await listEntities(db)).toHaveLength(0);
  });

  it("rejects an update that collides with another selector", async () => {
    await createEntity(user, { type: "domain", label: "a.com" });
    const { entity } = await createEntity(user, { type: "domain", label: "b.com" });
    await expect(updateEntity(user, entity.id, { label: "a.com", data: { name: "a.com" } })).rejects.toThrow();
  });

  it("emits table changes after commits", async () => {
    const seen: string[] = [];
    const off = onTablesChanged((t) => seen.push(...t));
    await createEntity(user, { type: "person", label: "Ana" });
    off();
    expect(seen).toContain("entity");
  });
});

describe("statements", () => {
  it("blocks the agent from asserting or promoting facts", async () => {
    const { entity } = await createEntity(user, { type: "person", label: "Ana" });
    await expect(
      addAttribute(agent, { entityId: entity.id, prop: "full_name", value: "Ana Souza", status: "fact" }),
    ).rejects.toBeInstanceOf(PermissionError);
    const attr = await addAttribute(agent, { entityId: entity.id, prop: "full_name", value: "Ana Souza", status: "hypothesis" });
    expect(attr.review_state).toBe("pending");
    await expect(updateAttribute(agent, attr.id, { status: "fact" })).rejects.toBeInstanceOf(PermissionError);
    // Below the app layer, the trigger enforces the same rule.
    await expect(
      db.execute("UPDATE attribute SET status = 'fact', updated_by = 'agent:x' WHERE id = ?", [attr.id]),
    ).rejects.toThrow(/machine cannot promote/);
    // Nor does a person, before accepting what the agent proposed.
    await expect(updateAttribute(user, attr.id, { status: "fact" })).rejects.toThrow("Aceite a proposta");
    expect((await pendingReview(db)).attributes).toHaveLength(1);
    await reviewAttribute(user, attr.id, "accepted");
    await updateAttribute(user, attr.id, { status: "fact" });
    const actions = await db.select<{ action: string }>("SELECT action FROM audit_log WHERE row_id = ? ORDER BY id", [attr.id]);
    expect(actions.map((a) => a.action)).toEqual(["create", "review", "promote"]);
  });

  it("retracts with a reason and hides from lists and search", async () => {
    const { entity } = await createEntity(user, { type: "person", label: "Ana" });
    const attr = await addAttribute(user, { entityId: entity.id, prop: "location", value: "Curitiba" });
    await expect(retractAttribute(user, attr.id, " ")).rejects.toThrow();
    expect(await search(db, "curitiba")).toHaveLength(1);
    await retractAttribute(user, attr.id, "fonte errada");
    expect(await listAttributes(db, entity.id)).toHaveLength(0);
    expect(await listAttributes(db, entity.id, { includeRetracted: true })).toHaveLength(1);
    expect(await search(db, "curitiba")).toHaveLength(0);
    const hist = await entityHistory(db, entity.id);
    expect(hist.find((h) => h.action === "retract")?.reason).toBe("fonte errada");
  });

  it("lists relations from both ends", async () => {
    const ana = (await createEntity(user, { type: "person", label: "Ana" })).entity;
    const acc = (await createEntity(user, { type: "account", data: { platform: "github", handle: "anadev" } })).entity;
    expect(acc.label).toBe("@anadev");
    await addRelation(user, { sourceId: ana.id, targetId: acc.id, type: "owns_account", status: "claim" });
    const fromAna = await listRelations(db, ana.id);
    const fromAcc = await listRelations(db, acc.id);
    expect(fromAna[0]?.direction).toBe("out");
    expect(fromAcc[0]?.direction).toBe("in");
    expect(fromAcc[0]?.other_label).toBe("Ana");
  });
});

describe("investigations, evidence and notes", () => {
  it("creates an investigation with a canvas and counts members", async () => {
    const inv = await createInvestigation(user, { title: "Caso A", purpose: "Due diligence" });
    const canvases = await db.select("SELECT * FROM canvas WHERE investigation_id = ?", [inv.id]);
    expect(canvases).toHaveLength(1);
    const { entity } = await createEntity(user, { type: "person", label: "Ana", investigationId: inv.id, role: "subject" });
    const [summary] = await listInvestigations(db);
    expect(summary?.person_count).toBe(1);
    expect((await entityInvestigations(db, entity.id))[0]?.role).toBe("subject");
  });

  it("stores evidence with source, links and citations", async () => {
    const inv = await createInvestigation(user, { title: "Caso B" });
    const { entity } = await createEntity(user, { type: "person", label: "Ana" });
    const ev = await createEvidence(user, {
      kind: "webpage",
      title: "Perfil público",
      url: "https://www.github.com/anadev",
      sha256: "a".repeat(64),
      contentText: "Ana Souza desenvolvedora em Curitiba",
      entityIds: [entity.id],
      investigationId: inv.id,
    });
    expect(ev.source_id).not.toBeNull();
    const attr = await addAttribute(user, { entityId: entity.id, prop: "location", value: "Curitiba", evidenceIds: [ev.id] });
    await cite(user, { evidenceId: ev.id, targetType: "attribute", targetId: attr.id, stance: "context", quote: "em Curitiba" });
    expect(await citationsFor(db, "attribute", [attr.id])).toHaveLength(2);
    const list = await listEvidence(db, { investigationId: inv.id });
    expect(list[0]?.citation_count).toBe(2);
    expect(list[0]?.content_text).toBeNull();
    await expect(
      db.execute("UPDATE evidence SET sha256 = ? WHERE id = ?", ["b".repeat(64), ev.id]),
    ).rejects.toThrow(/immutable/);
    expect((await search(db, "desenvolvedora")).some((h) => h.kind === "evidence")).toBe(true);
  });

  it("lists the evidence linked to an entity and the evidence its statements cite", async () => {
    const { entity } = await createEntity(user, { type: "person", label: "Ana" });
    const linked = await createEvidence(user, { kind: "text", title: "Ligada", entityIds: [entity.id] });
    const cited = await createEvidence(user, { kind: "text", title: "Citada" });
    await createEvidence(user, { kind: "text", title: "Alheia" });
    await addAttribute(user, { entityId: entity.id, prop: "alias", value: "a", evidenceIds: [cited.id, linked.id] });
    const list = await listEvidence(db, { entityId: entity.id });
    expect(new Map(list.map((e) => [e.title, e.linked]))).toEqual(new Map([["Ligada", 1], ["Citada", 0]]));
  });

  it("keeps hypotheses open by default", async () => {
    const inv = await createInvestigation(user, { title: "Caso C" });
    await createNote(agent, { investigationId: inv.id, kind: "hypothesis", body: "Mesma pessoa?" });
    const [n] = await listNotes(db, { investigationId: inv.id });
    expect(n?.hypothesis_state).toBe("open");
    expect(n?.review_state).toBe("pending");
  });
});

describe("search", () => {
  it("quotes user input so FTS syntax is inert", () => {
    expect(ftsQuery('ana" OR x')).toBe('"ana"* "OR"* "x"*');
    expect(trigramQuery("ab cde")).toBe('"cde"');
  });

  it("finds words, prefixes and substrings", async () => {
    const { entity } = await createEntity(user, { type: "account", data: { platform: "github", handle: "anadev42" } });
    await addAttribute(user, { entityId: entity.id, prop: "bio", value: "Engenheira de dados" });
    expect((await search(db, "engenh"))[0]?.parentLabel).toBe("@anadev42");
    const sub = await search(db, "dev42");
    expect(sub[0]?.refId).toBe(entity.id);
    expect(sub[0]?.match).toBe("substring");
    expect(await search(db, 'AND OR "')).toEqual([]);
  });

  it("matches machine keys without showing them in snippets", async () => {
    const { entity } = await createEntity(user, {
      type: "account",
      summary: "Conta de exemplo",
      data: { platform: "github", handle: "anadev42" },
    });
    const hash = "c".repeat(64);
    await createEvidence(user, { kind: "text", title: "Nota colada", sha256: hash, contentText: "texto livre" });
    const byHash = await search(db, hash.slice(0, 12));
    expect(byHash[0]?.kind).toBe("evidence");
    expect(byHash[0]?.snippet).not.toContain("ccc");
    const byKey = await search(db, "account:github");
    expect(byKey[0]?.refId).toBe(entity.id);
    expect(byKey[0]?.snippet).toBe("Conta de exemplo");
    const byTitle = await search(db, "anadev");
    expect(byTitle[0]?.titleHl).toBe("@\u0002anadev42\u0003");
  });

  it("splits snippets into safe parts", () => {
    expect(snippetParts("a \u0002b\u0003 c")).toEqual([
      { text: "a ", hl: false },
      { text: "b", hl: true },
      { text: " c", hl: false },
    ]);
  });
});
