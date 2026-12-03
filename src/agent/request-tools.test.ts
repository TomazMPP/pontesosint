/** The W2 request tools name only rows of the session's scope. */
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { listRunApprovals } from "@/repo/approvals";
import type { Ctx } from "@/repo/core";
import { createEntity, deleteEntity } from "@/repo/entities";
import { cite, createEvidence, linkEvidenceEntity } from "@/repo/evidence";
import { createInvestigation, removeFromInvestigation } from "@/repo/investigations";
import { proposeMatch } from "@/repo/matches";
import { createNote } from "@/repo/notes";
import { addAttribute, addRelation, retractAttribute, reviewAttribute, reviewRelation } from "@/repo/statements";
import { calls, Harness, says } from "./testing";
import { REQUEST_TOOLS } from "./tools/requests";
import type { RequestTool } from "./types";

let db: MemoryDriver;
let user: Ctx;
let inv: string;
let other: string;
/** Rows of `inv`, of `other`, and global ones. */
let r: Record<string, string>;

const OUT = "não existe ou não é desta investigação";
const KEPT = "é de uma investigação, e esta sessão não tem nenhuma";

const person = async (label: string, investigationId?: string) =>
  (await createEntity(user, { type: "person", label, investigationId })).entity.id;
const hypothesis = async (title: string, investigationId: string | null, entityIds: string[] = []) =>
  (await createNote(user, { kind: "hypothesis", title, body: title, investigationId, entityIds })).id;

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  inv = (await createInvestigation(user, { title: "Caso" })).id;
  other = (await createInvestigation(user, { title: "Outro" })).id;
  const ana = await person("Ana", inv);
  const bia = await person("Bia", inv);
  const xavier = await person("Xavier", other);
  const page = (await createEvidence(user, { kind: "webpage", title: "Perfil", investigationId: inv })).id;
  const foreignPage = (await createEvidence(user, { kind: "webpage", title: "Outro perfil", investigationId: other })).id;
  const city = (await addAttribute(user, { entityId: ana, prop: "city", value: "Recife" })).id;
  await linkEvidenceEntity(user, page, ana);
  await linkEvidenceEntity(user, foreignPage, xavier);
  r = {
    ana,
    bia,
    xavier,
    page,
    foreignPage,
    city,
    cityOfOther: (await addAttribute(user, { entityId: ana, prop: "email", value: "a@x.com", investigationId: other })).id,
    cityOfXavier: (await addAttribute(user, { entityId: xavier, prop: "city", value: "Natal" })).id,
    knows: (await addRelation(user, { sourceId: ana, targetId: bia, type: "knows" })).id,
    knowsXavier: (await addRelation(user, { sourceId: ana, targetId: xavier, type: "knows" })).id,
    note: await hypothesis("Do caso", inv),
    noteOfOther: await hypothesis("Do outro", other),
    noteOfAna: await hypothesis("Sobre Ana", null, [ana]),
    noteOfBoth: await hypothesis("Sobre Ana e Xavier", null, [ana, xavier]),
    loose: await hypothesis("Solta", null),
    citation: (await cite(user, { evidenceId: page, targetType: "attribute", targetId: city })).id,
    foreignCitation: (await cite(user, { evidenceId: foreignPage, targetType: "attribute", targetId: city })).id,
    citationOfXavier: (await cite(user, { evidenceId: page, targetType: "entity", targetId: xavier })).id,
    matchOfXavier: (await proposeMatch(user, { aId: ana, bId: xavier })).id,
  };
  r.citationOfMatch = (await cite(user, { evidenceId: page, targetType: "match", targetId: r.matchOfXavier })).id;
});

const tool = (name: string) => REQUEST_TOOLS.find((t) => t.name === name) as RequestTool;
function ask(name: string, input: Record<string, unknown>, investigationId: string | null = inv) {
  const parsed = tool(name).input.parse({ reason: "Conferi.", ...input });
  return tool(name).request(parsed, db, { investigationId });
}

describe("with an investigation, a request", () => {
  it("names attributes and relations of its entities, global or of it", async () => {
    for (const name of ["request_fact", "request_retract"]) {
      await expect(ask(name, { targetType: "attribute", id: r.city })).resolves.toBeTruthy();
      await expect(ask(name, { targetType: "relation", id: r.knows })).resolves.toBeTruthy();
      await expect(ask(name, { targetType: "attribute", id: r.cityOfOther }), name).rejects.toThrow(OUT);
      await expect(ask(name, { targetType: "attribute", id: r.cityOfXavier }), name).rejects.toThrow(OUT);
      await expect(ask(name, { targetType: "relation", id: r.knowsXavier }), name).rejects.toThrow(OUT);
      await expect(ask(name, { targetType: "attribute", id: "nada" }), name).rejects.toThrow(OUT);
    }
    const status = (targetType: string, id: string) => ask("request_status", { targetType, id, status: "inference" });
    await expect(status("attribute", r.city)).resolves.toBeTruthy();
    await expect(status("attribute", r.cityOfOther)).rejects.toThrow(`O atributo ${r.cityOfOther} ${OUT}`);
    await expect(status("relation", r.knowsXavier)).rejects.toThrow(`A relação ${r.knowsXavier} ${OUT}`);
  });

  it("names its notes, and global notes only about its entities", async () => {
    const state = (noteId: string) => ask("request_hypothesis_state", { noteId, state: "supported" });
    await expect(state(r.note)).resolves.toBeTruthy();
    await expect(state(r.noteOfAna)).resolves.toBeTruthy();
    for (const id of [r.noteOfOther, r.noteOfBoth, r.loose]) await expect(state(id)).rejects.toThrow(`A nota ${id} ${OUT}`);
    await expect(ask("request_delete", { targetType: "note", id: r.noteOfOther })).rejects.toThrow(OUT);
  });

  it("deletes only its entities and evidence", async () => {
    const remove = (targetType: string, id: string) => ask("request_delete", { targetType, id });
    await expect(remove("entity", r.ana)).resolves.toBeTruthy();
    await expect(remove("evidence", r.page)).resolves.toBeTruthy();
    await expect(remove("note", r.note)).resolves.toBeTruthy();
    await expect(remove("entity", r.xavier)).rejects.toThrow(`A entidade ${r.xavier} ${OUT}`);
    await expect(remove("evidence", r.foreignPage)).rejects.toThrow(`A evidência ${r.foreignPage} ${OUT}`);
  });

  it("restores what it deleted or retracted, and nothing of another case", async () => {
    const gone = await person("Some", inv);
    await deleteEntity(user, gone);
    await deleteEntity(user, r.xavier);
    await retractAttribute(user, r.city, "Errado.");
    await retractAttribute(user, r.cityOfOther, "Errado.");
    const restore = (targetType: string, id: string) => ask("request_restore", { targetType, id });
    await expect(restore("entity", gone)).resolves.toBeTruthy();
    await expect(restore("attribute", r.city)).resolves.toBeTruthy();
    await expect(restore("entity", r.xavier)).rejects.toThrow(OUT);
    await expect(restore("attribute", r.cityOfOther)).rejects.toThrow(OUT);
  });

  it("unlinks only inside it", async () => {
    const unlink = (link: string, id: string, entityId?: string) => ask("request_unlink", { link, id, entityId });
    await expect(unlink("citation", r.citation)).resolves.toBeTruthy();
    await expect(unlink("citation", r.foreignCitation)).rejects.toThrow(`A evidência ${r.foreignPage} ${OUT}`);
    await expect(unlink("citation", r.citationOfXavier)).rejects.toThrow(`A entidade ${r.xavier} ${OUT}`);
    await expect(unlink("citation", r.citationOfMatch)).rejects.toThrow(`A decisão de identidade ${r.matchOfXavier} ${OUT}`);
    await expect(unlink("evidence", r.page, r.ana)).resolves.toBeTruthy();
    await expect(unlink("evidence", r.foreignPage, r.xavier)).rejects.toThrow(OUT);
    await expect(unlink("investigation", inv, r.ana)).resolves.toBeTruthy();
    await expect(unlink("investigation", other, r.xavier)).rejects.toThrow(`A investigação ${other} não é a desta sessão.`);
  });
});

describe("without an investigation, a request", () => {
  it("names nothing kept for an investigation", async () => {
    const none = (name: string, input: Record<string, unknown>) => ask(name, input, null);
    await expect(none("request_fact", { targetType: "attribute", id: r.city })).resolves.toBeTruthy();
    await expect(none("request_fact", { targetType: "attribute", id: r.cityOfOther })).rejects.toThrow(KEPT);
    await expect(none("request_hypothesis_state", { noteId: r.loose, state: "supported" })).resolves.toBeTruthy();
    await expect(none("request_hypothesis_state", { noteId: r.note, state: "supported" })).rejects.toThrow(KEPT);
    await expect(none("request_delete", { targetType: "entity", id: r.xavier })).resolves.toBeTruthy();
    await expect(none("request_unlink", { link: "citation", id: r.citation })).resolves.toBeTruthy();
    await expect(none("request_unlink", { link: "investigation", id: inv, entityId: r.ana })).rejects.toThrow(
      "Esta sessão não tem investigação.",
    );
  });
});

describe("an approved request", () => {
  it("is refused when its row left the investigation before it ran", async () => {
    const h = new Harness();
    const caseId = (await createInvestigation(h.user, { title: "Caso" })).id;
    const { entity } = await createEntity(h.user, { type: "person", label: "Ana", investigationId: caseId });
    const city = await addAttribute(h.user, { entityId: entity.id, prop: "city", value: "Recife" });
    const runId = await h.run(
      { task: "summarize_evidence", investigationId: caseId, prompt: "Resuma" },
      calls([["request_status", { targetType: "attribute", id: city.id, status: "inference", reason: "Uma fonte só." }]]),
    );
    const [approval] = await listRunApprovals(h.db, runId);
    await removeFromInvestigation(h.user, caseId, entity.id);
    h.provider.add(says("Entendi."));
    await h.runner.decide(approval.id, { status: "approved" });
    await h.runner.wait(runId);
    const [row] = await h.db.select<{ status: string }>("SELECT status FROM attribute WHERE id = ?", [city.id]);
    expect(row.status).toBe("claim");
    expect((await h.results(runId))[0]).toMatchObject({
      isError: true,
      content: `O atributo ${city.id} não existe ou não é desta investigação.`,
    });
  });
});

describe("a request to make a fact", () => {
  it("names only a statement the person accepted, since a proposal is accepted before it is promoted", async () => {
    const agent: Ctx = { db, actor: "agent:r1" };
    const city = (await addAttribute(agent, { entityId: r.ana!, prop: "city", value: "Olinda" })).id;
    const knows = (await addRelation(agent, { sourceId: r.ana!, targetId: r.bia!, type: "works_with" })).id;
    const fact = (id: string, targetType = "attribute") => ask("request_fact", { targetType, id });

    await expect(fact(city)).rejects.toThrow("Esta afirmação ainda espera revisão");
    await expect(fact(knows, "relation")).rejects.toThrow("Esta afirmação ainda espera revisão");
    await reviewAttribute(user, city, "rejected");
    await expect(fact(city)).rejects.toThrow("Esta afirmação foi rejeitada na revisão.");
    await reviewAttribute(user, city, "accepted");
    await reviewRelation(user, knows, "accepted");
    await expect(fact(city)).resolves.toMatchObject({ kind: "promote_fact" });
    await expect(fact(knows, "relation")).resolves.toMatchObject({ kind: "promote_fact" });
  });
});

describe("the card of a request", () => {
  it("names an account with its platform, as the screens do", async () => {
    const account = async (platform: string) =>
      (
        await createEntity(user, {
          type: "account",
          label: "@ana",
          data: { platform, handle: "ana" },
          investigationId: inv,
        })
      ).entity.id;
    const github = await account("github");
    const gitlab = await account("gitlab");
    const bio = (await addAttribute(user, { entityId: github, prop: "bio", value: "Dev" })).id;
    const same = (await addRelation(user, { sourceId: github, targetId: gitlab, type: "links_to" })).id;
    await linkEvidenceEntity(user, r.page!, github);
    const before = async (name: string, input: Record<string, unknown>) =>
      ((await ask(name, input)).diff?.before ?? {}) as Record<string, string>;

    expect(await before("request_fact", { targetType: "attribute", id: bio })).toMatchObject({
      Entidade: "@ana (GitHub)",
    });
    expect(await before("request_retract", { targetType: "relation", id: same })).toMatchObject({
      De: "@ana (GitHub)",
      Para: "@ana (GitLab)",
    });
    expect(await before("request_delete", { targetType: "entity", id: gitlab })).toEqual({ Entidade: "@ana (GitLab)" });
    expect(await before("request_unlink", { link: "evidence", id: r.page, entityId: github })).toMatchObject({
      Entidade: "@ana (GitHub)",
    });
    expect(await before("request_unlink", { link: "investigation", id: inv, entityId: gitlab })).toMatchObject({
      Entidade: "@ana (GitLab)",
    });
  });
});
