import { describe, expect, it } from "vitest";
import type { AgentRun } from "@/repo/agent";
import type { ApprovalPayload } from "@/repo/approvals";
import { budgetParts, editableFields, egressPayload, egressStatus, formatCost, pretty, runEnd } from "./format";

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
});

it("says how a run ended", () => {
  expect(runEnd({ ...run, status: "failed", error: "interrompido" })).toBe("Interrompida: o app fechou no meio.");
  expect(runEnd({ ...run, status: "failed", error: "sem chave" })).toBe("Falhou: sem chave");
  expect(runEnd({ ...run, status: "limit_reached", error: "25 passos" })).toBe("25 passos");
  expect(runEnd({ ...run, status: "cancelled" })).toBe("Cancelada.");
});

it("tells a request without an answer from one still waiting", () => {
  expect(egressStatus({ http_status: 429, bytes_in: 10 })).toBe("HTTP 429");
  expect(egressStatus({ http_status: null, bytes_in: 0 })).toBe("sem resposta");
  expect(egressStatus({ http_status: null, bytes_in: null })).toBe("aguardando resposta");
});

it("formats cost and values", () => {
  expect(formatCost(1_500_000)).toBe("US$ 1,50");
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
