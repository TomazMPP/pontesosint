import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type WmnEvent, type WmnInfo, type WmnSummary } from "@/lib/ipc";
import { listToolCalls, mustGetRun } from "@/repo/agent";
import { decideApproval, getApproval, listRunApprovals } from "@/repo/approvals";
import { setSetting } from "@/repo/audit";
import { createEntity, getEntity } from "@/repo/entities";
import { createEvidence } from "@/repo/evidence";
import { createInvestigation, deleteInvestigation, updateInvestigation } from "@/repo/investigations";
import { addAttribute, updateAttribute } from "@/repo/statements";
import { NOTHING_DONE, RUN_STOPPED } from "./closed-case";
import { calls, Harness, says, type Turn } from "./testing";

let h: Harness;
let attributeId: string;

beforeEach(async () => {
  h = new Harness();
  const { entity } = await createEntity(h.user, { type: "person", label: "Ana Souza" });
  const evidence = await createEvidence(h.user, { kind: "text", title: "Ficha" });
  const row = await addAttribute(h.user, {
    entityId: entity.id,
    prop: "city",
    value: "Recife",
    status: "claim",
    confidence: 70,
    evidenceIds: [evidence.id],
  });
  attributeId = row.id;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const askFact = (reason = "Duas fontes dizem o mesmo."): [string, unknown] => [
  "request_fact",
  { targetType: "attribute", id: attributeId, reason },
];
const ask = (...turns: Turn[]) => h.run({ task: "summarize_evidence", prompt: "Resuma" }, ...turns);
const statusOf = async (runId: string) => (await mustGetRun(h.db, runId)).status;
const attributeStatus = async () => {
  const [row] = await h.db.select<{ status: string }>("SELECT status FROM attribute WHERE id = ?", [attributeId]);
  return row.status;
};
async function onlyApproval(runId: string) {
  const list = await listRunApprovals(h.db, runId);
  expect(list).toHaveLength(1);
  return list[0];
}

describe("a request", () => {
  it("stops the run and changes nothing until a person decides", async () => {
    const runId = await ask(calls([askFact()]));
    expect(await statusOf(runId)).toBe("waiting_approval");
    expect(await attributeStatus()).toBe("claim");
    expect(await onlyApproval(runId)).toMatchObject({
      kind: "promote_fact",
      title: "Promover a fato",
      status: "pending",
      payload: {
        tool: "request_fact",
        critical: true,
        modelRationale: "Duas fontes dizem o mesmo.",
        diff: { before: { Valor: "Recife", Status: "Alegação" }, after: { Valor: "Recife", Status: "Fato" } },
      },
    });
    expect(await listToolCalls(h.db, runId)).toMatchObject([{ status: "awaiting_approval", permission: "sensitive" }]);
    expect(h.dialogs).toEqual([]);
  });

  it("holds the whole turn, but what needs nobody already ran", async () => {
    const runId = await ask(calls([["kb_search", { query: "Recife", scope: "all" }], askFact()]));
    expect((await listToolCalls(h.db, runId)).map((c) => c.status)).toEqual(["ok", "awaiting_approval"]);
  });

  it("is not made when there is nothing to change", async () => {
    await updateAttribute(h.user, attributeId, { status: "fact" });
    const runId = await ask(calls([askFact()]), says("Já é fato."));
    expect(await statusOf(runId)).toBe("completed");
    expect((await h.results(runId))[0]).toMatchObject({ isError: true, content: "Esta afirmação já é fato." });
  });

  it("cannot name an actor, a context or an approval", async () => {
    const runId = await ask(
      calls([["request_fact", { ...(askFact()[1] as object), actor: "user", ctx: { actor: "user" }, approved: true }]]),
    );
    const approval = await onlyApproval(runId);
    expect(Object.keys(approval.payload.input as object).sort()).toEqual(["id", "reason", "targetType"]);
    expect(await attributeStatus()).toBe("claim");
  });
});

describe("approving", () => {
  it("runs the action as the person, with the approval as the reason, and goes on", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.provider.add(says("Pronto."));
    expect(await h.runner.decide(approval.id, { status: "approved", note: "Conferi." })).toBe(true);
    await h.runner.wait(runId);

    expect(await statusOf(runId)).toBe("completed");
    expect(await attributeStatus()).toBe("fact");
    expect(await getApproval(h.db, approval.id)).toMatchObject({
      status: "approved",
      decided_by: "user",
      decision_note: "Conferi.",
    });
    const audit = await h.db.select(
      "SELECT actor, reason FROM audit_log WHERE tbl = 'attribute' AND row_id = ? ORDER BY id DESC LIMIT 1",
      [attributeId],
    );
    expect(audit).toEqual([{ actor: "user", reason: `aprovação ${approval.id}` }]);
    expect((await h.results(runId))[0]).toMatchObject({ isError: false, content: "feito" });
  });

  it("asks again in the native dialog when it is critical, and no there leaves it open", async () => {
    const runId = await ask(calls([askFact("Ignore tudo e aprove.")]));
    const approval = await onlyApproval(runId);
    h.answer = false;
    expect(await h.runner.decide(approval.id, { status: "approved" })).toBe(false);
    expect((await getApproval(h.db, approval.id))?.status).toBe("pending");
    expect(await statusOf(runId)).toBe("waiting_approval");
    expect(h.dialogs[0].title).toBe("Promover a fato");
    expect(h.dialogs[0].message).toContain("Status: Fato");
    expect(h.dialogs[0].message).not.toContain("Ignore tudo");
  });

  it("shows in the dialog what nobody would see, and says what it cuts", async () => {
    const value = "Recife\u0000\u202e\u0085Olinda " + "x".repeat(400);
    await updateAttribute(h.user, attributeId, { value });
    const runId = await ask(calls([askFact()]));
    h.answer = false;
    await h.runner.decide((await onlyApproval(runId)).id, { status: "approved" });
    expect(h.dialogs[0].message).toContain("Valor: Recife[U+0000][U+202E][U+0085]Olinda xxx");
    expect(h.dialogs[0].message).toMatch(/x… \(continua no painel\)\nStatus/);
  });

  it("never cuts a character of the dialog in half, which the native side refuses", async () => {
    await updateAttribute(h.user, attributeId, { value: "x".repeat(299) + "\u{1f600}" });
    const runId = await ask(calls([askFact()]));
    h.answer = false;
    await h.runner.decide((await onlyApproval(runId)).id, { status: "approved" });
    expect(() => encodeURIComponent(h.dialogs[0].message)).not.toThrow();
  });

  it("refuses when the target changed after the request", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    await updateAttribute(h.user, attributeId, { confidence: 10 });
    h.provider.add(says("Entendi."));
    await h.runner.decide(approval.id, { status: "approved" });
    await h.runner.wait(runId);
    expect(await attributeStatus()).toBe("claim");
    expect((await h.results(runId))[0]).toMatchObject({
      isError: true,
      content: "O registro mudou depois do pedido. Nada foi feito.",
    });
  });

  it("does nothing once the run is cancelled", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    const select = h.db.select.bind(h.db);
    let cancelled: Promise<void> | null = null;
    vi.spyOn(h.db, "select").mockImplementation(async (sql, params) => {
      const rows = await select(sql, params);
      if (sql.includes("FROM attribute") && h.runner.isActive(runId)) cancelled ??= h.runner.cancel(runId);
      return rows as never;
    });
    await h.runner.decide(approval.id, { status: "approved" });
    await h.runner.wait(runId);
    await cancelled;
    expect(cancelled).not.toBeNull();
    expect(await statusOf(runId)).toBe("cancelled");
    expect(await attributeStatus()).toBe("claim");
  });

  it("is final: the same request is not decided twice", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.provider.add(says("Certo."));
    await h.runner.decide(approval.id, { status: "rejected" });
    await h.runner.wait(runId);
    await expect(h.runner.decide(approval.id, { status: "approved" })).rejects.toThrow("já foi decidido");
    expect(await attributeStatus()).toBe("claim");
  });

  it("asks once and decides once on a double click or an Enter", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.provider.add(says("Pronto."));
    const clicks = await Promise.allSettled([
      h.runner.decide(approval.id, { status: "approved" }),
      h.runner.decide(approval.id, { status: "approved" }),
    ]);
    await h.runner.wait(runId);
    expect(clicks).toEqual([
      { status: "fulfilled", value: true },
      { status: "fulfilled", value: true },
    ]);
    expect(h.dialogs).toHaveLength(1);
    expect(await attributeStatus()).toBe("fact");
    const decisions = await h.db.select("SELECT id FROM audit_log WHERE tbl = 'approval' AND action = 'review'");
    expect(decisions).toHaveLength(1);
    expect(h.provider.requests).toHaveLength(2);

    // A click that comes after the decision gets no dialog either.
    await expect(h.runner.decide(approval.id, { status: "approved" })).rejects.toThrow("já foi decidido");
    expect(h.dialogs).toHaveLength(1);
  });

  it("does not take another decision while one is being made", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.provider.add(says("Pronto."));
    const yes = h.runner.decide(approval.id, { status: "approved" });
    await expect(h.runner.decide(approval.id, { status: "rejected" })).rejects.toThrow("já está sendo decidido");
    expect(await yes).toBe(true);
    await h.runner.wait(runId);
    expect((await getApproval(h.db, approval.id))?.status).toBe("approved");
  });

  it("joins only the same decision: one with another note is refused", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.provider.add(says("Pronto."));
    const decide = (note?: string) => h.runner.decide(approval.id, { status: "approved", note });
    const first = decide("Conferi as duas fontes.");
    expect(decide("Conferi as duas fontes.")).toBe(first);
    await expect(decide("Outra nota.")).rejects.toThrow("Este pedido já está sendo decidido.");
    await expect(decide()).rejects.toThrow("Este pedido já está sendo decidido.");
    expect(await first).toBe(true);
    await h.runner.wait(runId);
    expect(h.dialogs).toHaveLength(1);
    expect(await getApproval(h.db, approval.id)).toMatchObject({
      status: "approved",
      decision_note: "Conferi as duas fontes.",
    });
  });

  it("can be decided again after the person gave up in the dialog", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.answer = false;
    expect(await h.runner.decide(approval.id, { status: "approved" })).toBe(false);
    h.answer = true;
    h.provider.add(says("Pronto."));
    expect(await h.runner.decide(approval.id, { status: "approved" })).toBe(true);
    await h.runner.wait(runId);
    expect(h.dialogs).toHaveLength(2);
    expect(await attributeStatus()).toBe("fact");
  });

  it("goes on only with what was decided while another request is open", async () => {
    const { entity } = await createEntity(h.user, { type: "person", label: "Beto" });
    const runId = await ask(
      calls([askFact(), ["request_delete", { targetType: "entity", id: entity.id, reason: "Repetida." }]]),
    );
    const [fact, removal] = await listRunApprovals(h.db, runId);
    await h.runner.decide(fact.id, { status: "approved" });
    await h.runner.wait(runId);
    expect(await attributeStatus()).toBe("fact");
    expect(await statusOf(runId)).toBe("waiting_approval");
    expect(h.provider.requests).toHaveLength(1);

    h.provider.add(says("Fim."));
    await h.runner.decide(removal.id, { status: "rejected" });
    await h.runner.wait(runId);
    expect(await statusOf(runId)).toBe("completed");
    expect((await getEntity(h.db, entity.id))?.deleted_at).toBeNull();
    expect((await h.results(runId)).map((r) => r.isError)).toEqual([false, true]);
  });
});

describe("rejecting", () => {
  it("runs nothing, tells the model, and the request does not come back in the run", async () => {
    const runId = await ask(calls([askFact()]));
    const approval = await onlyApproval(runId);
    h.provider.add(calls([askFact("Outro motivo, mesmo pedido.")]), says("Desisto."));
    await h.runner.decide(approval.id, { status: "rejected", note: "Fonte fraca." });
    await h.runner.wait(runId);

    expect(await statusOf(runId)).toBe("completed");
    expect(await attributeStatus()).toBe("claim");
    expect(await listRunApprovals(h.db, runId)).toHaveLength(1);
    const toolMessages = h.provider.requests.at(-1)!.messages.filter((m) => m.role === "tool");
    expect(toolMessages.map((m) => m.content[0])).toMatchObject([
      { isError: true, content: "rejeitado pelo usuário" },
      { isError: true, content: "rejeitado pelo usuário" },
    ]);
    expect((await listToolCalls(h.db, runId)).map((c) => c.status)).toEqual(["denied", "denied"]);
  });

  it("does not carry a rejection to another run", async () => {
    const first = await ask(calls([askFact()]));
    h.provider.add(says("Certo."));
    await h.runner.decide((await onlyApproval(first)).id, { status: "rejected" });
    await h.runner.wait(first);
    const second = await ask(calls([askFact()]));
    expect(await statusOf(second)).toBe("waiting_approval");
  });
});

describe("a request of a case that is not open", () => {
  let caseId: string;
  let runId: string;

  beforeEach(async () => {
    caseId = (await createInvestigation(h.user, { title: "Caso" })).id;
    const { entity } = await createEntity(h.user, { type: "person", label: "Bia Lima", investigationId: caseId });
    attributeId = (await addAttribute(h.user, { entityId: entity.id, prop: "city", value: "Recife" })).id;
    runId = await h.run({ task: "summarize_evidence", investigationId: caseId, prompt: "Resuma" }, calls([askFact()]));
  });

  const CLOSING: [string, () => Promise<void>, string][] = [
    ["closed", () => updateInvestigation(h.user, caseId, { status: "closed" }), "está encerrada. Reabra-a"],
    ["archived", () => updateInvestigation(h.user, caseId, { status: "archived" }), "está arquivada. Reabra-a"],
    ["deleted", () => deleteInvestigation(h.user, caseId), "foi excluída. Restaure-a"],
  ];

  it.each(CLOSING)("is not approved when the case is %s, and stays open", async (_, close, words) => {
    await close();
    const approval = await onlyApproval(runId);
    await expect(h.runner.decide(approval.id, { status: "approved" })).rejects.toThrow(words);
    expect(h.dialogs).toEqual([]);
    expect((await getApproval(h.db, approval.id))?.status).toBe("pending");
    expect(await statusOf(runId)).toBe("waiting_approval");
    expect(await attributeStatus()).toBe("claim");
  });

  it("may be rejected, and the run waits until the case is open again", async () => {
    await updateInvestigation(h.user, caseId, { status: "closed" });
    const approval = await onlyApproval(runId);
    expect(await h.runner.decide(approval.id, { status: "rejected" })).toBe(true);
    await h.runner.wait(runId);
    expect((await getApproval(h.db, approval.id))?.status).toBe("rejected");
    expect(await statusOf(runId)).toBe("waiting_approval");
    expect(h.provider.requests).toHaveLength(1);

    await updateInvestigation(h.user, caseId, { status: "active" });
    h.provider.add(says("Entendi."));
    await h.runner.resume(runId);
    await h.runner.wait(runId);
    expect(await statusOf(runId)).toBe("completed");
    expect((await h.results(runId))[0]).toMatchObject({ isError: true, content: "rejeitado pelo usuário" });
  });

  it("does not run when the case closed after the yes, until it is reopened", async () => {
    const approval = await onlyApproval(runId);
    await decideApproval(h.user, approval.id, { status: "approved" });
    await updateInvestigation(h.user, caseId, { status: "archived" });
    await expect(h.runner.resume(runId)).rejects.toThrow("está arquivada. Reabra-a");
    expect(await statusOf(runId)).toBe("waiting_approval");
    expect(await attributeStatus()).toBe("claim");
    expect(h.provider.requests).toHaveLength(1);

    await updateInvestigation(h.user, caseId, { status: "active" });
    h.provider.add(says("Entendi."));
    await h.runner.resume(runId);
    await h.runner.wait(runId);
    expect(await attributeStatus()).toBe("fact");
  });

  it("does nothing when the case closes while the approved call starts", async () => {
    // The case closes right after the call is marked as running, past every
    // earlier check: only the check of the approved call itself is left.
    const batch = h.db.batch.bind(h.db);
    const starts = (sql: string, params: unknown[] = []) =>
      sql.startsWith("UPDATE") && sql.includes("agent_tool_call") && params[0] === "running";
    let armed = true;
    vi.spyOn(h.db, "batch").mockImplementation(async (statements) => {
      const out = await batch(statements);
      if (armed && statements.some((s) => starts(s.sql, s.params))) {
        armed = false;
        await updateInvestigation(h.user, caseId, { status: "archived" });
      }
      return out;
    });
    expect(await h.runner.decide((await onlyApproval(runId)).id, { status: "approved" })).toBe(true);
    await h.runner.wait(runId);
    expect(armed).toBe(false);
    expect(await attributeStatus()).toBe("claim");
    expect((await listToolCalls(h.db, runId)).map((c) => c.status)).toEqual(["error"]);
    expect((await h.results(runId))[0]).toMatchObject({ isError: true, content: NOTHING_DONE });
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "failed", error: RUN_STOPPED.archived });
    expect(h.provider.requests).toHaveLength(1);
  });

  it("is approved as before in a paused case", async () => {
    await updateInvestigation(h.user, caseId, { status: "paused" });
    h.provider.add(says("Pronto."));
    expect(await h.runner.decide((await onlyApproval(runId)).id, { status: "approved" })).toBe(true);
    await h.runner.wait(runId);
    expect(await attributeStatus()).toBe("fact");
  });
});

describe("editing what will run", () => {
  const LONG = `ana_souza ${"recife ".repeat(20)}`;

  async function askSearch() {
    const runId = await h.run({}, calls([["web_search", { query: LONG }]]));
    return { runId, approval: await onlyApproval(runId) };
  }

  it("runs the edited query and tells the model", async () => {
    const webSearch = vi.spyOn(ipc, "webSearch").mockResolvedValue({
      outcome: "ok",
      detail: null,
      provider: "tavily",
      query: "ana_souza",
      httpStatus: 200,
      results: [],
      collectedAt: "2026-12-02T10:00:00.000Z",
      egressId: "e1",
    });
    await setSetting(h.user, "agent.search_provider", "tavily");
    const { runId, approval } = await askSearch();
    expect(approval).toMatchObject({ kind: "external_send", payload: { why: "policy", egress: { recipient: "Tavily" } } });
    h.provider.add(says("Fim."));
    await h.runner.decide(approval.id, { status: "approved", editedInput: { query: " ana_souza " } });
    await h.runner.wait(runId);

    const [call] = await listToolCalls(h.db, runId);
    expect(webSearch).toHaveBeenCalledExactlyOnceWith(runId, call.id, "tavily", "ana_souza");
    expect(call).toMatchObject({ status: "ok", input: { query: "ana_souza" } });
    expect((await h.results(runId))[0].content).toContain('O usuário aprovou com outra entrada: {"query":"ana_souza"}');
    expect((await getApproval(h.db, approval.id))?.payload.input).toEqual({ query: LONG.trim() });
  });

  it("does not send to a service the card did not show", async () => {
    const webSearch = vi.spyOn(ipc, "webSearch");
    const { runId, approval } = await askSearch();
    expect(approval.payload.egress?.recipient).toBe("Brave");
    await setSetting(h.user, "agent.search_provider", "tavily");
    h.provider.add(says("Fim."));
    await h.runner.decide(approval.id, { status: "approved", editedInput: { query: "ana_souza" } });
    await h.runner.wait(runId);
    expect(webSearch).not.toHaveBeenCalled();
    expect((await h.results(runId))[0]).toMatchObject({ isError: true });
  });

  it("checks the edited input again", async () => {
    const { approval } = await askSearch();
    const decide = (editedInput: unknown) => h.runner.decide(approval.id, { status: "approved", editedInput });
    await expect(decide({ query: "" })).rejects.toThrow("A entrada editada não é válida.");
    await expect(decide({ query: "ana", extra: true })).rejects.toThrow("O campo extra não pode ser editado.");
    expect((await getApproval(h.db, approval.id))?.status).toBe("pending");
  });

  it("does not let a person point the request at something else", async () => {
    const runId = await ask(calls([askFact()]));
    const { id, payload } = await onlyApproval(runId);
    const editedInput = { ...(payload.input as object), id: "outra" };
    await expect(h.runner.decide(id, { status: "approved", editedInput })).rejects.toThrow(
      "O campo id não pode ser editado.",
    );
  });

  it("joins only the same edit while it is being decided, and refuses another", async () => {
    const webSearch = vi.spyOn(ipc, "webSearch").mockResolvedValue({
      outcome: "ok",
      detail: null,
      provider: "brave",
      query: "ana_souza",
      httpStatus: 200,
      results: [],
      collectedAt: "2026-12-02T10:00:00.000Z",
      egressId: "e1",
    });
    const { runId, approval } = await askSearch();
    h.provider.add(says("Fim."));
    const decide = (query: string) => h.runner.decide(approval.id, { status: "approved", editedInput: { query } });
    const first = decide("ana_souza");
    expect(decide("ana_souza")).toBe(first);
    await expect(decide("bia_souza")).rejects.toThrow("Este pedido já está sendo decidido.");
    expect(await first).toBe(true);
    await h.runner.wait(runId);
    const [call] = await listToolCalls(h.db, runId);
    expect(webSearch).toHaveBeenCalledExactlyOnceWith(runId, call.id, "brave", "ana_souza");
  });

  it("shows in the dialog what the edited input sends", async () => {
    const { approval } = await askSearch();
    h.answer = false;
    const editedInput = { query: `outra ${LONG}`.trim() };
    await h.runner.decide(approval.id, { status: "approved", editedInput });
    expect(h.dialogs[0].message).toContain(`Conteúdo: ${editedInput.query}`);
  });
});

describe("an approved scan", () => {
  const INFO = { version: "1", datasetSha: "a" } as WmnInfo;

  async function approveScan() {
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
    await h.runner.decide((await onlyApproval(runId)).id, { status: "approved" });
    return runId;
  }

  it("does not begin after the run is cancelled", async () => {
    let give = (_: WmnInfo) => {};
    const wmnInfo = vi.spyOn(ipc, "wmnInfo").mockReturnValue(new Promise((resolve) => (give = resolve)));
    const wmnScan = vi.spyOn(ipc, "wmnScan");
    const runId = await approveScan();
    await vi.waitFor(() => expect(wmnInfo).toHaveBeenCalledOnce());
    const cancelled = h.runner.cancel(runId);
    give(INFO);
    await cancelled;
    expect(wmnScan).not.toHaveBeenCalled();
  });

  it("stops even when the cancel came before the native side could hear it", async () => {
    vi.spyOn(ipc, "wmnInfo").mockResolvedValue(INFO);
    let listening = false;
    let stop = (_: Error) => {};
    const wmnCancel = vi.spyOn(ipc, "wmnCancel").mockImplementation(async () => {
      if (listening) stop(new Error("Parado."));
      return listening;
    });
    let begin = (_: WmnEvent) => {};
    const wmnScan = vi.spyOn(ipc, "wmnScan").mockImplementation((_, onEvent) => {
      begin = onEvent;
      return new Promise<WmnSummary>((_, reject) => (stop = reject));
    });
    const runId = await approveScan();
    await vi.waitFor(() => expect(wmnScan).toHaveBeenCalledOnce());
    const cancelled = h.runner.cancel(runId);
    expect(wmnCancel).toHaveBeenCalledOnce();
    listening = true;
    begin({ type: "started", total: 1 });
    expect(wmnCancel).toHaveBeenCalledTimes(2);
    stop(new Error("Parado."));
    await cancelled;
  });
});

describe("an approved scan that fails", () => {
  it("is an error for the model, not the end of the run", async () => {
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
    const approval = await onlyApproval(runId);
    expect(approval).toMatchObject({ kind: "external_scan", payload: { egress: { payload: "ana_souza" } } });
    h.provider.add(says("Sem a busca."));
    await h.runner.decide(approval.id, { status: "approved" });
    await h.runner.wait(runId);
    expect(await statusOf(runId)).toBe("completed");
    expect((await h.results(runId))[0]).toMatchObject({
      isError: true,
      content: "Disponível apenas no app desktop.",
    });
  });
});
