import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "@/lib/ipc";
import { getSession, listMessages, listRuns, listSteps, listToolCalls, mustGetRun } from "@/repo/agent";
import { listRunApprovals } from "@/repo/approvals";
import { createEntity } from "@/repo/entities";
import { calls, Harness, page, says, type Turn } from "./testing";
import { ProviderError, textOf } from "./types";

let h: Harness;

beforeEach(() => {
  h = new Harness();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const SEARCH: [string, unknown] = ["kb_search", { query: "ana", scope: "all" }];
const statusOf = async (runId: string) => (await mustGetRun(h.db, runId)).status;
const errorOf = async (runId: string) => (await mustGetRun(h.db, runId)).error;

/** Answers only after `open`, or fails when the run is cancelled. */
function heldTurn() {
  let open = () => {};
  let started = () => {};
  const begun = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (open = resolve));
  const turn: Parameters<typeof h.provider.add>[0] = async (req, onEvent) => {
    started();
    await Promise.race([
      gate,
      new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new ProviderError("cancelled", "Cancelado.")))),
    ]);
    return says("Pronto.")(req, onEvent);
  };
  return { turn, begun, open: () => open() };
}

describe("the loop", () => {
  it("runs tools until the model is done and keeps everything", async () => {
    await createEntity(h.user, { type: "person", label: "Ana Souza" });
    const runId = await h.run({}, calls([["kb_search", { query: "Ana", scope: "all" }]]), says("Achei a Ana."));

    const run = await mustGetRun(h.db, runId);
    expect(run).toMatchObject({ status: "completed", steps: 2, input_tokens: 200, output_tokens: 20, tainted: false });
    expect(run.finished_at).not.toBeNull();
    const [call] = await listToolCalls(h.db, runId);
    expect(call).toMatchObject({ tool: "kb_search", permission: "read", status: "ok", step: 1, tainted: false });
    expect(call.output?.text).toContain("Ana Souza");
    expect((await listSteps(h.db, runId)).map((s) => s.stop_reason)).toEqual(["tool_use", "end_turn"]);
    const messages = await listMessages(h.db, run.session_id);
    expect(messages.map((m) => m.message.role)).toEqual(["user", "system", "assistant", "tool", "assistant"]);
    expect(h.provider.requests[1].messages).toEqual(messages.slice(0, 4).map((m) => m.message));
    expect(await getSession(h.db, run.session_id)).toMatchObject({ provider: "anthropic", model: "claude-opus-5-5" });
  });

  it("gives every result of a turn in one message, in the order of the calls", async () => {
    const runId = await h.run({}, calls([SEARCH, ["nothing_like_this", {}], ["kb_search", { query: 1 }]]), says("Fim."));
    const results = await h.results(runId);
    expect(results.map((r) => r.isError)).toEqual([false, true, true]);
    expect(results[1].content).toBe("Esta ferramenta não faz parte da tarefa.");
    expect(results[2].content).toContain("INVALID_JSON");
    expect((await listToolCalls(h.db, runId)).map((c) => c.status)).toEqual(["ok", "denied", "error"]);
  });

  it("offers only the tools of the task", async () => {
    const runId = await h.run({ task: "draft_section" }, calls([["web_search", { query: "ana_souza" }]]), says("Fim."));
    const offered = h.provider.requests[0].tools.map((t) => t.name);
    expect(offered).not.toContain("web_search");
    expect((await h.results(runId))[0].content).toBe("Esta ferramenta não faz parte da tarefa.");
  });

  it("keeps the system prompt and the history as they were, request after request", async () => {
    await h.run({}, calls([SEARCH]), calls([SEARCH]), says("Fim."));
    const [first, second, third] = h.provider.requests;
    expect(new Set([first.system, second.system, third.system]).size).toBe(1);
    expect(second.messages.slice(0, first.messages.length)).toEqual(first.messages);
    expect(third.messages.slice(0, second.messages.length)).toEqual(second.messages);
  });

  it("tells who listens about the answer as it comes", async () => {
    const seen: unknown[] = [];
    const stop = h.runner.subscribe((_runId, event) => seen.push(event));
    await h.run({}, (req, onEvent) => {
      onEvent({ type: "text", delta: "Oi" });
      return says("Oi")(req, onEvent);
    });
    stop();
    await h.run({}, says("Nada."));
    expect(seen).toEqual([{ type: "step", step: 1 }, { type: "text", delta: "Oi" }]);
  });

  it("goes on in the same session, with a new run and the whole history", async () => {
    const first = await h.run({}, says("Primeira resposta."));
    const { session_id } = await mustGetRun(h.db, first);
    h.provider.add(says("Segunda resposta."));
    const { runId } = await h.runner.continueSession(session_id, "E agora?");
    await h.runner.wait(runId);
    expect((await listRuns(h.db, session_id)).map((r) => r.status)).toEqual(["completed", "completed"]);
    const texts = h.provider.requests[1].messages.map(textOf);
    expect(texts).toContain("Primeira resposta.");
    expect(texts).toContain("E agora?");
  });
});

describe("why the model stopped", () => {
  it("runs nothing from an answer that was cut", async () => {
    const runId = await h.run(
      {},
      calls([["propose_entity", { type: "person", label: "Ana" }]], "max_tokens"),
      says("Vou por partes."),
    );
    expect(await statusOf(runId)).toBe("completed");
    const [result] = await h.results(runId);
    expect(result).toMatchObject({ isError: true });
    expect(result.content).toContain("cortada");
    expect(await h.db.select("SELECT id FROM entity")).toEqual([]);
  });

  it("stops at a limit when a cut answer has nothing to give back", async () => {
    const runId = await h.run({}, says("Um texto longo", "max_tokens"));
    expect(await statusOf(runId)).toBe("limit_reached");
  });

  it("fails on a refusal without keeping the refused answer", async () => {
    const runId = await h.run({}, (req, onEvent) => ({ ...(says("", "refusal")(req, onEvent) as object), refusal: "cyber" }) as never);
    expect(await errorOf(runId)).toBe("O modelo recusou o pedido (cyber).");
    expect(await statusOf(runId)).toBe("failed");
    const { session_id } = await mustGetRun(h.db, runId);
    expect((await listMessages(h.db, session_id)).some((m) => m.message.role === "assistant")).toBe(false);
  });

  it.each(["pause_turn", "other"] as const)("fails on %s", async (reason) => {
    expect(await statusOf(await h.run({}, says("...", reason)))).toBe("failed");
  });

  it("asks again when an answer breaks midway, and not forever", async () => {
    const broken = () => Promise.reject(new ProviderError("unreadable", "A resposta veio quebrada."));
    expect(await statusOf(await h.run({}, broken, broken, says("Agora foi.")))).toBe("completed");
    const runId = await h.run({}, broken, broken, broken);
    expect(await statusOf(runId)).toBe("failed");
    expect((await listSteps(h.db, runId)).map((s) => s.error)).toEqual(Array(3).fill("A resposta veio quebrada."));
  });

  it("fails with the message of the provider, and keeps the history to go on", async () => {
    const runId = await h.run({}, () => Promise.reject(new ProviderError("failed", "O provedor está sobrecarregado.")));
    expect(await errorOf(runId)).toBe("O provedor está sobrecarregado.");
    h.provider.add(says("Agora deu."));
    await h.runner.resume(runId);
    await h.runner.wait(runId);
    expect(await statusOf(runId)).toBe("completed");
  });
});

describe("limits", () => {
  it("stops at the steps of the budget and goes on when a person extends it", async () => {
    const runId = await h.run({ budget: { steps: 2 } }, calls([SEARCH]), calls([SEARCH]));
    expect(await mustGetRun(h.db, runId)).toMatchObject({
      status: "limit_reached",
      error: "Limite da execução atingido: 2 passos.",
      steps: 2,
    });
    expect(h.provider.requests).toHaveLength(2);

    h.provider.add(says("Terminei."));
    await h.runner.resume(runId, { steps: 4, networkCalls: 40, minutes: 15 });
    await h.runner.wait(runId);
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "completed", steps: 3 });
  });

  /** The same answer, with what it cost: 120.000 tokens in and 1.000 out are US$ 0,50 for this model. */
  const heavy =
    (turn: Turn): Turn =>
    async (req, onEvent) => ({
      ...(await turn(req, onEvent)),
      usage: { inputTokens: 120_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });

  it.each([
    ["minutes", { minutes: 0 }, "0 minutos"],
    ["steps", { steps: 1 }, "1 passo"],
    ["tokens", { tokens: 12_345 }, "12.345 tokens"],
    ["single token", { tokens: 1 }, "1 token"],
    ["cost", { costMicroUsd: 500_000 }, "US$ 0,50"],
    ["cost below a cent", { costMicroUsd: 1_500 }, "US$ 0,0015"],
    ["cost below a hundredth of a cent", { costMicroUsd: 30 }, "US$ 0,00003"],
  ])("stops at the %s of the budget, written as the panel writes it", async (_name, budget, text) => {
    const runId = await h.run({ budget }, heavy(calls([SEARCH])), says("Fim."));
    expect(await statusOf(runId)).toBe("limit_reached");
    expect(await errorOf(runId)).toBe(`Limite da execução atingido: ${text}.`);
  });

  it("tells the model once that its last steps came", async () => {
    await h.run({ budget: { steps: 5 } }, calls([SEARCH]), calls([SEARCH]), calls([SEARCH]), says("Fim."));
    const notices = h.provider.requests.at(-1)!.messages.filter((m) => m.role === "system").map(textOf);
    expect(notices.filter((text) => text.includes("restam 3 passos"))).toHaveLength(1);
    expect(h.provider.requests[2].messages.at(-1)?.role).toBe("system");
  });

  it("counts the cost of a known model", async () => {
    const runId = await h.run({}, says("Fim."));
    expect((await mustGetRun(h.db, runId)).cost_micro_usd).toBe(100 * 4 + 10 * 20);
  });

  it("ends at a limit the Rust side enforced, in the model or in a tool", async () => {
    const limit = "Limite da execução atingido: 40 chamadas de rede.";
    const fromModel = await h.run({}, () => Promise.reject(new ProviderError("limit", limit)));
    expect(await mustGetRun(h.db, fromModel)).toMatchObject({ status: "limit_reached", error: limit });

    vi.spyOn(ipc, "webSearch").mockRejectedValue(new Error(limit));
    const fromTool = await h.run({}, calls([["web_search", { query: "ana_souza" }]]));
    expect(await mustGetRun(h.db, fromTool)).toMatchObject({ status: "limit_reached", error: limit });
    expect((await h.results(fromTool))[0]).toMatchObject({ isError: true, content: limit });
  });
});

describe("cancel", () => {
  it("aborts the answer being written and nothing runs afterwards", async () => {
    const held = heldTurn();
    h.provider.add(held.turn);
    const { runId } = await h.runner.start({ investigationId: null, task: "username_search", prompt: "Pesquise" });
    await held.begun;
    expect(h.runner.isActive(runId)).toBe(true);
    await h.runner.cancel(runId);
    expect(h.stopped).toEqual([runId]);
    expect(h.runner.isActive(runId)).toBe(false);
    expect(await statusOf(runId)).toBe("cancelled");
    await expect(h.runner.resume(runId)).rejects.toThrow("não pode ser retomada");
  });

  it("expires what waited for approval", async () => {
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
    expect(await statusOf(runId)).toBe("waiting_approval");
    await h.runner.cancel(runId);
    expect((await listRunApprovals(h.db, runId)).map((a) => a.status)).toEqual(["expired"]);
    expect((await listToolCalls(h.db, runId)).map((c) => c.status)).toEqual(["denied"]);
    const [approval] = await listRunApprovals(h.db, runId);
    await expect(h.runner.decide(approval.id, { status: "approved" })).rejects.toThrow("já foi decidido ou expirou");
  });

  it.each(["cancel", "resume"] as const)("ends a run that was being resumed, %s first", async (first) => {
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
    const [approval] = await listRunApprovals(h.db, runId);
    h.provider.add(says("Segui."));
    const acts = {
      cancel: () => h.runner.cancel(runId),
      resume: () => h.runner.decide(approval.id, { status: "rejected" }),
    };
    const second = first === "cancel" ? "resume" : "cancel";
    await Promise.allSettled([acts[first](), acts[second]()]);
    await h.runner.wait(runId);
    expect(await statusOf(runId)).toBe("cancelled");
    expect(h.provider.requests).toHaveLength(1);
  });

  it("leaves a session that can go on", async () => {
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
    await h.runner.cancel(runId);
    const { session_id } = await mustGetRun(h.db, runId);
    h.provider.add(says("Certo."));
    const next = await h.runner.continueSession(session_id, "Deixe para lá.");
    await h.runner.wait(next.runId);
    expect(await statusOf(next.runId)).toBe("completed");
    expect((await h.results(next.runId))[0]).toMatchObject({ isError: true, content: "Execução cancelada." });
  });
});

describe("restart", () => {
  it("marks what was running as interrupted, and a person may resume it", async () => {
    const held = heldTurn();
    h.provider.add(calls([SEARCH]), held.turn);
    const { runId } = await h.runner.start({ investigationId: null, task: "username_search", prompt: "Pesquise" });
    await held.begun;

    // The app closed here: this runner is gone and another one opens the database.
    const restarted = h.newRunner();
    expect(await restarted.recover()).toEqual([runId]);
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "failed", error: "interrompido" });
    h.provider.add(says("Continuei."));
    await restarted.resume(runId);
    await restarted.wait(runId);

    expect(await statusOf(runId)).toBe("completed");
    expect(await listToolCalls(h.db, runId)).toHaveLength(1);
    expect(textOf(h.provider.requests.at(-1)!.messages.at(-2)!)).toBe("");
    expect(h.provider.requests.at(-1)!.messages.some((m) => m.role === "tool")).toBe(true);
  });

  it("does not repeat a call that was running when the app closed", async () => {
    const fetchUrl = vi.spyOn(ipc, "fetchUrl").mockReturnValue(new Promise(() => {}));
    h.provider.add(calls([["fetch_url", { url: "https://blog.example/ana" }]]));
    const { runId } = await h.runner.start({
      investigationId: null,
      task: "username_search",
      prompt: "Leia https://blog.example/ana",
    });
    await vi.waitFor(() => expect(fetchUrl).toHaveBeenCalledOnce());

    const restarted = h.newRunner();
    await restarted.recover();
    h.provider.add(says("Certo."));
    await restarted.resume(runId);
    await restarted.wait(runId);
    expect(fetchUrl).toHaveBeenCalledOnce();
    expect((await h.results(runId))[0]).toMatchObject({ isError: true, content: "Chamada interrompida: o app fechou." });
  });

  it("keeps a request open across a restart and goes on when it is decided", async () => {
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
    const restarted = h.newRunner();
    expect(await restarted.recover()).toEqual([]);
    h.provider.add(says("Sem a busca, então."));
    const [approval] = await listRunApprovals(h.db, runId);
    await restarted.decide(approval.id, { status: "rejected" });
    await restarted.wait(runId);
    expect(await statusOf(runId)).toBe("completed");
  });

  it("drives a run only once at a time", async () => {
    const held = heldTurn();
    h.provider.add(held.turn);
    const { runId, sessionId } = await h.runner.start({ investigationId: null, task: "username_search", prompt: "Pesquise" });
    await held.begun;
    await expect(h.runner.resume(runId)).rejects.toThrow("já está em andamento");
    await expect(h.runner.continueSession(sessionId, "Outra")).rejects.toThrow("Já existe uma execução em andamento");
    held.open();
    await h.runner.wait(runId);
    expect(await statusOf(runId)).toBe("completed");
  });
});

describe("plan", () => {
  const step = { text: "Ver a base", state: "doing" as const };

  it("is written by the agent", async () => {
    const runId = await h.run({}, calls([["update_plan", { steps: [step] }]]), says("Fim."));
    expect((await mustGetRun(h.db, runId)).plan).toEqual({ steps: [step], edited: false });
  });

  it("does not let the agent write over an edit it did not see", async () => {
    const runId = await h.run(
      {},
      calls([["update_plan", { steps: [step] }]]),
      async (req, onEvent) => {
        await h.runner.editPlan(req.runId, [{ text: "Só a base", state: "pending" }]);
        return calls([["update_plan", { steps: [step] }]])(req, onEvent);
      },
      says("Vou seguir o seu."),
    );
    expect((await h.results(runId))[0]).toMatchObject({ isError: true });
    expect((await mustGetRun(h.db, runId)).plan).toEqual({ steps: [{ text: "Só a base", state: "pending" }], edited: false });
    const notice = h.provider.requests.at(-1)!.messages.at(-1)!;
    expect(notice.role).toBe("system");
    expect(textOf(notice)).toContain("- [pending] Só a base");
  });
});

describe("the page of the network", () => {
  it("becomes evidence of the investigation, with its hash", async () => {
    vi.spyOn(ipc, "fetchUrl").mockResolvedValue(page());
    const runId = await h.run(
      { prompt: "Leia https://blog.example/ana" },
      calls([["fetch_url", { url: "https://blog.example/ana" }]]),
      says("Li."),
    );
    const [row] = await h.db.select("SELECT * FROM evidence");
    expect(row).toMatchObject({ sha256: "a".repeat(64), origin: "agent", origin_ref: runId });
    expect((await listToolCalls(h.db, runId))[0]).toMatchObject({ result_sha256: "a".repeat(64), tainted: true });
  });

  it("is an error for the model when it was not read", async () => {
    vi.spyOn(ipc, "fetchUrl").mockResolvedValue(page({ outcome: "blocked", detail: "Bloqueado pelo site", sha256: null }));
    const runId = await h.run(
      { prompt: "Leia https://blog.example/ana" },
      calls([["fetch_url", { url: "https://blog.example/ana" }]]),
      says("Não deu."),
    );
    expect((await h.results(runId))[0]).toMatchObject({ isError: true });
    expect(await h.db.select("SELECT id FROM evidence")).toEqual([]);
  });
});
