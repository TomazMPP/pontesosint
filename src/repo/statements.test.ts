import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { auditPayload, rowHistory } from "./audit";
import type { Ctx } from "./core";
import { createEntity } from "./entities";
import { createEvidence, deleteEvidence, linkEvidenceEntity } from "./evidence";
import { createInvestigation } from "./investigations";
import {
  accountDetails,
  addAttribute,
  addRelation,
  evidenceAbout,
  listAttributes,
  listRelations,
  retractAttribute,
  reviewRelation,
  updateAttribute,
  updateRelation,
} from "./statements";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
const account = async (handle: string) =>
  (await createEntity(user, { type: "account", data: { platform: "github", handle, status: "private" } })).entity;

describe("investigation of context", () => {
  it("moves an attribute to an investigation and back to the global base", async () => {
    const ana = await person("Ana");
    const inv = await createInvestigation(user, { title: "Caso" });
    const a = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "Aninha" });

    await updateAttribute(user, a.id, { investigationId: inv.id });
    expect((await listAttributes(db, ana.id))[0].investigation_id).toBe(inv.id);
    await updateAttribute(user, a.id, { confidence: 40 });
    expect((await listAttributes(db, ana.id))[0].investigation_id).toBe(inv.id);
    await updateAttribute(user, a.id, { investigationId: null });
    expect((await listAttributes(db, ana.id))[0].investigation_id).toBeNull();

    const moves = (await rowHistory(db, "attribute", a.id))
      .map((e) => auditPayload(e).after?.investigation_id)
      .filter((v) => v !== undefined);
    expect(moves).toEqual(expect.arrayContaining([inv.id, null]));
  });

  it("does the same for a relation", async () => {
    const ana = await person("Ana");
    const bruno = await person("Bruno");
    const inv = await createInvestigation(user, { title: "Caso" });
    const r = await addRelation(user, { sourceId: ana.id, targetId: bruno.id, type: "knows" });
    await updateRelation(user, r.id, { investigationId: inv.id });
    expect((await listRelations(db, ana.id))[0].investigation_id).toBe(inv.id);
    await updateRelation(user, r.id, { investigationId: null });
    expect((await listRelations(db, bruno.id))[0].investigation_id).toBeNull();
  });
});

describe("listRelations", () => {
  it("gives the platform of the other end, so two equal handles read apart", async () => {
    const ana = await person("Ana");
    const gh = await account("ana_exemplo");
    const rd = (await createEntity(user, { type: "account", data: { platform: "reddit", handle: "ana_exemplo" } })).entity;
    await addRelation(user, { sourceId: ana.id, targetId: gh.id, type: "owns_account" });
    await addRelation(user, { sourceId: ana.id, targetId: rd.id, type: "owns_account" });

    const platforms = (await listRelations(db, ana.id)).map((r) => [r.other_label, r.other_platform]);
    expect(platforms.sort()).toEqual([
      ["@ana_exemplo", "github"],
      ["@ana_exemplo", "reddit"],
    ]);
    expect((await listRelations(db, gh.id)).map((r) => r.other_platform)).toEqual([null]);
  });
});

describe("promotion to fact", () => {
  it("waits for a proposed relation to be accepted", async () => {
    const [ana, bruno] = [await person("Ana"), await person("Bruno")];
    const r = await addRelation(agent, { sourceId: ana.id, targetId: bruno.id, type: "knows" });
    await expect(updateRelation(user, r.id, { status: "fact" })).rejects.toThrow("Aceite a proposta");
    await updateRelation(user, r.id, { status: "inference" });
    await reviewRelation(user, r.id, "rejected");
    await expect(updateRelation(user, r.id, { status: "fact" })).rejects.toThrow("Aceite a proposta");
    await reviewRelation(user, r.id, "accepted");
    await updateRelation(user, r.id, { status: "fact" });
    expect((await listRelations(db, ana.id))[0].status).toBe("fact");
  });
});

describe("accountDetails", () => {
  it("returns the data and the latest accepted status of each account", async () => {
    const a = await account("ana_exemplo");
    const b = await account("bruno_exemplo");
    await addAttribute(user, { entityId: a.id, prop: "account_status", value: "active" });
    await addAttribute(user, { entityId: a.id, prop: "account_status", value: "suspended" });
    await addAttribute(agent, { entityId: a.id, prop: "account_status", value: "deleted" });

    const details = await accountDetails(db, [a.id, b.id]);
    expect(details.get(a.id)).toMatchObject({ data: { handle: "ana_exemplo", status: "private" }, statusClaim: "suspended" });
    expect(details.get(b.id)).toMatchObject({ data: { handle: "bruno_exemplo" }, statusClaim: null });
  });

  it("ignores a retracted status and an empty list", async () => {
    const a = await account("ana_exemplo");
    const attr = await addAttribute(user, { entityId: a.id, prop: "account_status", value: "active" });
    await retractAttribute(user, attr.id, "Página errada");
    expect((await accountDetails(db, [a.id])).get(a.id)?.statusClaim).toBeNull();
    expect((await accountDetails(db, [])).size).toBe(0);
  });
});

describe("evidenceAbout", () => {
  it("joins linked and cited evidence once, without retracted statements or deleted evidence", async () => {
    const ana = await person("Ana");
    const bruno = await person("Bruno");
    const file = (title: string) => createEvidence(user, { kind: "text", title });
    const [linked, cited, shared, gone, stale] = await Promise.all(["linked", "cited", "shared", "gone", "stale"].map(file));
    await linkEvidenceEntity(user, linked.id, ana.id);
    await linkEvidenceEntity(user, shared.id, ana.id);
    await linkEvidenceEntity(user, gone.id, ana.id);
    await deleteEvidence(user, gone.id);
    await addRelation(user, { sourceId: bruno.id, targetId: ana.id, type: "knows", evidenceIds: [cited.id, shared.id] });
    const wrong = await addAttribute(user, { entityId: ana.id, prop: "alias", value: "x", evidenceIds: [stale.id] });
    await retractAttribute(user, wrong.id, "Outra pessoa");

    expect((await evidenceAbout(db, ana.id)).map((e) => e.title).sort()).toEqual(["cited", "linked", "shared"]);
    expect((await evidenceAbout(db, bruno.id)).map((e) => e.title).sort()).toEqual(["cited", "shared"]);
  });
});
