import { describe, expect, it } from "vitest";
import type { AgentEgress } from "@/repo/agent";
import { egressEntries, scanSummary, type EgressScan } from "./egress-log";

let next = 0;
function row(over: Partial<AgentEgress>): AgentEgress {
  next += 1;
  return {
    id: `e${next}`,
    run_id: "r",
    tool_call_id: null,
    kind: "llm",
    host: "api.anthropic.com",
    method: "POST",
    path: "/v1/messages",
    body_sha256: `sha${next}`,
    bytes_out: 100,
    http_status: 200,
    bytes_in: 50,
    sent_at: `2026-12-02T10:00:${String(next % 60).padStart(2, "0")}.000Z`,
    ...over,
  };
}

const ask = (call: string | null, host: string, status: number | null, bytesIn: number | null) =>
  row({ kind: "username", tool_call_id: call, host, method: "GET", path: "/ana", bytes_out: 0, http_status: status, bytes_in: bytesIn });

describe("egressEntries", () => {
  it("gathers the username requests of one tool call where the first was, and leaves the rest alone", () => {
    const model = row({});
    const a1 = ask("c1", "github.com", 200, 900);
    const search = row({ kind: "search", tool_call_id: "c0", host: "api.search.brave.com" });
    const a2 = ask("c1", "reddit.com", 404, 120);
    const b1 = ask("c2", "github.com", 200, 800);
    const a3 = ask("c1", "github.com", null, 0);
    const entries = egressEntries([model, a1, search, a2, b1, a3], "running");
    expect(entries.map((e) => (e.type === "row" ? e.row.id : e.rows.map((r) => r.id)))).toEqual([
      model.id,
      [a1.id, a2.id, a3.id],
      search.id,
      [b1.id],
    ]);
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });

  it("counts the requests, the sites, the answers, how they ended and the bytes", () => {
    const rows = [
      ask("c1", "github.com", 200, 900),
      ask("c1", "reddit.com", 404, 100),
      ask("c1", "github.com", 200, 1000),
      ask("c1", "x.com", null, 0),
      ask("c1", "tiktok.com", null, null),
      { ...ask("c1", "gitlab.com", 200, 24), bytes_out: 10 },
    ];
    const [scan] = egressEntries(rows, "running") as EgressScan[];
    expect(scan).toMatchObject({
      type: "scan",
      toolCallId: "c1",
      hosts: 5,
      answered: 4,
      bytesOut: 10,
      bytesIn: 2024,
      statuses: [
        { label: "HTTP 200", count: 3 },
        { label: "aguardando resposta", count: 1 },
        { label: "HTTP 404", count: 1 },
        { label: "sem resposta", count: 1 },
      ],
    });
    expect(scanSummary(scan!)).toBe(
      "6 pedidos · 5 sites · 4 responderam · HTTP 200: 3, aguardando resposta: 1, HTTP 404: 1, sem resposta: 1 · 10 B enviados · 2,0 KB recebidos",
    );
  });

  it("says a request of a run that is not running has no answer recorded, not that it waits", () => {
    const rows = [ask("c1", "github.com", 200, 10), ask("c1", "x.com", null, null)];
    const [waiting] = egressEntries(rows, "running") as EgressScan[];
    expect(scanSummary(waiting!)).toBe(
      "2 pedidos · 2 sites · 1 respondeu · aguardando resposta: 1, HTTP 200: 1 · 0 B enviados · 10 B recebidos",
    );
    // A run waiting for a person has nothing out: it stopped after every call of its step ended.
    for (const status of ["completed", "failed", "waiting_approval"] as const) {
      const [ended] = egressEntries(rows, status) as EgressScan[];
      expect(scanSummary(ended!)).toBe(
        "2 pedidos · 2 sites · 1 respondeu · HTTP 200: 1, resposta não registrada: 1 · 0 B enviados · 10 B recebidos",
      );
    }
  });

  it("says one request in the singular", () => {
    const [scan] = egressEntries([ask("c1", "github.com", 200, 10)], "completed") as EgressScan[];
    expect(scanSummary(scan!)).toBe("1 pedido · 1 site · 1 respondeu · HTTP 200: 1 · 0 B enviados · 10 B recebidos");
  });

  it("keeps a username request without a tool call on its own, as the budget counts it", () => {
    const loose = [ask(null, "github.com", 200, 10), ask(null, "reddit.com", 200, 10)];
    expect(egressEntries(loose, "running").map((e) => e.type)).toEqual(["row", "row"]);
  });

  it("gives nothing for nothing", () => {
    expect(egressEntries([], "completed")).toEqual([]);
  });
});
