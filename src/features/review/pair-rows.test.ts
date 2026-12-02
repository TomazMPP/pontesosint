import { describe, expect, it } from "vitest";
import type { CandidatePair, JudgementView, PairEnd } from "@/repo/matches";
import { candidateRows, judgementRows } from "./pair-rows";

const end = (id: string): PairEnd => ({ id, label: id.toUpperCase(), type: "person" });

const judgement = (a: string, b: string, over: Partial<JudgementView>): JudgementView => ({
  id: `${a}${b}`,
  a_id: a,
  b_id: b,
  a: end(a),
  b: end(b),
  judgement: "pending",
  tier: null,
  score: null,
  rationale: null,
  investigation_id: null,
  proposed_by: "user",
  decided_by: null,
  created_at: "2026-11-01T12:00:00.000Z",
  decided_at: null,
  deleted_at: null,
  ...over,
});

const pair = (a: string, b: string, j: JudgementView | null = null): CandidatePair => ({
  key: `${a}:${b}`,
  a: end(a),
  b: end(b),
  reasons: [{ reason: "same_label", prop: null, value: "ana" }],
  judgement: j,
});

describe("candidateRows", () => {
  it("leaves the inconclusive pairs last and says so", () => {
    const rows = candidateRows([pair("a", "b", judgement("a", "b", { judgement: "unsure" })), pair("c", "d")]);
    expect(rows.map((r) => r.key)).toEqual(["c:d", "a:b"]);
    expect(rows[0].lines).toEqual(["Mesmo nome: ana"]);
    expect(rows[1].lines).toEqual(["Inconclusivo", "Mesmo nome: ana"]);
  });
});

describe("judgementRows", () => {
  it("shows the decision, the level and the date", () => {
    const [same, other] = judgementRows([
      judgement("a", "b", { judgement: "positive", tier: "probable", decided_at: "2026-11-02T12:00:00.000Z" }),
      judgement("c", "d", { judgement: "negative", decided_at: "2026-11-02T12:00:00.000Z" }),
    ]);
    expect(same.key).toBe("a:b");
    expect(same.lines[0]).toMatch(/^Mesma pessoa · Provável · .*2026/);
    expect(other.lines[0]).toMatch(/^Pessoas diferentes · .*2026/);
  });
});
