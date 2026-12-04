/** What the tools tell the model names an account with its platform, as the screens do. */
import { beforeEach, describe, expect, it } from "vitest";
import { listToolCalls, mustGetRun } from "@/repo/agent";
import { createEntity, deleteEntity } from "@/repo/entities";
import { cite, createEvidence, linkEvidenceEntity } from "@/repo/evidence";
import { createInvestigation } from "@/repo/investigations";
import { addAttribute, addRelation } from "@/repo/statements";
import { calls, Harness, says } from "./testing";

let h: Harness;
let inv: string;
let github: string;
let gitlab: string;
let ana: string;

beforeEach(async () => {
  h = new Harness();
  inv = (await createInvestigation(h.user, { title: "Caso" })).id;
  const account = async (platform: string) =>
    (
      await createEntity(h.user, {
        type: "account",
        label: "@ana",
        data: { platform, handle: "ana" },
        investigationId: inv,
      })
    ).entity.id;
  github = await account("github");
  gitlab = await account("gitlab");
  ana = (await createEntity(h.user, { type: "person", label: "Ana Souza", investigationId: inv })).entity.id;
});

/** One call in a run of its own: the line for people and what the model got. */
async function call(tool: string, input: unknown) {
  const runId = await h.run({ investigationId: inv }, calls([[tool, input]]), says("Li."));
  const [row] = await listToolCalls(h.db, runId);
  expect(row).toMatchObject({ status: "ok" });
  return { summary: row!.output!.summary, out: JSON.parse(row!.output!.text) };
}

describe("a read", () => {
  it("of search hits names the account a hit is, or belongs to", async () => {
    await addAttribute(h.user, { entityId: github, prop: "bio", value: "Desenvolvedora" });
    const { out: accounts } = await call("kb_search", { query: "ana", scope: "investigation" });
    const titles = (accounts as { kind: string; type: string; title: string }[])
      .filter((r) => r.kind === "entity" && r.type === "account")
      .map((r) => r.title);
    expect(titles.sort()).toEqual(["@ana (GitHub)", "@ana (GitLab)"]);

    const { out: bio } = await call("kb_search", { query: "Desenvolvedora", scope: "investigation" });
    expect(bio).toMatchObject([{ kind: "attribute", of: "@ana (GitHub)" }]);
  });

  it("of an entity gives its name", async () => {
    const { summary, out } = await call("get_entity", { entityId: gitlab });
    expect(summary).toBe("Entidade @ana (GitLab)");
    expect(out).toMatchObject({ label: "@ana", name: "@ana (GitLab)" });
  });

  it("of relations names the other end", async () => {
    await addRelation(h.user, { sourceId: ana, targetId: github, type: "owns_account" });
    const { out } = await call("list_relations", { entityIds: [ana] });
    expect(out).toMatchObject([{ type: "owns_account", other: "@ana (GitHub)" }]);
  });

  it("counts its rows in the line for people, one in the singular", async () => {
    await addRelation(h.user, { sourceId: ana, targetId: github, type: "owns_account" });
    expect((await call("list_relations", { entityIds: [ana] })).summary).toBe("1 relação");
    await addRelation(h.user, { sourceId: ana, targetId: gitlab, type: "owns_account" });
    expect((await call("list_relations", { entityIds: [ana] })).summary).toBe("2 relações");
    expect((await call("list_notes", { kind: "any" })).summary).toBe("0 notas");
  });

  it("of evidence names the entities it is linked to and what cites it", async () => {
    const page = (await createEvidence(h.user, { kind: "webpage", title: "Perfil", investigationId: inv })).id;
    await linkEvidenceEntity(h.user, page, github);
    await cite(h.user, { evidenceId: page, targetType: "entity", targetId: gitlab });
    const link = (await addRelation(h.user, { sourceId: github, targetId: gitlab, type: "links_to" })).id;
    await cite(h.user, { evidenceId: page, targetType: "relation", targetId: link });
    const bio = (await addAttribute(h.user, { entityId: github, prop: "bio", value: "Dev" })).id;
    await cite(h.user, { evidenceId: page, targetType: "attribute", targetId: bio });
    const { out } = await call("get_evidence", { evidenceId: page, withText: false });
    expect(out.entities).toEqual([{ id: github, type: "account", name: "@ana (GitHub)" }]);
    // A relation goes by its source; an attribute by its value.
    expect(out.cited_by).toMatchObject([
      { type: "entity", id: gitlab, label: "@ana (GitLab)" },
      { type: "relation", id: link, label: "@ana (GitHub)" },
      { type: "attribute", id: bio, label: "Dev" },
    ]);
  });
});

describe("an empty search", () => {
  const empty = { query: " ", scope: "investigation" };

  it("lists the entities of the investigation, and only them", async () => {
    await createEntity(h.user, { type: "person", label: "Bia Lima" });
    const gone = (await createEntity(h.user, { type: "person", label: "Caio Reis", investigationId: inv })).entity.id;
    await deleteEntity({ ...h.user, reason: "teste" }, gone);

    const { summary, out } = await call("kb_search", empty);
    expect(summary).toBe("3 entidades");
    const rows = out as { kind: string; id: string; title: string; review_state: string }[];
    expect(rows.map((r) => r.title).sort()).toEqual(["@ana (GitHub)", "@ana (GitLab)", "Ana Souza"]);
    expect(rows.find((r) => r.id === ana)).toMatchObject({ kind: "entity", type: "person" });
  });

  it("says how many it left out", async () => {
    for (let i = 0; i < 50; i++) {
      await createEntity(h.user, { type: "person", label: `Pessoa ${i}`, investigationId: inv });
    }
    const runId = await h.run({ investigationId: inv }, calls([["kb_search", empty]]), says("Li."));
    const [row] = await listToolCalls(h.db, runId);
    expect(row!.output!.summary).toBe("53 entidades");
    expect(row!.output!.text).toContain("(mostrando 50 de 53)");
  });

  it("marks the run when an entity came from a machine", async () => {
    const quiet = await h.run({ investigationId: inv }, calls([["kb_search", empty]]), says("Li."));
    expect((await mustGetRun(h.db, quiet)).tainted).toBe(false);

    await h.run(
      { investigationId: inv },
      calls([["propose_entity", { type: "person", label: "Bia Lima" }]]),
      says("Propus."),
    );
    const runId = await h.run({ investigationId: inv }, calls([["kb_search", empty]]), says("Li."));
    expect((await mustGetRun(h.db, runId)).tainted).toBe(true);
  });

  it("needs the investigation", async () => {
    for (const [investigationId, scope] of [
      [inv, "all"],
      [null, "investigation"],
    ] as const) {
      const runId = await h.run({ investigationId }, calls([["kb_search", { query: "", scope }]]), says("Li."));
      const [row] = await listToolCalls(h.db, runId);
      expect(row).toMatchObject({ status: "error" });
      expect((await h.results(runId))[0].content).toContain("Escreva o que buscar");
    }
  });
});

describe("a proposed account", () => {
  it("is named with its platform in the line for people", async () => {
    const { summary } = await call("propose_entity", {
      type: "account",
      label: "@bia",
      platform: "github",
      handle: "bia",
    });
    expect(summary).toBe("Entidade proposta: @bia (GitHub)");
  });

  it("may carry the id the platform gives it, and is found by it", async () => {
    const first = await call("propose_entity", {
      type: "account",
      label: "Bia",
      platform: "github",
      platformId: "583231",
    });
    expect(first.summary).toBe("Entidade proposta: Bia (GitHub)");
    const again = await call("propose_entity", {
      type: "account",
      label: "@bia",
      platform: "GitHub",
      handle: "bia",
      platformId: "583231",
      idScheme: "ID",
    });
    expect(again.out).toMatchObject({ id: first.out.id, created: false });
  });

  it("refuses an account with neither handle nor id, or an id of no scheme", async () => {
    for (const input of [
      { type: "account", label: "Bia", platform: "github" },
      { type: "account", label: "Bia", platform: "github", platformId: "1", idScheme: "não é tipo" },
    ]) {
      const runId = await h.run({ investigationId: inv }, calls([["propose_entity", input]]), says("Li."));
      const [row] = await listToolCalls(h.db, runId);
      expect(row).toMatchObject({ status: "error" });
    }
  });
});
