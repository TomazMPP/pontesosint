import { describe, expect, it } from "vitest";
import { DEFAULT_FILTERS, filteredOut, parseFilters, relationTypesBetween } from "./canvas";

describe("relationTypesBetween", () => {
  it("offers only the types that fit both ends", () => {
    const types = relationTypesBetween("person", "account").map((r) => r.type);
    expect(types).toContain("owns_account");
    expect(types).toContain("associated_with");
    expect(relationTypesBetween("account", "person").map((r) => r.type)).not.toContain("owns_account");
  });
});

describe("canvas filters", () => {
  const entity = (id: string, type: "person" | "account", member = true) => ({
    id: `n-${id}`,
    ref_id: id,
    entity: { type, review_state: "accepted" as const, member },
  });
  const canvas = {
    nodes: [entity("a", "person"), entity("b", "account"), entity("c", "person", false), { id: "g", ref_id: null, entity: null }],
    relations: [
      { id: "ab", source_id: "a", target_id: "b", status: "claim" as const, confidence: 40, review_state: "pending" as const },
      { id: "ac", source_id: "a", target_id: "c", status: "fact" as const, confidence: 90, review_state: "accepted" as const },
    ],
  };
  const out = (f: Partial<typeof DEFAULT_FILTERS>) => {
    const r = filteredOut(canvas, { ...DEFAULT_FILTERS, ...f });
    return [[...r.nodeIds], [...r.relationIds]];
  };

  it("leaves nothing out by default", () => {
    expect(out({})).toEqual([[], []]);
  });

  it("takes a relation out with either of its ends", () => {
    expect(out({ entityTypes: ["person"] })).toEqual([["n-b"], ["ab"]]);
    expect(out({ membersOnly: true })).toEqual([["n-c"], ["ac"]]);
  });

  it("filters relations by status, confidence and review", () => {
    expect(out({ statuses: ["fact"] })).toEqual([[], ["ab"]]);
    expect(out({ minConfidence: 50 })).toEqual([[], ["ab"]]);
    expect(out({ reviewStates: ["accepted"] })).toEqual([[], ["ab"]]);
  });

  it("reads stored filters field by field", () => {
    expect(parseFilters(undefined)).toEqual(DEFAULT_FILTERS);
    expect(parseFilters({ statuses: ["fact", "bogus"], minConfidence: 400, mode: "hide" })).toEqual({
      ...DEFAULT_FILTERS,
      statuses: ["fact"],
      minConfidence: 100,
      mode: "hide",
    });
  });
});
