import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createEntity } from "@/repo/entities";
import { createEvidence, linkEvidenceEntity } from "@/repo/evidence";
import { getPair } from "@/repo/matches";
import { addAttribute, addRelation } from "@/repo/statements";
import { alignItems, compareSections } from "./align";

const item = (group: string, key: string) => ({ group, label: group, key, side: { text: key } });

describe("alignItems", () => {
  it("puts equal values on one row and differing ones face to face", () => {
    const rows = alignItems(
      [item("local", "recife"), item("nascimento", "1990")],
      [item("local", "olinda"), item("local", "recife"), item("nascimento", "1985"), item("site", "x.org")],
    );
    expect(rows.map((r) => [r.label, r.a?.text ?? null, r.b?.text ?? null, r.equal])).toEqual([
      ["local", "recife", "recife", true],
      ["local", null, "olinda", false],
      ["nascimento", "1990", "1985", false],
      ["site", null, "x.org", false],
    ]);
  });
});

describe("compareSections", () => {
  let db: MemoryDriver;
  let user: Ctx;

  beforeEach(() => {
    db = new MemoryDriver();
    user = { db, actor: "user" };
  });

  it("aligns names, accounts and attributes and keeps only the relations in common", async () => {
    const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
    const [a, b, bia, caio] = [await person("Ana"), await person("ANA"), await person("Bia"), await person("Caio")];
    const account = (await createEntity(user, { type: "account", data: { platform: "github", handle: "anadev" } })).entity;
    for (const p of [a, b]) {
      await addRelation(user, { sourceId: p.id, targetId: account.id, type: "owns_account" });
      await addRelation(user, { sourceId: p.id, targetId: bia.id, type: "knows" });
    }
    await addRelation(user, { sourceId: a.id, targetId: caio.id, type: "knows" });
    await addAttribute(user, { entityId: a.id, prop: "location", value: "Recife" });
    await addAttribute(user, { entityId: b.id, prop: "location", value: "recife" });
    await addAttribute(user, { entityId: b.id, prop: "alias", value: "Aninha", confidence: 60 });
    const evidence = await createEvidence(user, { kind: "text", title: "Perfil", contentText: "x" });
    await linkEvidenceEntity(user, evidence.id, a.id);

    const pair = await getPair(db, a.id, b.id);
    const sections = new Map(compareSections(pair.a, pair.b).map((s) => [s.title, s.rows]));
    expect([...sections.keys()]).toEqual(["Nomes", "Contas", "Atributos", "Relações em comum", "Evidências"]);
    expect(sections.get("Nomes")![0].equal).toBe(true);
    expect(sections.get("Nomes")![1]).toMatchObject({ label: "Apelido / alias", equal: false });
    expect(sections.get("Contas")).toMatchObject([{ label: "GitHub", equal: true }]);
    expect(sections.get("Atributos")).toMatchObject([
      { label: "Localização", equal: true, a: { from: { status: "claim", origin: "user" } } },
    ]);
    expect(sections.get("Relações em comum")!.map((r) => r.a?.text)).toEqual(["Bia"]);
    expect(sections.get("Evidências")).toHaveLength(1);
  });

  it("names the platform of an account that still waits for review", async () => {
    const agent: Ctx = { db, actor: "agent:run1" };
    const a = (await createEntity(user, { type: "person", label: "Ana" })).entity;
    const b = (await createEntity(user, { type: "person", label: "Bia" })).entity;
    const account = (await createEntity(agent, { type: "account", data: { platform: "github", handle: "anadev" } })).entity;
    await addRelation(agent, { sourceId: a.id, targetId: account.id, type: "owns_account" });

    const pair = await getPair(db, a.id, b.id);
    expect(pair.a.accounts).toEqual([]);
    const contas = compareSections(pair.a, pair.b).find((s) => s.title === "Contas");
    expect(contas?.rows).toMatchObject([{ label: "GitHub", a: { from: { reviewState: "pending" } }, b: null }]);
  });

  it("names the accounts on the other end with their platform, so equal handles read apart", async () => {
    const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
    const account = async (platform: string) =>
      (await createEntity(user, { type: "account", label: "@ana", data: { platform } })).entity;
    const [a, b, github, gitlab] = [await person("Ana"), await person("Ana"), await account("github"), await account("gitlab")];
    for (const p of [a, b]) {
      await addRelation(user, { sourceId: p.id, targetId: github.id, type: "owns_account" });
      await addRelation(user, { sourceId: p.id, targetId: gitlab.id, type: "mentions" });
    }

    const pair = await getPair(db, a.id, b.id);
    const sections = new Map(compareSections(pair.a, pair.b).map((s) => [s.title, s.rows]));
    expect(sections.get("Contas")).toMatchObject([
      { label: "GitHub", equal: true, a: { text: "@ana (GitHub)" }, b: { text: "@ana (GitHub)" } },
    ]);
    expect(sections.get("Relações em comum")).toMatchObject([
      { label: "menciona", equal: true, a: { text: "@ana (GitLab)" }, b: { text: "@ana (GitLab)" } },
    ]);
  });
});
