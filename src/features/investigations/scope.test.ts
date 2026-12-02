import { describe, expect, it } from "vitest";
import { GLOBAL, scopeOf } from "./scope";

describe("scopeOf", () => {
  it("resolves the scope to an investigation that exists, or to the whole base", () => {
    const existing = [{ id: "i1" }, { id: "i2" }];
    expect(scopeOf(null, "i1", existing)).toBe("i1");
    expect(scopeOf("i2", "i1", existing)).toBe("i2");
    expect(scopeOf(GLOBAL, "i1", existing)).toBeNull();
    expect(scopeOf(null, null, existing)).toBeNull();
    // The active investigation, or the one of an old link, may have been deleted.
    expect(scopeOf(null, "gone", existing)).toBeNull();
    expect(scopeOf("gone", "i1", existing)).toBeNull();
  });
});
