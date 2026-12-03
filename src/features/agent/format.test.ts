import { describe, expect, it } from "vitest";
import type { AgentRun, AgentStep } from "@/repo/agent";
import type { ApprovalPayload } from "@/repo/approvals";
import { RUN_STOPPED } from "@/agent/closed-case";
import {
  budgetLimits,
  budgetParts,
  editableFields,
  egressPayload,
  egressStatus,
  formatCost,
  formatCount,
  pretty,
  runEnd,
  runEndTone,
  sessionBadge,
  stepTokens,
} from "./format";

const run: AgentRun = {
  id: "r",
  session_id: "s",
  status: "running",
  steps: 3,
  input_tokens: 1200,
  output_tokens: 300,
  tainted: false,
  error: null,
  started_at: "2026-12-02T10:00:00.000Z",
  finished_at: null,
  task: "username_search",
  plan: null,
  budget: { steps: 25, networkCalls: 40, minutes: 15 },
  network_calls: 2,
  cost_micro_usd: null,
};

describe("budgetLimits", () => {
  it("names the limits that are set", () => {
    expect(budgetLimits(run.budget)).toBe("25 passos, 40 chamadas de rede, 15 min");
    expect(budgetLimits({ ...run.budget, tokens: 200_000, costMicroUsd: 1_500_000 })).toBe(
      "25 passos, 40 chamadas de rede, 15 min, 200.000 tokens, US$ 1,50 estimados",
    );
  });

  it("writes one of a kind in the singular and large counts with a thousands separator", () => {
    expect(budgetLimits({ steps: 1, networkCalls: 1, minutes: 1, tokens: 1 })).toBe(
      "1 passo, 1 chamada de rede, 1 min, 1 token",
    );
    expect(budgetLimits({ steps: 1_000, networkCalls: 2_500, minutes: 90 })).toBe(
      "1.000 passos, 2.500 chamadas de rede, 90 min",
    );
  });
});

describe("stepTokens", () => {
  const step = { input_tokens: 1200, output_tokens: 80, cache_read_tokens: 0, cache_write_tokens: 0 } as AgentStep;

  it("names only what was counted", () => {
    expect(stepTokens(step)).toBe("1.200 de entrada, 80 de saída");
    expect(stepTokens({ ...step, cache_read_tokens: 5000, cache_write_tokens: 300 })).toBe(
      "1.200 de entrada, 5.000 lidos do cache, 300 gravados no cache, 80 de saída",
    );
    expect(stepTokens({ ...step, input_tokens: null })).toBe("sem contagem de tokens");
  });
});

describe("budgetParts", () => {
  it("shows what was used of each limit", () => {
    expect(budgetParts(run, 90_000)).toEqual([
      "3 de 25 passos",
      "2 de 40 chamadas de rede",
      "1,5 de 15 min",
      "1.500 tokens",
    ]);
  });

  it("shows ceilings that were set, and cost only when it is known", () => {
    const budget = { ...run.budget, tokens: 200_000, costMicroUsd: 2_000_000 };
    expect(budgetParts({ ...run, budget }, 0).slice(3)).toEqual(["1.500 de 200.000 tokens"]);
    expect(budgetParts({ ...run, budget, cost_micro_usd: 31_200 }, 0).slice(4)).toEqual([
      "US$ 0,0312 de US$ 2,00 estimados",
    ]);
  });

  it("agrees each noun with its limit and separates thousands", () => {
    const one = { ...run, steps: 0, network_calls: 0, budget: { steps: 1, networkCalls: 1, minutes: 1 } };
    expect(budgetParts(one, 0).slice(0, 2)).toEqual(["0 de 1 passo", "0 de 1 chamada de rede"]);
    const token = { ...one, input_tokens: 0, output_tokens: 0, budget: { ...one.budget, tokens: 1 } };
    expect(budgetParts(token, 0)[3]).toBe("0 de 1 token");
    expect(budgetParts({ ...one, input_tokens: 1, output_tokens: 0 }, 0)[3]).toBe("1 token");
    const many = { ...run, steps: 1_200, network_calls: 0, budget: { steps: 2_000, networkCalls: 40, minutes: 15 } };
    expect(budgetParts(many, 0)[0]).toBe("1.200 de 2.000 passos");
  });
});

it("says how a run ended", () => {
  expect(runEnd({ ...run, status: "failed", error: "interrompido" })).toBe("Interrompida: o app fechou no meio.");
  expect(runEnd({ ...run, status: "failed", error: "sem chave" })).toBe("Falhou: sem chave");
  expect(runEnd({ ...run, status: "limit_reached", error: "25 passos" })).toBe("25 passos");
  expect(runEnd({ ...run, status: "cancelled" })).toBe("Cancelada.");
});

it("tells a run stopped by its case from one that failed", () => {
  const stopped = { ...run, status: "failed" as const, error: RUN_STOPPED.closed };
  expect(runEnd(stopped)).toBe("A investigação foi encerrada. A execução parou; reabra-a para continuar.");
  expect(runEndTone(stopped)).toBe("warning");
  expect(runEndTone({ ...run, status: "failed", error: "sem chave" })).toBe("error");
  expect(runEndTone({ ...run, status: "limit_reached", error: "25 passos" })).toBe("warning");
  expect(runEndTone({ ...run, status: "completed" })).toBeNull();
});

it("marks a session by its last run, and a stop by its case is not a failure", () => {
  expect(sessionBadge({ run_status: "failed", run_error: RUN_STOPPED.archived })).toEqual({
    label: "Parada",
    tone: "outline",
  });
  expect(sessionBadge({ run_status: "failed", run_error: "sem chave" })).toEqual({ label: "Falhou", tone: "outline" });
  expect(sessionBadge({ run_status: "waiting_approval", run_error: null })).toEqual({
    label: "Esperando aprovação",
    tone: "warning",
  });
  expect(sessionBadge({ run_status: "completed", run_error: null })).toBeNull();
  expect(sessionBadge({ run_status: null, run_error: null })).toBeNull();
});

it("tells a request without an answer from one still waiting", () => {
  const statuses = ["running", "waiting_approval", "completed", "failed", "cancelled", "limit_reached"] as const;
  for (const status of statuses) {
    expect(egressStatus({ http_status: 429, bytes_in: 10 }, status)).toBe("HTTP 429");
    expect(egressStatus({ http_status: null, bytes_in: 0 }, status)).toBe("sem resposta");
  }
  expect(egressStatus({ http_status: null, bytes_in: null }, "running")).toBe("aguardando resposta");
  // Rust records a request only while its run is running and fills the answer however it ends:
  // in any other status, nothing is out, and only a crash or a kill left the answer empty.
  for (const status of statuses.filter((s) => s !== "running")) {
    expect(egressStatus({ http_status: null, bytes_in: null }, status)).toBe("resposta não registrada");
  }
});

it("formats cost and values", () => {
  expect(formatCost(1_500_000)).toBe("US$ 1,50");
  // A plain space after US$, and no other space: the limit message of a run says the same.
  expect(formatCost(1_234_567_000)).toBe("US$ 1.234,567");
  expect(formatCost(1_500)).toBe("US$ 0,0015");
  // Micro-dollars are whole numbers, so six decimals write any cost exactly; none rounds down to zero.
  expect(formatCost(30)).toBe("US$ 0,00003");
  expect(formatCost(1)).toBe("US$ 0,000001");
  // Up to a hundredth of a cent, exactly; from there four decimals are exact to the hundredth of a cent.
  expect(formatCost(50)).toBe("US$ 0,00005");
  expect(formatCost(99)).toBe("US$ 0,000099");
  expect(formatCost(100)).toBe("US$ 0,0001");
  expect(formatCost(0)).toBe("US$ 0,00");
  expect(formatCount(12_345)).toBe("12.345");
  expect(pretty("texto")).toBe("texto");
  expect(pretty({ a: 1 })).toBe('{\n  "a": 1\n}');
  expect(pretty(undefined)).toBe("");
});

describe("editing a request", () => {
  const payload: ApprovalPayload = {
    tool: "web_search",
    input: { query: "ana silva", limit: 5 },
    why: "taint",
    critical: false,
    egress: { recipient: "Brave", payload: "ana silva" },
  };

  it("offers only the text fields the tool names", () => {
    expect(editableFields(payload, ["query", "limit", "outro"])).toEqual({ query: "ana silva" });
    expect(editableFields({ ...payload, input: null }, ["query"])).toEqual({});
  });

  it("shows what leaves with the edit", () => {
    expect(egressPayload(payload, {})).toBe("ana silva");
    expect(egressPayload(payload, { query: "ana" })).toBe("ana");
    expect(egressPayload({ ...payload, egress: undefined }, {})).toBe("");
  });
});
