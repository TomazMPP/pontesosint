import { beforeEach, describe, expect, it } from "vitest";
import { hitHref } from "@/app/links";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "./core";
import { createEntity, deleteEntity, reviewEntity } from "./entities";
import { cite, createEvidence, deleteEvidence, restoreEvidence, uncite, updateEvidence } from "./evidence";
import { createInvestigation } from "./investigations";
import { createNote } from "./notes";
import { findDuplicateCandidates, search } from "./search";
import { addAttribute, addRelation, retractAttribute, retractRelation, reviewAttribute } from "./statements";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
const ids = async (q: string, opts = {}) => (await search(db, q, opts)).map((h) => h.refId);

describe("search", () => {
  it("finds part of a hash, of a handle and of an evidence text", async () => {
    const sha256 = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    const file = await createEvidence(user, { kind: "document", title: "Arquivo", sha256 });
    const page = await createEvidence(user, {
      kind: "webpage",
      title: "Perfil",
      contentText: "Trabalha com segurança da informação em Recife",
    });
    const conta = await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo_dev" } });
    expect(await ids("884c7d65")).toEqual([file.id]);
    expect(await ids("exemplo_d")).toContain(conta.entity.id);
    expect(await ids("seguranca da informa")).toEqual([page.id]);
  });

  it("finds an evidence by the quotes of its citations", async () => {
    const ana = await person("Ana");
    const file = await createEvidence(user, { kind: "document", title: "Ata", contentText: "Texto da ata" });
    const quote = (text: string) =>
      cite(user, { evidenceId: file.id, targetType: "entity", targetId: ana.id, quote: text });
    const first = await quote("assinou como diretora");
    const second = await quote("mudou para Olinda");
    expect(await ids("assinou diretora")).toEqual([file.id]);
    expect(await ids("olinda")).toEqual([file.id]);

    await updateEvidence(user, file.id, { title: "Ata da reunião" });
    expect(await ids("olinda")).toEqual([file.id]);

    await db.execute("UPDATE citation SET quote = 'mudou para Caruaru' WHERE id = ?", [second.id]);
    expect(await ids("olinda")).toEqual([]);
    expect(await ids("caruaru")).toEqual([file.id]);

    await uncite(user, second.id);
    expect(await ids("caruaru")).toEqual([]);
    expect(await ids("assinou diretora")).toEqual([file.id]);

    await deleteEvidence(user, file.id);
    expect(await ids("assinou diretora")).toEqual([]);
    await uncite(user, first.id);
    await quote("voltou para Recife");
    expect(await ids("recife")).toEqual([]);

    await restoreEvidence(user, file.id);
    expect(await ids("recife")).toEqual([file.id]);
    expect(await ids("texto da ata")).toEqual([file.id]);
    expect(await ids("assinou")).toEqual([]);
  });

  it("carries status, confidence, review and origin of the source rows", async () => {
    const ana = await person("Ana");
    await addAttribute(agent, { entityId: ana.id, prop: "occupation", value: "Jornalista", confidence: 70 });
    const [hit] = await search(db, "jornalista");
    expect(hit).toMatchObject({
      kind: "attribute",
      parentId: ana.id,
      status: "claim",
      confidence: 70,
      reviewState: "pending",
      origin: "agent",
      retracted: false,
    });
    expect((await search(db, "ana")).find((h) => h.kind === "entity")).toMatchObject({ status: null, origin: "user" });
  });

  it("carries the platform of the account a statement belongs to, retracted or not", async () => {
    const conta = (await createEntity(user, { type: "account", label: "@ana", data: { platform: "github" } })).entity;
    const ana = await person("Ana");
    const bio = await addAttribute(user, { entityId: conta.id, prop: "bio", value: "Desenvolvedora" });
    const old = await addAttribute(user, { entityId: conta.id, prop: "bio", value: "Designer" });
    await retractAttribute(user, old.id, "Mudou");
    const job = await addAttribute(user, { entityId: ana.id, prop: "occupation", value: "Desenvolvedora" });
    const hits = await search(db, "desenvolvedora");
    expect(hits.find((h) => h.refId === bio.id)).toMatchObject({
      parentLabel: "@ana",
      parentType: "account",
      parentPlatform: "github",
    });
    expect(hits.find((h) => h.refId === job.id)).toMatchObject({ parentType: "person", parentPlatform: null });
    const [gone] = await search(db, "designer", { includeInactive: true });
    expect(gone).toMatchObject({ refId: old.id, retracted: true, parentPlatform: "github" });
    // An account hit is its own platform, not its parent's.
    expect((await search(db, "@ana")).find((h) => h.refId === conta.id)).toMatchObject({
      platform: "github",
      parentPlatform: null,
    });
  });

  it("filters by status, which only statements have", async () => {
    const ana = await person("Recife Ana");
    const fact = await addAttribute(user, { entityId: ana.id, prop: "location", value: "Recife", status: "fact" });
    const guess = await addAttribute(user, { entityId: ana.id, prop: "bio", value: "Recife?", status: "hypothesis" });
    expect((await ids("recife")).sort()).toEqual([ana.id, fact.id, guess.id].sort());
    expect(await ids("recife", { statuses: ["fact"] })).toEqual([fact.id]);
    expect((await ids("recife", { statuses: ["fact", "hypothesis"] })).sort()).toEqual([fact.id, guess.id].sort());
  });

  it("keeps the scope of an investigation", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const member = (await createEntity(user, { type: "person", label: "Ana Um", investigationId: inv.id })).entity;
    await person("Ana Dois");
    expect(await ids("ana", { investigationId: inv.id })).toEqual([member.id]);
  });

  it("hides rejected and retracted items unless asked", async () => {
    const ana = await person("Ana");
    const rejected = (await createEntity(agent, { type: "person", label: "Anacleto" })).entity;
    await reviewEntity(user, rejected.id, "rejected");
    const bad = await addAttribute(agent, { entityId: ana.id, prop: "alias", value: "Anacleta" });
    await reviewAttribute(user, bad.id, "rejected");
    const gone = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "Anaclara" });
    await retractAttribute(user, gone.id, "Engano");
    expect(await ids("anac")).toEqual([]);

    const all = await search(db, "anac", { includeInactive: true });
    expect(all.map((h) => h.refId).sort()).toEqual([rejected.id, bad.id, gone.id].sort());
    expect(all.find((h) => h.refId === gone.id)).toMatchObject({ retracted: true, parentLabel: "Ana", snippet: "Anaclara" });
    expect(all.find((h) => h.refId === bad.id)?.reviewState).toBe("rejected");
  });

  it("finds retracted relations whatever the accents", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const r = await addRelation(user, { sourceId: a.id, targetId: b.id, type: "knows", label: "Sócias na ÁGUA Viva" });
    await retractRelation(user, r.id, "Engano");
    expect(await ids("socias agua", { includeInactive: true })).toEqual([r.id]);
    expect(await ids("ÁGUA", { includeInactive: true })).toEqual([r.id]);
  });

  it("says where a note can be opened and names it by its first words", async () => {
    const ana = await person("Ana");
    const inv = await createInvestigation(user, { title: "Caso" });
    const body = "Encontro no mercado municipal com duas pessoas que ninguém reconheceu até agora";
    const loose = await createNote(user, { body });
    const linked = await createNote(user, { title: "Encontro", body: "x", entityIds: [ana.id] });
    const inCase = await createNote(user, { title: "Encontro", body: "y", entityIds: [ana.id], investigationId: inv.id });
    const hits = await search(db, "encontro");
    const href = (id: string) => hitHref(hits.find((h) => h.refId === id)!);
    expect(href(loose.id)).toBeNull();
    expect(href(linked.id)).toBe(`/entity/${ana.id}?tab=notes&note=${linked.id}`);
    expect(href(inCase.id)).toBe(`/investigations/${inv.id}?tab=notes&note=${inCase.id}`);
    expect(hits.find((h) => h.refId === loose.id)).toMatchObject({
      title: "Encontro no mercado municipal com duas pessoas que ninguém…",
      titleHl: "Encontro no mercado municipal com duas pessoas que ninguém…",
    });
  });

  it("finds retracted relations by label, with wildcards as plain text", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const r = await addRelation(user, { sourceId: a.id, targetId: b.id, type: "knows", label: "100% amigas" });
    await retractRelation(user, r.id, "Engano");
    expect(await ids("100% ami", { includeInactive: true })).toEqual([r.id]);
    expect(await ids("1_0", { includeInactive: true })).toEqual([]);
    expect(await ids("amigas", { includeInactive: true, kinds: ["attribute"] })).toEqual([]);
  });
});

describe("findDuplicateCandidates", () => {
  it("compares names without case or accents", async () => {
    const pair = [await person("Ângela Conceição"), await person("ANGELA CONCEICAO")];
    await person("Ângelo Conceição");
    const groups = await findDuplicateCandidates(db);
    expect(groups).toHaveLength(1);
    expect(groups[0].reason).toBe("same_label");
    expect(groups[0].entities.map((e) => e.id).sort()).toEqual(pair.map((e) => e.id).sort());
  });

  it("groups records that share a selector", async () => {
    const [a, b, c] = [await person("Ana"), await person("Bia"), await person("Caio")];
    const email = (await createEntity(user, { type: "email", label: "ana@exemplo.com" })).entity;
    const link = (source: { id: string }, ctx = user) =>
      addRelation(ctx, { sourceId: source.id, targetId: email.id, type: "uses_email" });
    await link(a);
    await link(b, agent);
    const gone = await link(c);
    await retractRelation(user, gone.id, "Engano");
    expect(await findDuplicateCandidates(db)).toEqual([
      {
        reason: "same_selector",
        prop: "uses_email",
        value: "ana@exemplo.com",
        entities: [a, b].map(({ id, label, type }) => ({ id, label, type, data: {} })),
      },
    ]);
    await deleteEntity(user, email.id);
    expect(await findDuplicateCandidates(db)).toEqual([]);
  });

  it("names a shared account with its platform", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const gh = (await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo" } }))
      .entity;
    for (const owner of [a, b]) await addRelation(user, { sourceId: owner.id, targetId: gh.id, type: "owns_account" });
    const mt = (await createEntity(user, { type: "account", data: { platform: "mastodon", handle: "anaexemplo" } }))
      .entity;
    await addAttribute(user, { entityId: mt.id, prop: "display_name", value: "Ana Exemplo" });
    await addAttribute(user, { entityId: gh.id, prop: "display_name", value: "Ana Exemplo" });

    const groups = await findDuplicateCandidates(db);
    expect(groups.find((g) => g.reason === "same_selector")?.value).toBe("@ana_exemplo (GitHub)");
    const names = groups.find((g) => g.reason === "same_attribute")?.entities.map((e) => [e.label, e.data]);
    expect(names?.sort()).toEqual([
      ["@ana_exemplo", { platform: "github" }],
      ["@anaexemplo", { platform: "mastodon" }],
    ]);
  });

  it("keeps types apart and ignores rejected records", async () => {
    await person("Exemplo");
    await createEntity(user, { type: "organization", label: "Exemplo" });
    const other = (await createEntity(agent, { type: "person", label: "EXEMPLO" })).entity;
    expect(await findDuplicateCandidates(db)).toHaveLength(1);
    await reviewEntity(user, other.id, "rejected");
    expect(await findDuplicateCandidates(db)).toEqual([]);
  });
});
