import { beforeEach, describe, expect, it } from "vitest";
import { listToolCalls, mustGetRun } from "@/repo/agent";
import { getApproval, listRunApprovals } from "@/repo/approvals";
import { createEntity } from "@/repo/entities";
import { createEvidence } from "@/repo/evidence";
import { createInvestigation } from "@/repo/investigations";
import { addSignal, decideMatch, type MatchJudgement } from "@/repo/matches";
import { calls, Harness, says, type Turn } from "./testing";

let h: Harness;
let inv: string;
let ana: string;
let bia: string;
let page: string;

const person = async (label: string, investigationId = inv) =>
  (await createEntity(h.user, { type: "person", label, investigationId })).entity.id;

beforeEach(async () => {
  h = new Harness();
  inv = (await createInvestigation(h.user, { title: "Caso" })).id;
  ana = await person("Ana Souza");
  bia = await person("Bia Lima");
  page = (await createEvidence(h.user, { kind: "webpage", title: "Perfil", investigationId: inv })).id;
});

const resolve = (...turns: Turn[]) =>
  h.run({ task: "resolve_identities", investigationId: inv, prompt: "Compare" }, ...turns);

const photo = { kind: "other", strength: "medium", detail: "Mesma foto de perfil", evidenceId: null as string | null };
const propose = (over: Record<string, unknown> = {}): [string, unknown] => {
  const input = { aId: ana, bId: bia, rationale: "Parecem a mesma pessoa", against: [] };
  return ["propose_match", { ...input, for: [{ ...photo, evidenceId: page }], ...over }];
};
const askMerge = (over: Record<string, unknown> = {}): [string, unknown] => [
  "request_merge",
  { aId: ana, bId: bia, tier: "probable", reason: "Mesma foto, vista na evidência", ...over },
];

async function outputs(runId: string) {
  return (await listToolCalls(h.db, runId)).map((c) => ({ status: c.status, text: c.output?.text ?? "" }));
}
const judgements = () => h.db.select<MatchJudgement>("SELECT * FROM match_judgement WHERE deleted_at IS NULL");
const signals = () => h.db.select<{ signal: string; weight: number; evidence_id: string | null }>(
  "SELECT signal, weight, evidence_id FROM match_signal ORDER BY weight DESC",
);
const canonical = async () =>
  (await h.db.select<{ canonical_id: string | null }>("SELECT canonical_id FROM entity WHERE id IN (?, ?)", [ana, bia]))
    .map((r) => r.canonical_id);
const oldest = async (...ids: string[]) =>
  (
    await h.db.select<{ label: string }>(
      `SELECT label FROM entity WHERE id IN (${ids.map(() => "?").join(", ")}) ORDER BY created_at, id LIMIT 1`,
      ids,
    )
  )[0]!.label;

/** A run that proposed the pair and asked for the merge, waiting for the person. */
async function asked(over: Record<string, unknown> = {}) {
  const runId = await resolve(calls([propose()]), calls([askMerge(over)]));
  const [approval] = await listRunApprovals(h.db, runId);
  return { runId, approval: approval! };
}

describe("propose_match", () => {
  it("puts the pair up for the person as agent:<run>, with what speaks for and against", async () => {
    const against = [{ kind: "other", strength: "weak", detail: "Cidades diferentes", evidenceId: null }];
    const runId = await resolve(calls([propose({ against })]), says("Pronto."));
    const [out] = await outputs(runId);
    expect(out).toMatchObject({ status: "ok" });
    expect(JSON.parse(out!.text)).toMatchObject({ created: true, judgement: "pending", tiers: ["possible"] });

    const [row] = await judgements();
    expect(row).toMatchObject({
      judgement: "pending",
      proposed_by: `agent:${runId}`,
      decided_by: null,
      investigation_id: inv,
      rationale: "Parecem a mesma pessoa",
    });
    expect(await signals()).toEqual([
      { signal: "manual", weight: 4, evidence_id: page },
      { signal: "manual", weight: -1, evidence_id: null },
    ]);
    const [audit] = await h.db.select<{ actor: string }>("SELECT actor FROM audit_log WHERE tbl = 'match_judgement'");
    expect(audit).toMatchObject({ actor: `agent:${runId}` });
    expect(await canonical()).toEqual([null, null]);
  });

  it("says which tiers the signals allow", async () => {
    const runId = await resolve(calls([propose()]), says("Pronto."));
    const [out] = await outputs(runId);
    expect(JSON.parse(out!.text)).toMatchObject({ probability: 0.941, tiers: ["probable", "possible"] });
  });

  it("counts a username as weak whatever it is told, and takes nothing strong", async () => {
    const username = { kind: "username", strength: "medium", detail: "Mesmo @anasouza", evidenceId: null };
    const runId = await resolve(
      calls([propose({ for: [{ ...photo, strength: "strong" }] })]),
      calls([propose({ for: [username] })]),
      says("Pronto."),
    );
    expect((await outputs(runId)).map((o) => o.status)).toEqual(["error", "ok"]);
    expect(await signals()).toEqual([{ signal: "manual", weight: 1, evidence_id: null }]);
  });

  it("decides nothing and takes no say over the decision", async () => {
    const runId = await resolve(
      calls([propose({ judgement: "positive" })]),
      calls([propose({ decided_by: "user" })]),
      calls([propose({ actor: "user" })]),
      calls([propose({ for: [] })]),
      says("Pronto."),
    );
    expect((await outputs(runId)).map((o) => o.status)).toEqual(["error", "error", "error", "error"]);
    expect(await judgements()).toEqual([]);
  });

  it("refuses records and evidence outside the investigation, and pairs a person decided", async () => {
    const other = (await createInvestigation(h.user, { title: "Outro" })).id;
    const stranger = await person("Cris", other);
    const far = (await createEvidence(h.user, { kind: "webpage", title: "Longe", investigationId: other })).id;
    const decided: Turn = async (req, onEvent) => {
      await decideMatch(h.user, { aId: ana, bId: bia, judgement: "negative" });
      return calls([propose()])(req, onEvent);
    };
    const runId = await resolve(
      calls([propose({ bId: stranger })]),
      calls([propose({ for: [{ ...photo, evidenceId: far }] })]),
      decided,
      says("Pronto."),
    );
    const out = await outputs(runId);
    expect(out.map((o) => o.status)).toEqual(["error", "error", "error"]);
    expect(out[0]!.text).toContain("não é desta investigação");
    expect(out[1]!.text).toContain("não é desta investigação");
    expect(out[2]!.text).toContain("Identidades diferentes");
    expect(await judgements()).toMatchObject([{ judgement: "negative", proposed_by: "user" }]);
  });

  it("leaves a pair that is already up for decision as it is", async () => {
    const runId = await resolve(calls([propose()]), calls([propose({ rationale: "De novo" })]), says("Pronto."));
    const [, again] = await outputs(runId);
    expect(JSON.parse(again!.text)).toMatchObject({ created: false, judgement: "pending" });
    expect(await judgements()).toHaveLength(1);
    expect(await signals()).toHaveLength(1);
  });

  it("is not offered to other tasks", async () => {
    const runId = await h.run({ investigationId: inv }, calls([propose(), askMerge()]), says("Pronto."));
    expect((await outputs(runId)).map((o) => o.status)).toEqual(["denied", "denied"]);
  });

  it("works only inside an investigation", async () => {
    await expect(h.runner.start({ task: "resolve_identities", investigationId: null, prompt: "x" })).rejects.toThrow(
      "dentro de uma investigação",
    );
  });
});

describe("request_merge", () => {
  it("shows what joins what, with the evidence, and changes nothing until the person decides", async () => {
    const { runId, approval } = await asked();
    expect((await mustGetRun(h.db, runId)).status).toBe("waiting_approval");
    const root = await oldest(ana, bia);
    expect(approval).toMatchObject({
      kind: "merge",
      title: "Unir duas identidades",
      status: "pending",
      payload: {
        tool: "request_merge",
        critical: true,
        diff: {
          before: { Situação: "A decidir", Sinais: "1 a favor, 0 contra", Probabilidade: "94%" },
          after: { Situação: "Mesma identidade (Provável)", "Responde pelo grupo": root },
        },
        merge: {
          root,
          alsoJoins: [],
          tier: "probable",
          for: [
            {
              signal: "manual",
              strength: "medium",
              detail: "Mesma foto de perfil",
              evidenceId: page,
              reported_by: `agent:${runId}`,
            },
          ],
          against: [],
          evidence: [{ id: page, title: "Perfil" }],
          proposedBy: `agent:${runId}`,
        },
      },
    });
    const card = approval.payload.merge!;
    expect([card.a, card.b].sort()).toEqual(["Ana Souza", "Bia Lima"]);
    expect(await judgements()).toMatchObject([{ judgement: "pending", decided_by: null }]);
    expect(await canonical()).toEqual([null, null]);
    expect(h.dialogs).toEqual([]);
  });

  it("asks again in the native dialog and merges as the person, citing the approval", async () => {
    const { runId, approval } = await asked();
    h.provider.add(says("Pronto."));
    expect(await h.runner.decide(approval.id, { status: "approved" })).toBe(true);
    await h.runner.wait(runId);

    expect(h.dialogs[0]!.title).toBe("Unir duas identidades");
    expect(h.dialogs[0]!.message).toContain("Situação: Mesma identidade (Provável)");
    expect(h.dialogs[0]!.message).not.toContain("vista na evidência");
    const [row] = await judgements();
    expect(row).toMatchObject({ judgement: "positive", tier: "probable", decided_by: "user" });
    expect(row!.rationale).toContain(`aprovação ${approval.id}`);
    const [root] = await h.db.select<{ id: string }>(
      "SELECT id FROM entity WHERE id IN (?, ?) ORDER BY created_at, id",
      [ana, bia],
    );
    expect(await canonical()).toEqual([root!.id, root!.id]);
    const audit = await h.db.select<{ actor: string; reason: string }>(
      "SELECT actor, reason FROM audit_log WHERE tbl = 'match_judgement' AND action = 'merge'",
    );
    expect(audit).toEqual([{ actor: "user", reason: `aprovação ${approval.id}` }]);
    expect((await h.results(runId))[0]).toMatchObject({ isError: false, content: "feito" });
    expect((await getApproval(h.db, approval.id))?.status).toBe("approved");
  });

  it("lets the person lower the tier, and nothing else", async () => {
    const { runId, approval } = await asked();
    const input = approval.payload.input as Record<string, unknown>;
    await expect(
      h.runner.decide(approval.id, { status: "approved", editedInput: { ...input, bId: ana } }),
    ).rejects.toThrow("não pode ser editado");
    h.provider.add(says("Pronto."));
    await h.runner.decide(approval.id, { status: "approved", editedInput: { ...input, tier: "possible" } });
    await h.runner.wait(runId);
    expect(h.dialogs[0]!.message).toContain("Mesma identidade (Possível)");
    expect(await judgements()).toMatchObject([{ judgement: "positive", tier: "possible", decided_by: "user" }]);
  });

  it("does nothing on a no, in the panel or in the native dialog", async () => {
    const { runId, approval } = await asked();
    h.answer = false;
    expect(await h.runner.decide(approval.id, { status: "approved" })).toBe(false);
    expect((await getApproval(h.db, approval.id))?.status).toBe("pending");
    h.provider.add(says("Entendi."));
    await h.runner.decide(approval.id, { status: "rejected", note: "Não são a mesma." });
    await h.runner.wait(runId);
    expect(await judgements()).toMatchObject([{ judgement: "pending", decided_by: null }]);
    expect(await canonical()).toEqual([null, null]);
  });

  it("refuses when the pair changed after the request", async () => {
    const { runId, approval } = await asked();
    await addSignal(h.user, { aId: ana, bId: bia }, { direction: "for", strength: "weak", detail: "Mesmo sobrenome" });
    h.provider.add(says("Entendi."));
    await h.runner.decide(approval.id, { status: "approved" });
    await h.runner.wait(runId);
    expect((await h.results(runId))[0]).toMatchObject({
      isError: true,
      content: "O registro mudou depois do pedido. Nada foi feito.",
    });
    expect(await judgements()).toMatchObject([{ judgement: "pending", decided_by: null }]);
  });

  it("refuses when a person decided the pair in between", async () => {
    const { runId, approval } = await asked();
    await decideMatch(h.user, { aId: ana, bId: bia, judgement: "negative" });
    h.provider.add(says("Entendi."));
    await h.runner.decide(approval.id, { status: "approved" });
    await h.runner.wait(runId);
    expect((await h.results(runId))[0]).toMatchObject({ isError: true });
    expect(await judgements()).toMatchObject([{ judgement: "negative", decided_by: "user" }]);
    expect(await canonical()).toEqual([null, null]);
  });

  it("asks only for what the signals allow", async () => {
    const username = { kind: "username", strength: "weak", detail: "Mesmo @anasouza", evidenceId: null };
    const runId = await resolve(
      calls([askMerge({ tier: "possible" })]),
      calls([propose({ for: [username] })]),
      calls([askMerge()]),
      calls([askMerge({ tier: "verified" })]),
      says("Pronto."),
    );
    const out = await outputs(runId);
    expect(out.map((o) => o.status)).toEqual(["error", "ok", "error", "error"]);
    expect(out[0]!.text).toContain("propose_match");
    expect(out[2]!.text).toContain("não permitem Provável");
    expect(await listRunApprovals(h.db, runId)).toEqual([]);
  });

  it("names who comes along and refuses a merge against a person's decision, naming nobody", async () => {
    const other = (await createInvestigation(h.user, { title: "Outro" })).id;
    const cris = await person("Cris Segredo", other);
    await decideMatch(h.user, { aId: ana, bId: cris, judgement: "positive", tier: "possible", rationale: "Confirmei" });
    const { approval } = await asked({ tier: "possible" });
    expect(approval.payload.merge).toMatchObject({ alsoJoins: ["Cris Segredo"], root: await oldest(ana, bia, cris) });

    await decideMatch(h.user, { aId: bia, bId: cris, judgement: "negative" });
    const runId = await resolve(calls([askMerge({ tier: "possible" })]), says("Pronto."));
    const [out] = await outputs(runId);
    expect(out).toMatchObject({ status: "error" });
    expect(out!.text).toContain("já decidiu que são diferentes");
    expect(out!.text).not.toContain("Cris");
  });

  it("names accounts with their platform, on the card and in what is compared", async () => {
    const account = async (platform: string, investigationId = inv) =>
      (
        await createEntity(h.user, {
          type: "account",
          label: "@ana",
          data: { platform, handle: "ana" },
          investigationId,
        })
      ).entity.id;
    const github = await account("github");
    const gitlab = await account("gitlab");
    const x = await account("x", (await createInvestigation(h.user, { title: "Outro" })).id);
    await decideMatch(h.user, { aId: github, bId: x, judgement: "positive", tier: "possible", rationale: "Confirmei" });
    const pair = { aId: github, bId: gitlab };
    const runId = await resolve(calls([propose(pair)]), calls([askMerge({ ...pair, tier: "possible" })]));
    const [approval] = await listRunApprovals(h.db, runId);
    const name = { [github]: "@ana (GitHub)", [gitlab]: "@ana (GitLab)", [x]: "@ana (X)" };
    const [root] = await h.db.select<{ id: string }>(
      "SELECT id FROM entity WHERE id IN (?, ?, ?) ORDER BY created_at, id LIMIT 1",
      [github, gitlab, x],
    );

    const card = approval!.payload.merge!;
    expect([card.a, card.b].sort()).toEqual(["@ana (GitHub)", "@ana (GitLab)"]);
    expect(card).toMatchObject({ root: name[root!.id], alsoJoins: ["@ana (X)"] });
    const { before, after } = approval!.payload.diff as Record<string, Record<string, string>>;
    expect([before!["Registro A"], before!["Registro B"]].sort()).toEqual(["@ana (GitHub)", "@ana (GitLab)"]);
    expect(before!["Já agrupados com eles"]).toBe("@ana (X)");
    expect(after!["Responde pelo grupo"]).toBe(name[root!.id]);
  });

  it("refuses records outside the investigation", async () => {
    const other = (await createInvestigation(h.user, { title: "Outro" })).id;
    const stranger = await person("Cris", other);
    const runId = await resolve(calls([askMerge({ bId: stranger, tier: "possible" })]), says("Pronto."));
    expect((await outputs(runId))[0]).toMatchObject({ status: "error" });
    expect(await listRunApprovals(h.db, runId)).toEqual([]);
  });
});
