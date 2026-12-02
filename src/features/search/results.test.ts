import { describe, expect, it } from "vitest";
import type { SearchHit, SearchKind } from "@/repo/search";
import { GLOBAL, countText, groupHits, hasShortTerm, pickScope } from "./results";

const hit = (kind: SearchKind, refId: string): SearchHit => ({
  kind,
  entityType: kind === "entity" ? "person" : null,
  refId,
  parentId: null,
  parentLabel: null,
  parentType: null,
  title: refId,
  titleHl: refId,
  snippet: "",
  platform: null,
  status: null,
  confidence: null,
  reviewState: null,
  origin: null,
  retracted: false,
  updatedAt: null,
  score: 0,
  noteEntityId: null,
  match: "word",
});

describe("pickScope", () => {
  const existing = [{ id: "a" }, { id: "b" }];

  it("prefers the choice, then the active investigation, then the whole base", () => {
    expect(pickScope("b", "a", existing)).toBe("b");
    expect(pickScope(null, "a", existing)).toBe("a");
    expect(pickScope(null, null, existing)).toBe(GLOBAL);
    expect(pickScope(GLOBAL, "a", existing)).toBe(GLOBAL);
  });

  it("ignores an investigation that is gone", () => {
    expect(pickScope("gone", "a", existing)).toBe(GLOBAL);
    expect(pickScope(null, "gone", existing)).toBe(GLOBAL);
  });
});

describe("groupHits", () => {
  it("groups by kind in a fixed order and keeps the order of relevance inside", () => {
    const groups = groupHits([hit("note", "n1"), hit("entity", "e2"), hit("note", "n2"), hit("entity", "e1")]);
    expect(groups.map((g) => [g.kind, g.hits.map((h) => h.refId)])).toEqual([
      ["entity", ["e2", "e1"]],
      ["note", ["n1", "n2"]],
    ]);
  });
});

describe("hasShortTerm", () => {
  it("looks at each term", () => {
    expect(hasShortTerm("")).toBe(false);
    expect(hasShortTerm("ana")).toBe(false);
    expect(hasShortTerm("an")).toBe(true);
    expect(hasShortTerm("ana de souza")).toBe(true);
  });
});

describe("countText", () => {
  it("agrees in number", () => {
    expect(countText(1)).toBe("1 resultado");
    expect(countText(0)).toBe("0 resultados");
  });
});
